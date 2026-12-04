const express = require('express');
const multer = require('multer');
const Visit = require('../models/Visit');
const Note = require('../models/Note');
const User = require('../models/User');
const { requireAuth } = require('./calls');
const { recordAudit } = require('../services/audit');
const {
  transcribeAudioBuffer,
  translateText,
  generateEnglishSoapAndSummary,
} = require('../services/sarvam');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

router.post('/:visitId/turn', requireAuth, upload.single('audio'), async (req, res) => {
  try {
    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }
    if (visit.callStatus !== 'active') {
      return res.status(400).json({ error: 'Call is not active' });
    }

    const isDoctor = String(visit.doctorId) === String(req.currentUser._id);
    const isPatient = String(visit.patientId) === String(req.currentUser._id);
    if (!isDoctor && !isPatient) {
      return res.status(403).json({ error: 'Not authorized for this visit' });
    }

    const speakerRole = isDoctor ? 'doctor' : 'patient';
    const doctorUser = await User.findById(visit.doctorId);
    const patientUser = await User.findById(visit.patientId);

    const patientLang = patientUser?.preferredLanguage || 'en-IN';
    const doctorLang = doctorUser?.preferredLanguage || 'en-IN';

    let originalText = (req.body.fallbackText || '').trim();
    let detectedLanguage = req.body.languageHint || (isDoctor ? doctorLang : patientLang) || 'unknown';
    let usedFallback = false;

    if (req.file && req.file.buffer) {
      try {
        const sttResult = await transcribeAudioBuffer(
          req.file.buffer,
          req.file.originalname || 'chunk.webm',
          req.file.mimetype || 'audio/webm',
          req.body.languageHint || 'unknown'
        );
        if (sttResult.transcript) {
          originalText = sttResult.transcript;
        }
        if (sttResult.detectedLanguage) {
          detectedLanguage = sttResult.detectedLanguage;
        }
      } catch (sttErr) {
        if (!originalText) {
          usedFallback = true;
          originalText = '[Speech-to-text unavailable; enter or use fallback transcript]';
        }
      }
    } else if (originalText) {
      usedFallback = true;
    }

    if (!originalText) {
      return res.status(400).json({ error: 'No speech audio or fallback text provided' });
    }

    if (speakerRole === 'patient' && detectedLanguage && detectedLanguage !== 'unknown') {
      patientUser.preferredLanguage = detectedLanguage;
      await patientUser.save();
    }

    const targetPatientLang = patientUser.preferredLanguage || patientLang;

    let subtitleText = originalText;
    let subtitleLanguage = detectedLanguage;

    try {
      if (speakerRole === 'doctor') {
        const tr = await translateText(originalText, detectedLanguage, targetPatientLang);
        subtitleText = tr.translatedText || originalText;
        subtitleLanguage = targetPatientLang;
      } else {
        const tr = await translateText(originalText, detectedLanguage, targetPatientLang);
        subtitleText = tr.translatedText || originalText;
        subtitleLanguage = targetPatientLang;
      }
    } catch (_trErr) {
      subtitleText = originalText;
      subtitleLanguage = detectedLanguage;
    }

    const turnRecord = {
      speakerRole,
      detectedLanguage,
      originalText,
      subtitleText,
      subtitleLanguage,
      analysisActiveWhenSpoken: Boolean(visit.noteAnalysisActive),
      createdAt: new Date(),
    };

    if (visit.noteAnalysisActive) {
      visit.subtitles.push(turnRecord);
      await visit.save();
    }

    let note = await Note.findOne({ visitId: visit._id });
    let noteUpdated = false;

    if (visit.noteAnalysisActive) {
      const analyzedTurns = visit.subtitles.filter((t) => t.analysisActiveWhenSpoken);
      if (analyzedTurns.length > 0) {
        try {
          const generated = await generateEnglishSoapAndSummary({
            visitType: visit.visitType,
            patientRecord: patientUser?.syntheticRecord || {},
            conversationTurns: analyzedTurns,
          });

          if (note && note.status !== 'approved') {
            note.soapDraft = generated.soap;
            note.patientSummary = {
              statusText: 'Draft ready for doctor approval',
              spokenSummary: generated.patientSummary.spokenSummary,
              sentAt: null,
            };
            note.latencyMs = generated.latencyMs;
            note.estimatedCostInr = Number((note.estimatedCostInr + generated.estimatedCostInr).toFixed(4));
            await note.save();
            noteUpdated = true;
          }
        } catch (_llmErr) {
          noteUpdated = false;
        }
      }
    }

    await recordAudit({
      doctorId: visit.doctorId,
      visitId: visit._id,
      actorId: req.currentUser._id,
      actorRole: speakerRole,
      action: usedFallback ? 'turn_fallback_processed' : 'turn_processed',
      details: `Speaker=${speakerRole}, lang=${detectedLanguage}, analysisActive=${visit.noteAnalysisActive}`,
    });

    res.json({
      turn: turnRecord,
      noteAnalysisActive: visit.noteAnalysisActive,
      noteUpdated,
      note,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
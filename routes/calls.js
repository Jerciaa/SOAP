const express = require('express');
const Visit = require('../models/Visit');
const Note = require('../models/Note');
const User = require('../models/User');
const { getSession } = require('./auth');
const { recordAudit } = require('../services/audit');

const router = express.Router();

async function requireAuth(req, res, next) {
  try {
    const sess = getSession(req);
    if (!sess) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const user = await User.findById(sess.userId).select('-__v');
    if (!user) {
      return res.status(401).json({ error: 'Invalid session user' });
    }
    req.currentUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function buildConversationLines(subtitles) {
  const list = Array.isArray(subtitles) ? subtitles : [];
  return list
    .map((item) => {
      const role = item.speakerRole === 'patient' ? 'Patient' : 'Doctor';
      const text = String(item.subtitleText || item.originalText || '').trim();
      const lang = item.subtitleLanguage || 'auto';
      if (!text) return null;
      return `${role} (${lang}): ${text}`;
    })
    .filter(Boolean);
}

function buildAutoSoapFromVisit(visit) {
  const turns = Array.isArray(visit.subtitles) ? visit.subtitles : [];
  const patientLines = turns
    .filter((t) => t.speakerRole === 'patient')
    .map((t) => t.subtitleText || t.originalText)
    .filter(Boolean);
  const doctorLines = turns
    .filter((t) => t.speakerRole === 'doctor')
    .map((t) => t.subtitleText || t.originalText)
    .filter(Boolean);

  const subjective =
    patientLines.length > 0
      ? `Patient reported: ${patientLines.join(' ')}`
      : `Consultation (${visit.visitType || 'general'}) completed with patient.`;
  const objective =
    turns.length > 0
      ? `Recorded ${turns.length} spoken turns (${doctorLines.length} Doctor, ${patientLines.length} Patient).`
      : 'Telehealth audio consultation completed.';
  const assessment =
    doctorLines.length > 0
      ? `Clinician assessment from call: ${doctorLines.join(' ')}`
      : 'Initial clinical assessment pending clinician review.';
  const plan =
    'Follow up as advised during consultation; review approved summary and schedule next appointment if needed.';

  return {
    soapDraft: { subjective, objective, assessment, plan },
    patientSummary: {
      statusText: 'Generated automatically after call ended',
      spokenSummary: `${subjective} ${plan}`,
      sentAt: new Date(),
    },
  };
}

router.post('/start', requireAuth, async (req, res) => {
  try {
    if (req.currentUser.role !== 'doctor') {
      return res.status(403).json({ error: 'Only doctors can start calls' });
    }
    const { patientId, visitType } = req.body;
    const patient = await User.findById(patientId);
    if (!patient || patient.role !== 'patient') {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const visit = await Visit.create({
      doctorId: req.currentUser._id,
      patientId: patient._id,
      visitType: visitType || 'primary_care_followup',
      callStatus: 'ringing',
      consentStatus: 'granted',
      noteAnalysisActive: true,
      subtitles: [],
      conversationReview: [],
      consentEvents: [
        {
          action: 'granted',
          byRole: 'doctor',
          at: new Date(),
        },
      ],
    });

    await recordAudit({
      doctorId: req.currentUser._id,
      visitId: visit._id,
      actorId: req.currentUser._id,
      actorRole: 'doctor',
      action: 'call_started',
      details: `Started call with ${patient.name}`,
    });

    res.json({ visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:visitId/respond', requireAuth, async (req, res) => {
  try {
    const { decision } = req.body;
    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }
    if (String(visit.patientId) !== String(req.currentUser._id)) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (decision === 'accept') {
      visit.callStatus = 'active';
      visit.startedAt = visit.startedAt || new Date();
    } else if (decision === 'decline') {
      visit.callStatus = 'declined';
      visit.endedAt = new Date();
    } else {
      return res.status(400).json({ error: 'Invalid decision' });
    }

    await visit.save();
    await recordAudit({
      doctorId: visit.doctorId,
      visitId: visit._id,
      actorId: req.currentUser._id,
      actorRole: 'patient',
      action: `call_${decision}ed`,
      details: `Patient ${decision}ed call`,
    });

    res.json({ visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:visitId/end', requireAuth, async (req, res) => {
  try {
    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }
    const isParticipant =
      String(visit.doctorId) === String(req.currentUser._id) ||
      String(visit.patientId) === String(req.currentUser._id);
    if (!isParticipant) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    visit.callStatus = 'ended';
    visit.endedAt = new Date();
    visit.noteAnalysisActive = false;

    if (Array.isArray(req.body?.subtitles) && req.body.subtitles.length > 0 && visit.consentStatus !== 'revoked') {
      const existingKeys = new Set(
        (visit.subtitles || []).map((s) => `${s.speakerRole}|${s.subtitleText}|${s.at || ''}`)
      );
      for (const item of req.body.subtitles) {
        const cleanText = String(item.subtitleText || item.originalText || '').trim();
        if (!cleanText) continue;
        const role = item.speakerRole === 'patient' ? 'patient' : 'doctor';
        const key = `${role}|${cleanText}|${item.at || ''}`;
        if (!existingKeys.has(key)) {
          existingKeys.add(key);
          visit.subtitles.push({
            speakerRole: role,
            subtitleLanguage: item.subtitleLanguage || 'unknown',
            subtitleText: cleanText,
            originalText: cleanText,
            at: item.at ? new Date(item.at) : new Date(),
          });
        }
      }
    }

    visit.conversationReview = buildConversationLines(visit.subtitles);

    let note = await Note.findOne({ visitId: visit._id });
    if (visit.consentStatus !== 'revoked') {
      const generated = buildAutoSoapFromVisit(visit);
      visit.summary = generated.patientSummary.spokenSummary;
      visit.postCallSummary = generated.patientSummary.spokenSummary;

      if (!note) {
        note = await Note.create({
          visitId: visit._id,
          doctorId: visit.doctorId,
          patientId: visit.patientId,
          status: 'draft',
          soapDraft: generated.soapDraft,
          patientSummary: generated.patientSummary,
        });
      } else if (note.status !== 'approved') {
        note.soapDraft = {
          subjective: generated.soapDraft.subjective,
          objective: generated.soapDraft.objective,
          assessment: generated.soapDraft.assessment,
          plan: generated.soapDraft.plan,
        };
        note.patientSummary = generated.patientSummary;
        await note.save();
      }
    }

    await visit.save();

    await recordAudit({
      doctorId: visit.doctorId,
      visitId: visit._id,
      actorId: req.currentUser._id,
      actorRole: req.currentUser.role,
      action: 'call_ended_soap_generated',
      details: `Call ended by ${req.currentUser.role}; SOAP status: ${note?.status || 'none'}`,
    });

    res.json({ visit, note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/history', requireAuth, async (req, res) => {
  try {
    const filter =
      req.currentUser.role === 'doctor'
        ? { doctorId: req.currentUser._id }
        : { patientId: req.currentUser._id };

    const visits = await Visit.find(filter)
      .populate('doctorId', 'name preferredLanguage')
      .populate('patientId', 'name preferredLanguage medicalSummary historySummary notes')
      .sort({ createdAt: -1 });

    res.json({ visits });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:visitId', requireAuth, async (req, res) => {
  try {
    const visit = await Visit.findById(req.params.visitId)
      .populate('doctorId', 'name preferredLanguage')
      .populate('patientId', 'name preferredLanguage medicalSummary historySummary notes');

    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }

    const note = await Note.findOne({ visitId: visit._id });
    res.json({ visit, note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.router = router;
module.exports.requireAuth = requireAuth;
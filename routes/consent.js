const express = require('express');
const Visit = require('../models/Visit');
const Note = require('../models/Note');
const { requireAuth } = require('./calls');
const { recordAudit } = require('../services/audit');

const router = express.Router();

router.post('/:visitId', requireAuth, async (req, res) => {
  try {
    const { action } = req.body;
    if (!['grant', 'revoke', 'reconsent'].includes(action)) {
      return res.status(400).json({ error: 'Action must be grant, revoke, or reconsent' });
    }

    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }

    const isParticipant =
      String(visit.doctorId) === String(req.currentUser._id) ||
      String(visit.patientId) === String(req.currentUser._id);

    if (!isParticipant) {
      return res.status(403).json({ error: 'Not authorized for this visit' });
    }

    if (visit.callStatus !== 'active') {
      return res.status(400).json({ error: 'Consent can only be changed during an active call' });
    }

    if (action === 'grant') {
      visit.consentStatus = 'granted';
      visit.noteAnalysisActive = true;
      visit.consentEvents.push({
        action: 'granted',
        byRole: req.currentUser.role,
        at: new Date(),
      });
      await visit.save();

      await recordAudit({
        doctorId: visit.doctorId,
        visitId: visit._id,
        actorId: req.currentUser._id,
        actorRole: req.currentUser.role,
        action: 'consent_granted',
        details: `Consent granted by ${req.currentUser.role}; SOAP analysis active`,
      });
    } else if (action === 'revoke') {
      visit.consentStatus = 'revoked';
      visit.noteAnalysisActive = false;
      visit.subtitles = [];
      visit.consentEvents.push({
        action: 'revoked',
        byRole: req.currentUser.role,
        at: new Date(),
      });
      await visit.save();

      await Note.updateOne(
        { visitId: visit._id },
        {
          $set: {
            soapDraft: { subjective: '', objective: '', assessment: '', plan: '' },
            finalNote: { subjective: '', objective: '', assessment: '', plan: '' },
            status: 'draft',
            patientSummary: { statusText: '', spokenSummary: '', sentAt: null },
          },
        }
      );

      await recordAudit({
        doctorId: visit.doctorId,
        visitId: visit._id,
        actorId: req.currentUser._id,
        actorRole: req.currentUser.role,
        action: 'consent_revoked',
        details: `Consent revoked by ${req.currentUser.role}; SOAP analysis stopped and visit data cleared`,
      });
    } else if (action === 'reconsent') {
      visit.consentStatus = 'granted';
      visit.noteAnalysisActive = true;
      visit.consentEvents.push({
        action: 'reconsented',
        byRole: req.currentUser.role,
        at: new Date(),
      });
      await visit.save();

      await recordAudit({
        doctorId: visit.doctorId,
        visitId: visit._id,
        actorId: req.currentUser._id,
        actorRole: req.currentUser.role,
        action: 'consent_reconsented',
        details: `Re-consented by ${req.currentUser.role}; SOAP analysis resumed`,
      });
    }

    res.json({ visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
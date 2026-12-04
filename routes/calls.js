const express = require('express');
const User = require('../models/User');
const Visit = require('../models/Visit');
const Note = require('../models/Note');
const { getSession } = require('./auth');
const { recordAudit } = require('../services/audit');

const router = express.Router();

async function requireAuth(req, res, next) {
  const sess = getSession(req);
  if (!sess) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const user = await User.findById(sess.userId);
  if (!user) {
    return res.status(401).json({ error: 'User not found' });
  }
  req.currentUser = user;
  next();
}

router.post('/start', requireAuth, async (req, res) => {
  try {
    if (req.currentUser.role !== 'doctor') {
      return res.status(403).json({ error: 'Only a doctor can initiate a call' });
    }

    const { patientId, visitType } = req.body;
    if (!['primary_care_followup', 'mental_health_checkin'].includes(visitType)) {
      return res.status(400).json({ error: 'Invalid visit type' });
    }

    const doctor = await User.findById(req.currentUser._id);
    const patient = await User.findOne({ _id: patientId, role: 'patient' });

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    if (doctor.inActiveCall) {
      return res.status(409).json({ error: 'Doctor is already in an active call' });
    }
    if (patient.inActiveCall) {
      return res.status(409).json({ error: 'Patient is currently unavailable in another call' });
    }

    const visit = await Visit.create({
      doctorId: doctor._id,
      patientId: patient._id,
      visitType,
      callStatus: 'ringing',
      consentStatus: 'pending',
      noteAnalysisActive: false,
    });

    doctor.inActiveCall = true;
    doctor.activeCallId = visit._id;
    await doctor.save();

    patient.inActiveCall = true;
    patient.activeCallId = visit._id;
    await patient.save();

    await Note.create({
      visitId: visit._id,
      doctorId: doctor._id,
      patientId: patient._id,
      visitType,
      status: 'draft',
    });

    await recordAudit({
      doctorId: doctor._id,
      visitId: visit._id,
      actorId: doctor._id,
      actorRole: 'doctor',
      action: 'call_started',
      details: `Call initiated with patient ${patient._id} for ${visitType}`,
    });

    res.status(201).json({ visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:visitId/respond', requireAuth, async (req, res) => {
  try {
    const { decision } = req.body;
    if (!['accept', 'decline'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be accept or decline' });
    }

    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }
    if (String(visit.patientId) !== String(req.currentUser._id)) {
      return res.status(403).json({ error: 'Only the called patient can respond' });
    }
    if (visit.callStatus !== 'ringing') {
      return res.status(400).json({ error: 'Call is no longer ringing' });
    }

    if (decision === 'accept') {
      visit.callStatus = 'active';
      visit.startedAt = new Date();
      await visit.save();

      await recordAudit({
        doctorId: visit.doctorId,
        visitId: visit._id,
        actorId: req.currentUser._id,
        actorRole: 'patient',
        action: 'call_accepted',
        details: 'Patient accepted call; normal call active (consent pending)',
      });
    } else {
      visit.callStatus = 'declined';
      visit.endedAt = new Date();
      await visit.save();

      await User.updateMany(
        { _id: { $in: [visit.doctorId, visit.patientId] } },
        { $set: { inActiveCall: false, activeCallId: null } }
      );

      await recordAudit({
        doctorId: visit.doctorId,
        visitId: visit._id,
        actorId: req.currentUser._id,
        actorRole: 'patient',
        action: 'call_declined',
        details: 'Patient declined call',
      });
    }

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
      return res.status(403).json({ error: 'Not authorized for this visit' });
    }

    visit.callStatus = 'ended';
    visit.noteAnalysisActive = false;
    if (!visit.endedAt) {
      visit.endedAt = new Date();
    }
    await visit.save();

    await User.updateMany(
      { _id: { $in: [visit.doctorId, visit.patientId] } },
      { $set: { inActiveCall: false, activeCallId: null } }
    );

    await recordAudit({
      doctorId: visit.doctorId,
      visitId: visit._id,
      actorId: req.currentUser._id,
      actorRole: req.currentUser.role,
      action: 'call_ended',
      details: `Call cut by ${req.currentUser.role}`,
    });

    res.json({ visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/history', requireAuth, async (req, res) => {
  try {
    const query =
      req.currentUser.role === 'doctor'
        ? { doctorId: req.currentUser._id }
        : { patientId: req.currentUser._id };

    const visits = await Visit.find(query)
      .populate('doctorId', 'name preferredLanguage')
      .populate('patientId', 'name preferredLanguage')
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
      .populate('patientId', 'name preferredLanguage syntheticRecord');

    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }

    const isParticipant =
      String(visit.doctorId._id) === String(req.currentUser._id) ||
      String(visit.patientId._id) === String(req.currentUser._id);

    if (!isParticipant) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const note = await Note.findOne({ visitId: visit._id });
    res.json({ visit, note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = { router, requireAuth };
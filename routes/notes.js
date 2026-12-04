const express = require('express');
const Note = require('../models/Note');
const Visit = require('../models/Visit');
const AuditLog = require('../models/AuditLog');
const { requireAuth } = require('./calls');
const { recordAudit } = require('../services/audit');

const router = express.Router();

router.get('/:visitId', requireAuth, async (req, res) => {
  try {
    const visit = await Visit.findById(req.params.visitId);
    if (!visit) {
      return res.status(404).json({ error: 'Visit not found' });
    }

    const isParticipant =
      String(visit.doctorId) === String(req.currentUser._id) ||
      String(visit.patientId) === String(req.currentUser._id);

    if (!isParticipant) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const note = await Note.findOne({ visitId: visit._id });
    res.json({ note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:visitId/edit', requireAuth, async (req, res) => {
  try {
    if (req.currentUser.role !== 'doctor') {
      return res.status(403).json({ error: 'Only a doctor can edit a SOAP note' });
    }

    const note = await Note.findOne({
      visitId: req.params.visitId,
      doctorId: req.currentUser._id,
    });

    if (!note) {
      return res.status(404).json({ error: 'Note not found for this doctor' });
    }

    const { subjective, objective, assessment, plan } = req.body;
    note.soapDraft = {
      subjective: subjective !== undefined ? subjective : note.soapDraft.subjective,
      objective: objective !== undefined ? objective : note.soapDraft.objective,
      assessment: assessment !== undefined ? assessment : note.soapDraft.assessment,
      plan: plan !== undefined ? plan : note.soapDraft.plan,
    };
    note.editedByDoctor = true;
    if (note.status === 'rejected') {
      note.status = 'draft';
    }
    await note.save();

    await recordAudit({
      doctorId: req.currentUser._id,
      visitId: note.visitId,
      actorId: req.currentUser._id,
      actorRole: 'doctor',
      action: 'note_edited',
      details: 'Doctor edited SOAP draft',
    });

    res.json({ note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:visitId/reject', requireAuth, async (req, res) => {
  try {
    if (req.currentUser.role !== 'doctor') {
      return res.status(403).json({ error: 'Only a doctor can reject a SOAP note' });
    }

    const note = await Note.findOne({
      visitId: req.params.visitId,
      doctorId: req.currentUser._id,
    });

    if (!note) {
      return res.status(404).json({ error: 'Note not found for this doctor' });
    }

    note.status = 'rejected';
    note.rejectionReason = (req.body.reason || 'Needs revision').trim();
    await note.save();

    await recordAudit({
      doctorId: req.currentUser._id,
      visitId: note.visitId,
      actorId: req.currentUser._id,
      actorRole: 'doctor',
      action: 'note_rejected',
      details: `Rejected note: ${note.rejectionReason}`,
    });

    res.json({ note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:visitId/approve', requireAuth, async (req, res) => {
  try {
    if (req.currentUser.role !== 'doctor') {
      return res.status(403).json({ error: 'Only a doctor can approve a SOAP note' });
    }

    const note = await Note.findOne({
      visitId: req.params.visitId,
      doctorId: req.currentUser._id,
    });

    if (!note) {
      return res.status(404).json({ error: 'Note not found for this doctor' });
    }

    const sourceSoap = req.body.finalNote || note.soapDraft;
    note.finalNote = {
      subjective: sourceSoap.subjective || note.soapDraft.subjective || '',
      objective: sourceSoap.objective || note.soapDraft.objective || '',
      assessment: sourceSoap.assessment || note.soapDraft.assessment || '',
      plan: sourceSoap.plan || note.soapDraft.plan || '',
    };
    note.soapDraft = { ...note.finalNote };
    if (req.body.finalNote) {
      note.editedByDoctor = true;
    }
    note.status = 'approved';
    note.approvedAt = new Date();

    const spokenBits = [note.finalNote.subjective, note.finalNote.plan]
      .filter(Boolean)
      .join(' — ');

    note.patientSummary = {
      statusText: 'Consultation note approved by your doctor',
      spokenSummary:
        (req.body.patientSummaryText || '').trim() ||
        spokenBits ||
        'Your consultation was completed and reviewed by your doctor.',
      sentAt: new Date(),
    };

    await note.save();

    await recordAudit({
      doctorId: req.currentUser._id,
      visitId: note.visitId,
      actorId: req.currentUser._id,
      actorRole: 'doctor',
      action: 'note_approved',
      details: 'Approved final SOAP note and shared patient summary',
    });

    res.json({ note });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/audit/search', requireAuth, async (req, res) => {
  try {
    const query = {};
    if (req.currentUser.role === 'doctor') {
      query.doctorId = req.currentUser._id;
    } else {
      const patientVisits = await Visit.find({ patientId: req.currentUser._id }).select('_id');
      query.visitId = { $in: patientVisits.map((v) => v._id) };
    }

    if (req.query.action) {
      query.action = req.query.action;
    }
    if (req.query.visitId) {
      query.visitId = req.query.visitId;
    }

    const logs = await AuditLog.find(query).sort({ createdAt: -1 }).limit(200);
    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/team/metrics', requireAuth, async (req, res) => {
  try {
    const filter = req.currentUser.role === 'doctor' ? { doctorId: req.currentUser._id } : {};
    const notes = await Note.find(filter);

    const totalNotes = notes.length;
    const approvedCount = notes.filter((n) => n.status === 'approved').length;
    const editedCount = notes.filter((n) => n.editedByDoctor).length;
    const rejectedCount = notes.filter((n) => n.status === 'rejected').length;

    const avgLatencyMs =
      totalNotes > 0
        ? Math.round(notes.reduce((acc, n) => acc + (n.latencyMs || 0), 0) / totalNotes)
        : 0;

    const totalEstimatedCostInr = Number(
      notes.reduce((acc, n) => acc + (n.estimatedCostInr || 0), 0).toFixed(4)
    );

    res.json({
      totalNotes,
      acceptanceRate: totalNotes > 0 ? Number(((approvedCount / totalNotes) * 100).toFixed(1)) : 0,
      editRate: totalNotes > 0 ? Number(((editedCount / totalNotes) * 100).toFixed(1)) : 0,
      rejectionRate: totalNotes > 0 ? Number(((rejectedCount / totalNotes) * 100).toFixed(1)) : 0,
      avgLatencyMs,
      totalEstimatedCostInr,
      avgCostPerNoteInr:
        totalNotes > 0 ? Number((totalEstimatedCostInr / totalNotes).toFixed(4)) : 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
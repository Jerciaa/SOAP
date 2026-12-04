const express = require('express');
const crypto = require('crypto');
const User = require('../models/User');
const { recordAudit } = require('../services/audit');

const router = express.Router();

const sessions = new Map();

function getSession(req) {
  const sessionId = req.header('x-session-id');
  if (!sessionId) return null;
  return sessions.get(sessionId) || null;
}

router.get('/accounts', async (req, res) => {
  try {
    const filter = {};
    if (req.query.role === 'doctor' || req.query.role === 'patient') {
      filter.role = req.query.role;
    }
    const accounts = await User.find(filter).select('-__v').sort({ name: 1 });
    res.json({ accounts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { userId, existingSessionId } = req.body;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Account not found' });
    }

    const sessionId = existingSessionId || crypto.randomUUID();
    sessions.set(sessionId, {
      userId: String(user._id),
      role: user.role,
      loggedInAt: new Date(),
    });

    if (user.role === 'doctor') {
      await recordAudit({
        doctorId: user._id,
        actorId: user._id,
        actorRole: 'doctor',
        action: 'doctor_login',
        details: `Session ${sessionId.slice(0, 8)} started`,
      });
    }

    res.json({ sessionId, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', async (req, res) => {
  try {
    const sess = getSession(req);
    if (!sess) {
      return res.status(401).json({ error: 'Not logged in' });
    }
    const user = await User.findById(sess.userId).select('-__v');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/logout', (req, res) => {
  const sessionId = req.header('x-session-id');
  if (sessionId) {
    sessions.delete(sessionId);
  }
  res.json({ ok: true });
});

module.exports = router;
module.exports.router = router;
module.exports.getSession = getSession;
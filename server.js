const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const connectDB = require('./config/db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '25mb' }));
app.use(express.static('public'));

app.get('/health', (req, res) => {
  res.status(200).json({ ok: true });
});

const authModule = require('./routes/auth');
const callsModule = require('./routes/calls');
const consentModule = require('./routes/consent');
const turnsModule = require('./routes/turns');
const notesModule = require('./routes/notes');

app.use('/api/auth', authModule.router || authModule);
app.use('/api/calls', callsModule.router || callsModule);
app.use('/api/consent', consentModule.router || consentModule);
app.use('/api/turns', turnsModule.router || turnsModule);
app.use('/api/notes', notesModule.router || notesModule);

app.get('/', (req, res) => res.sendFile('index.html', { root: 'public' }));
app.get('/doctor', (req, res) => res.sendFile('doctor.html', { root: 'public' }));
app.get('/patient', (req, res) => res.sendFile('patient.html', { root: 'public' }));
app.get('/audit', (req, res) => res.sendFile('audit.html', { root: 'public' }));
app.get('/review', (req, res) => res.sendFile('review.html', { root: 'public' }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const socketsByUser = new Map();

function broadcastAll(payload) {
  const raw = JSON.stringify(payload);
  for (const [, clientWs] of socketsByUser.entries()) {
    if (clientWs && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(raw);
    }
  }
}

wss.on('connection', (ws) => {
  let boundUserId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'register' && msg.userId) {
      boundUserId = String(msg.userId);
      socketsByUser.set(boundUserId, ws);
      return;
    }

    if (msg.type === 'sync' && !msg.targetUserId) {
      broadcastAll({ ...msg, fromUserId: boundUserId || null });
      return;
    }

    if (msg.targetUserId) {
      const targetWs = socketsByUser.get(String(msg.targetUserId));
      if (targetWs && targetWs.readyState === WebSocket.OPEN) {
        targetWs.send(
          JSON.stringify({
            ...msg,
            fromUserId: boundUserId || msg.fromUserId || null,
          })
        );
      }
      if (msg.type === 'sync' || msg.type === 'live-subtitle') {
        broadcastAll({
          ...msg,
          fromUserId: boundUserId || msg.fromUserId || null,
        });
      }
    }
  });

  ws.on('close', () => {
    if (boundUserId && socketsByUser.get(boundUserId) === ws) {
      socketsByUser.delete(boundUserId);
    }
  });
});

connectDB().then(() => {
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});
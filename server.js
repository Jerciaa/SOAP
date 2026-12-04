require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
const connectDB = require('./config/db');
const { router: authRouter } = require('./routes/auth');
const { router: callsRouter } = require('./routes/calls');
const consentRouter = require('./routes/consent');
const turnsRouter = require('./routes/turns');
const notesRouter = require('./routes/notes');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/doctor', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'doctor.html'));
});

app.get('/patient', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'patient.html'));
});

app.get('/audit', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'audit.html'));
});

app.use('/api/auth', authRouter);
app.use('/api/calls', callsRouter);
app.use('/api/consent', consentRouter);
app.use('/api/turns', turnsRouter);
app.use('/api/notes', notesRouter);

const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const socketsByUser = new Map();

wss.on('connection', (ws) => {
  let boundUserId = null;

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'register' && msg.userId) {
        boundUserId = String(msg.userId);
        if (!socketsByUser.has(boundUserId)) {
          socketsByUser.set(boundUserId, new Set());
        }
        socketsByUser.get(boundUserId).add(ws);
        return;
      }

      if (msg.targetUserId) {
        const targets = socketsByUser.get(String(msg.targetUserId));
        if (targets) {
          for (const client of targets) {
            if (client.readyState === 1) {
              client.send(JSON.stringify({ ...msg, fromUserId: boundUserId }));
            }
          }
        }
      }
    } catch (_err) {}
  });

  ws.on('close', () => {
    if (boundUserId && socketsByUser.has(boundUserId)) {
      socketsByUser.get(boundUserId).delete(ws);
    }
  });
});

const PORT = process.env.PORT || 3000;

connectDB()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to connect to MongoDB:', err.message);
    process.exit(1);
  });
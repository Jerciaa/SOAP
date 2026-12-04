const http = require('http');
const express = require('express');
const WebSocket = require('ws');
const connectDB = require('./config/db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('public'));

app.get('/health', (req, res) => {
  res.status(200).json({ ok: true });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/calls', require('./routes/calls'));
app.use('/api/consent', require('./routes/consent'));
app.use('/api/turns', require('./routes/turns'));
app.use('/api/notes', require('./routes/notes'));

app.get('/', (req, res) => res.sendFile('index.html', { root: 'public' }));
app.get('/doctor', (req, res) => res.sendFile('doctor.html', { root: 'public' }));
app.get('/patient', (req, res) => res.sendFile('patient.html', { root: 'public' }));
app.get('/audit', (req, res) => res.sendFile('audit.html', { root: 'public' }));

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const socketsByUser = new Map();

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
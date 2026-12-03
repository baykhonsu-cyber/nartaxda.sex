'use strict';
/**
 * NƏRDAX server girişi.
 *   İstehsal:  GOOGLE_APPLICATION_CREDENTIALS=key.json node server/index.js
 *   Lokal test: DEV_AUTH=1 node server/index.js   (token = "dev:<uid>:<ad>", yaddaşda saxlama)
 *
 * Müştəri qoşulandan sonra İLK mesaj {type:'auth', token} olmalıdır (10 saniyə içində).
 * Token = Firebase Authentication ID token (Google ilə giriş).
 */
const http = require('http');
const { WebSocketServer } = require('ws');
const { Hub } = require('./hub');

const PORT = process.env.PORT || 8080;
const DEV = process.env.DEV_AUTH === '1';

let store;
let verifyToken;
if (DEV) {
  const { MemoryStore } = require('./store_memory');
  store = new MemoryStore();
  verifyToken = async (token) => {
    const [, uid, name] = String(token).split(':');
    if (!uid) throw new Error('bad dev token');
    return { uid, name: name || uid };
  };
} else {
  const admin = require('firebase-admin');
  admin.initializeApp();
  const { FirestoreStore } = require('./store_firestore');
  store = new FirestoreStore(admin.firestore());
  verifyToken = async (token) => {
    const d = await admin.auth().verifyIdToken(token);
    return { uid: d.uid, name: (d.name || 'Oyunçu').slice(0, 20), avatar: d.picture || null };
  };
}

// TURN (coturn, use-auth-secret rejimi) — NAT arxasındakı oyunçular üçün səs bağlantısını təmin edir.
//   TURN_URLS="turn:turn.example.com:3478,turns:turn.example.com:5349" TURN_SECRET=...
const turn = process.env.TURN_URLS && process.env.TURN_SECRET
  ? { urls: process.env.TURN_URLS.split(','), secret: process.env.TURN_SECRET, ttl: 3600 } : null;
const hub = new Hub({ store, turn });
hub.start();

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  res.writeHead(404); res.end();
});
// maxPayload 16 KB: WebRTC SDP mesajları üçün kifayətdir
const wss = new WebSocketServer({ server, maxPayload: 16384 });

wss.on('connection', (ws) => {
  const conn = { send: (s) => ws.readyState === 1 && ws.send(s), close: () => ws.close(), uid: null };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const authTimer = setTimeout(() => { if (!conn.uid) ws.close(4001, 'auth timeout'); }, 10000);

  // Sürət limiti: saniyədə 30-dan çox mesaj → bağlantı kəsilir
  let windowStart = Date.now(), count = 0;
  let authing = false;

  ws.on('message', async (data) => {
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 30) return ws.close(4008, 'flood');

    const raw = data.toString();
    if (!conn.uid) {
      if (authing) return;
      authing = true;
      try {
        const msg = JSON.parse(raw);
        if (msg.type !== 'auth') throw new Error('auth required');
        const profile = await verifyToken(msg.token);
        clearTimeout(authTimer);
        await hub.connect(conn, profile);
      } catch {
        ws.close(4003, 'unauthorized');
      }
      authing = false;
      return;
    }
    hub.onMessage(conn, raw);
  });

  ws.on('close', () => { clearTimeout(authTimer); if (conn.uid) hub.disconnect(conn); });
  ws.on('error', () => {});
});

// Ürək döyüntüsü: 30 saniyədə cavab verməyən bağlantı qopmuş sayılır (zəif internet üçün hub grace müddəti gözləyir)
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`NƏRDAX server :${PORT} ${DEV ? '(DEV_AUTH)' : ''}`));

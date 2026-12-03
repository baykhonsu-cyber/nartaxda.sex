'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { Hub } = require('./hub');
const { MemoryStore } = require('./store_memory');

class FakeConn {
  constructor() { this.sent = []; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() {}
  last(t) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].type === t) return this.sent[i]; return null; }
  all(t) { return this.sent.filter((m) => m.type === t); }
}
const login = async (hub, uid, name = uid) => { const c = new FakeConn(); await hub.connect(c, { uid, name }); return c; };
const send = (hub, c, m) => hub.onMessage(c, JSON.stringify(m));
const OFFER = { type: 'offer', sdp: 'v=0...' };

(async () => {
  const hub = new Hub({ store: new MemoryStore(), turn: { urls: ['turn:t.example.com:3478'], secret: 's3cret', ttl: 600 } });

  // 1) Özəl səsli otaq: yaratmaq, qoşulmaq, siqnal yönləndirmə
  const a = await login(hub, 'a', 'Aysel'), b = await login(hub, 'b', 'Murad'), c = await login(hub, 'c'), d = await login(hub, 'd'), e = await login(hub, 'e'), f = await login(hub, 'f');
  await send(hub, a, { type: 'voice_create' });
  const ja = a.last('voice_joined');
  assert.ok(ja && /^[A-Z2-9]{6}$/.test(ja.code) && ja.peers.length === 0);
  // TURN etibarnaməsi düzgün HMAC ilə
  const turn = ja.ice.find((s) => s.username);
  assert.strictEqual(turn.credential, crypto.createHmac('sha1', 's3cret').update(turn.username).digest('base64'));
  assert.ok(turn.username.endsWith(':a') && Number(turn.username.split(':')[0]) > Date.now() / 1000);
  await send(hub, b, { type: 'voice_join', code: ja.code.toLowerCase() });
  const jb = b.last('voice_joined');
  assert.deepStrictEqual(jb.peers.map((p) => p.uid), ['a']);
  assert.strictEqual(a.last('voice_peer_joined').uid, 'b');
  await send(hub, b, { type: 'voice_signal', to: 'a', data: OFFER });
  assert.deepStrictEqual(a.last('voice_signal'), { type: 'voice_signal', from: 'b', data: OFFER });
  await send(hub, a, { type: 'voice_signal', to: 'b', data: { candidate: null } });
  assert.strictEqual(b.last('voice_signal').from, 'a');
  await send(hub, b, { type: 'voice_state', muted: true });
  assert.deepStrictEqual([a.last('voice_peer_state').uid, a.last('voice_peer_state').muted], ['b', true]);
  console.log('1) özəl səsli otaq + siqnal OK');

  // 2) Təhlükəsizlik: kanaldan kənar, öz-özünə, pis forma, böyük məlumat
  await send(hub, c, { type: 'voice_signal', to: 'a', data: OFFER });
  assert.strictEqual(c.last('error').code, 'not_in_voice');
  await send(hub, a, { type: 'voice_signal', to: 'c', data: OFFER });
  assert.strictEqual(a.last('error').code, 'bad_message', 'kanalda olmayana siqnal olmaz');
  await send(hub, a, { type: 'voice_signal', to: 'a', data: OFFER });
  assert.strictEqual(a.last('error').code, 'bad_message');
  await send(hub, a, { type: 'voice_signal', to: 'b', data: { type: 'evil', sdp: 1 } });
  assert.strictEqual(a.last('error').code, 'bad_message');
  await send(hub, a, { type: 'voice_signal', to: 'b', data: { type: 'offer', sdp: 'x'.repeat(9000) } });
  assert.strictEqual(a.last('error').code, 'bad_message');
  await send(hub, a, { type: 'voice_join', code: ja.code });
  assert.strictEqual(a.last('error').code, 'already_in_voice');
  await send(hub, c, { type: 'voice_join', code: 'ZZZZZZ' });
  assert.strictEqual(c.last('error').code, 'voice_not_found');
  console.log('2) təhlükəsizlik yoxlamaları OK');

  // 3) Tutum 4, bloklama
  await send(hub, c, { type: 'voice_join', code: ja.code });
  await send(hub, d, { type: 'voice_join', code: ja.code });
  assert.ok(d.last('voice_joined') && d.last('voice_joined').peers.length === 3);
  await send(hub, e, { type: 'voice_join', code: ja.code });
  assert.strictEqual(e.last('error').code, 'voice_full');
  await send(hub, a, { type: 'voice_leave' });
  assert.ok(a.last('voice_left'));
  assert.strictEqual(b.last('voice_peer_left').uid, 'a');
  await send(hub, f, { type: 'block', uid: 'e' });
  await send(hub, f, { type: 'voice_create' });
  const code2 = f.last('voice_joined').code;
  await send(hub, e, { type: 'voice_join', code: code2 });
  assert.strictEqual(e.last('error').code, 'cannot_join', 'bloklanmışla eyni kanal olmaz');
  console.log('3) tutum və bloklama OK');

  // 4) Bağlantı qopanda kanaldan çıxır, boş kanal silinir
  hub.disconnect(c);
  assert.strictEqual(d.last('voice_peer_left').uid, 'c');
  hub.disconnect(b); hub.disconnect(d);
  assert.strictEqual(hub.voiceCodes.has(ja.code), false, 'boş kanal silinməlidir');
  console.log('4) qopma və təmizləmə OK');

  // 5) Oyun kanalı: yalnız oyunda; oyun bitəndə bağlanır
  const hub2 = new Hub({ store: new MemoryStore() });
  const p = await login(hub2, 'p'), q = await login(hub2, 'q'), r = await login(hub2, 'r');
  await send(hub2, p, { type: 'voice_join' });
  assert.strictEqual(p.last('error').code, 'not_in_game');
  await send(hub2, p, { type: 'find_match' }); await send(hub2, q, { type: 'find_match' });
  await send(hub2, p, { type: 'voice_join' });
  assert.deepStrictEqual(p.last('voice_joined').ice[0].urls, ['stun:stun.l.google.com:19302']);
  assert.strictEqual(p.last('voice_joined').ice.length, 1, 'TURN yoxdursa yalnız STUN');
  await send(hub2, q, { type: 'voice_join' });
  assert.strictEqual(q.last('voice_joined').peers[0].uid, 'p');
  await send(hub2, r, { type: 'voice_join' });
  assert.strictEqual(r.last('error').code, 'not_in_game', 'kənar oyunçu oyun kanalına qoşula bilməz');
  await send(hub2, p, { type: 'resign' });
  assert.ok(p.last('voice_ended') && q.last('voice_ended'));
  assert.strictEqual(hub2.channels.size, 0);
  console.log('5) oyun kanalı OK');

  // 6) Oyunda bloklanmış rəqiblə səs olmur
  const s = await login(hub2, 's'), t = await login(hub2, 't');
  await send(hub2, s, { type: 'find_match' }); await send(hub2, t, { type: 'find_match' });
  await send(hub2, t, { type: 'block', uid: 's' });
  await send(hub2, t, { type: 'voice_join' });
  assert.ok(t.last('voice_joined'), 'bloklayan tək qoşula bilər');
  await send(hub2, s, { type: 'voice_join' });
  assert.strictEqual(s.last('error').code, 'cannot_join', 'bloklanan rəqiblə səs olmaz');
  assert.strictEqual(t.all('voice_peer_joined').length, 0);
  console.log('6) oyunda bloklama OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

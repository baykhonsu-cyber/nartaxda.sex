'use strict';
const assert = require('assert');
const { Hub } = require('./hub');
const { MemoryStore } = require('./store_memory');
const AI = require('../ai');

class FakeConn {
  constructor() { this.sent = []; this.closed = false; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  last(type) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].type === type) return this.sent[i]; return null; }
  all(type) { return this.sent.filter((m) => m.type === type); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(hub, uid, name = uid) {
  const c = new FakeConn();
  await hub.connect(c, { uid, name });
  return c;
}
const send = (hub, c, msg) => hub.onMessage(c, JSON.stringify(msg));

async function startRandomMatch(hub, a, b) {
  await send(hub, a, { type: 'find_match' });
  await send(hub, b, { type: 'find_match' });
  assert.ok(a.last('match_found') && b.last('match_found'), 'hər iki oyunçu rəqib tapmalıdır');
}

async function playToEnd(hub, conns, level = 'medium') {
  const byColor = {};
  for (const c of conns) byColor[c.last('match_found').you] = c;
  let guard = 0;
  while (!conns[0].last('game_over') && guard++ < 20000) {
    const st = conns[0].last('state').state;
    const c = byColor[st.turn];
    if (st.phase === 'over') { await sleep(5); continue; } // finish() asinxrondur
    if (st.phase === 'roll') await send(hub, c, { type: 'roll' });
    else {
      const seq = AI.chooseTurn(st, level);
      for (const m of seq) await send(hub, c, { type: 'move', from: m.from, die: m.die });
    }
  }
}

(async () => {
  // 1) Rəqib axtarışı + tam oyun + reytinq
  {
    const store = new MemoryStore();
    const hub = new Hub({ store });
    const a = await login(hub, 'alice'), b = await login(hub, 'bob');
    await startRandomMatch(hub, a, b);
    assert.notStrictEqual(a.last('match_found').you, b.last('match_found').you);
    await playToEnd(hub, [a, b]);
    const go = a.last('game_over');
    assert.ok(go && b.last('game_over'), 'oyun bitməlidir');
    assert.ok([1, 2].includes(go.points));
    const wr = go.ratings[go.winnerUid];
    assert.ok(wr[1] > wr[0], 'qalibin reytinqi artmalıdır');
    assert.strictEqual(store.results.length, 1);
    assert.ok(store.results[0].log.length > 50, 'tam gediş jurnalı saxlanmalıdır');
    const wRec = await store.getUser(go.winnerUid);
    assert.strictEqual(wRec.wins, 1);
    assert.strictEqual(wRec.score, go.points);
    console.log('1) tam oyun OK, xal =', go.points, 'səbəb =', go.reason);
  }

  // 2) Saxta gedişlər rədd edilir
  {
    const hub = new Hub({ store: new MemoryStore() });
    const a = await login(hub, 'a'), b = await login(hub, 'b');
    await startRandomMatch(hub, a, b);
    const white = a.last('match_found').you === 'w' ? a : b;
    const black = white === a ? b : a;
    await send(hub, black, { type: 'roll' });
    assert.strictEqual(black.last('error').code, 'not_your_turn');
    await send(hub, white, { type: 'move', from: 0, die: 3 });
    assert.strictEqual(white.last('error').code, 'bad_phase', 'zərsiz gediş olmaz');
    await send(hub, white, { type: 'roll' });
    await send(hub, white, { type: 'roll' });
    assert.strictEqual(white.last('error').code, 'bad_phase', 'ikinci dəfə zər atmaq olmaz');
    await send(hub, white, { type: 'move', from: 7, die: 2 });
    assert.strictEqual(white.last('error').code, 'illegal_move', 'daşı olmayan nöqtə');
    await send(hub, white, { type: 'move', from: 0, die: 9 });
    assert.strictEqual(white.last('error').code, 'illegal_move', 'yanlış zər');
    await send(hub, white, { type: 'move', from: 'x', die: 1 });
    assert.strictEqual(white.last('error').code, 'illegal_move');
    await hub.onMessage(white, '{bad json');
    assert.strictEqual(white.last('error').code, 'bad_json');
    console.log('2) saxta gedişlər rədd edildi OK');
  }

  // 3) Özəl otaq, kod ilə qoşulma, bloklanan oyunçu qoşula bilmir
  {
    const hub = new Hub({ store: new MemoryStore() });
    const a = await login(hub, 'host'), b = await login(hub, 'guest'), c = await login(hub, 'bad');
    await send(hub, a, { type: 'create_room' });
    const code = a.last('room_created').code;
    assert.match(code, /^[A-Z2-9]{6}$/);
    await send(hub, a, { type: 'block', uid: 'bad' });
    await send(hub, c, { type: 'join_room', code });
    assert.strictEqual(c.last('error').code, 'cannot_join');
    await send(hub, b, { type: 'join_room', code: code.toLowerCase() });
    assert.ok(a.last('match_found') && b.last('match_found'));
    await send(hub, c, { type: 'join_room', code });
    assert.strictEqual(c.last('error').code, 'room_not_found', 'dolu otağa qoşulmaq olmaz');
    console.log('3) özəl otaq OK');
  }

  // 4) Dostu istifadəçi ID ilə dəvət
  {
    const hub = new Hub({ store: new MemoryStore() });
    const a = await login(hub, 'u1', 'Aysel'), b = await login(hub, 'u2', 'Murad');
    await send(hub, a, { type: 'presence', uids: ['u2', 'nobody'] });
    assert.deepStrictEqual(a.last('presence').status, { u2: 'online', nobody: 'offline' });
    await send(hub, a, { type: 'invite', toUid: 'u2' });
    assert.strictEqual(a.last('error').code, 'not_friends', 'yalnız dostları dəvət etmək olar');
    await send(hub, a, { type: 'friend_request', toUid: 'u2' });
    await send(hub, b, { type: 'friend_accept', uid: 'u1' });
    await send(hub, a, { type: 'invite', toUid: 'u2' });
    const inv = b.last('invite');
    assert.ok(inv && inv.from.name === 'Aysel');
    await send(hub, b, { type: 'join_room', code: inv.code });
    assert.ok(a.last('match_found') && b.last('match_found'));
    await send(hub, a, { type: 'presence', uids: ['u2'] });
    assert.strictEqual(a.last('presence').status.u2, 'ingame');
    console.log('4) dostu dəvət etmək OK');
  }

  // 5) Bağlantı qopması, yenidən qoşulma, vaxt bitəndə texniki məğlubiyyət
  {
    const hub = new Hub({ store: new MemoryStore(), graceMs: 60 });
    const a = await login(hub, 'x'), b = await login(hub, 'y');
    await startRandomMatch(hub, a, b);
    const seqBefore = a.last('state').seq;
    hub.disconnect(a);
    assert.ok(b.last('opponent_disconnected'));
    const a2 = await login(hub, 'x');
    assert.ok(a2.last('match_found').resumed && a2.last('state').seq === seqBefore, 'vəziyyət bərpa olunur');
    assert.ok(b.last('opponent_reconnected'));
    hub.disconnect(a2);
    await sleep(120);
    const go = b.last('game_over');
    assert.ok(go && go.reason === 'disconnect' && go.winnerUid === 'y');
    console.log('5) yenidən qoşulma və vaxt bitməsi OK');
  }

  // 6) Eyni hesab ikinci cihazdan girəndə köhnə bağlantı atılır
  {
    const hub = new Hub({ store: new MemoryStore() });
    const d1 = await login(hub, 'same');
    const d2 = await login(hub, 'same');
    assert.ok(d1.last('kicked') && d1.closed);
    hub.disconnect(d1); // köhnə bağlantının bağlanması yeni sessiyaya təsir etməməlidir
    assert.ok(hub.users.get('same').conn === d2);
    console.log('6) ikinci cihaz OK');
  }

  // 7) Çat: hazır mesaj, emoji, mətn; sürət limiti; bloklanmış göndərənin mesajı çatmır; şikayət
  {
    const hub = new Hub({ store: new MemoryStore() });
    const store = hub.store;
    const a = await login(hub, 'c1'), b = await login(hub, 'c2');
    await startRandomMatch(hub, a, b);
    await send(hub, a, { type: 'chat', kind: 'preset', id: 'good_luck' });
    assert.strictEqual(b.last('chat').id, 'good_luck');
    await send(hub, a, { type: 'chat', kind: 'emoji', id: '😀' });
    assert.strictEqual(b.last('chat').id, '😀');
    await send(hub, a, { type: 'chat', kind: 'preset', id: 'hack' });
    assert.strictEqual(a.last('error').code, 'bad_message');
    await send(hub, b, { type: 'block', uid: 'c1' });
    const n = b.all('chat').length;
    await send(hub, a, { type: 'chat', kind: 'text', text: 'salam' });
    assert.strictEqual(b.all('chat').length, n, 'bloklanan göndərənin mesajı çatmır');
    await send(hub, a, { type: 'chat', kind: 'text', text: 'a' });
    await send(hub, a, { type: 'chat', kind: 'text', text: 'b' });
    await send(hub, a, { type: 'chat', kind: 'text', text: 'c' });
    assert.strictEqual(a.last('error').code, 'rate_limited');
    await send(hub, b, { type: 'report', uid: 'c1', reason: 'təhqir' });
    assert.ok(b.last('report_ok'));
    assert.strictEqual(store.reports.length, 1);
    assert.ok(store.reports[0].chat.length >= 3, 'şikayətə son mesajlar əlavə olunur');
    console.log('7) çat, bloklama, şikayət OK');
  }

  // 8) Təslim olmaq və profil
  {
    const hub = new Hub({ store: new MemoryStore() });
    const a = await login(hub, 'r1'), b = await login(hub, 'r2');
    await startRandomMatch(hub, a, b);
    await send(hub, a, { type: 'resign' });
    const go = b.last('game_over');
    assert.strictEqual(go.reason, 'resign');
    assert.strictEqual(go.winnerUid, 'r2');
    await send(hub, a, { type: 'set_profile', name: 'x' });
    assert.strictEqual(a.last('error').code, 'bad_name');
    await send(hub, a, { type: 'set_profile', name: 'Kamran_1', country: 'tr' });
    assert.strictEqual(a.last('profile').profile.country, 'TR');
    console.log('8) təslim və profil OK');
  }

  console.log('Bütün server testləri keçdi.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

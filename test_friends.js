'use strict';
const assert = require('assert');
const { Hub } = require('./hub');
const { MemoryStore } = require('./store_memory');

class FakeConn {
  constructor() { this.sent = []; }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() {}
  last(t) { for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].type === t) return this.sent[i]; return null; }
  all(t) { return this.sent.filter((m) => m.type === t); }
}
const login = async (hub, uid, name) => { const c = new FakeConn(); await hub.connect(c, { uid, name: name || uid }); return c; };
const send = (hub, c, m) => hub.onMessage(c, JSON.stringify(m));

(async () => {
  const hub = new Hub({ store: new MemoryStore() });
  const aysel = await login(hub, 'u1', 'Aysel'), murad = await login(hub, 'u2', 'Murad'), mehdi = await login(hub, 'u3', 'Mehdi'), leyla = await login(hub, 'u4', 'Leyla');

  // 1) Axtarış: prefiks, böyük-kiçik hərf fərqi yoxdur, özünü göstərmir, qısa sorğu rədd
  await send(hub, aysel, { type: 'user_search', q: 'ME' });
  assert.deepStrictEqual(aysel.last('user_search_result').results.map((r) => r.name), ['Mehdi']);
  await send(hub, aysel, { type: 'user_search', q: 'a' });
  assert.strictEqual(aysel.last('error').code, 'bad_message');
  await send(hub, aysel, { type: 'user_search', q: 'ays' });
  assert.deepStrictEqual(aysel.last('user_search_result').results, [], 'özünü tapmamalıdır');
  console.log('1) axtarış OK');

  // 2) Təklif → qəbul → hər iki tərəf xəbər alır
  await send(hub, aysel, { type: 'friend_request', toUid: 'u2' });
  assert.strictEqual(aysel.last('friend_request_sent').toUid, 'u2');
  assert.strictEqual(murad.last('friend_request').from.name, 'Aysel');
  await send(hub, aysel, { type: 'friend_request', toUid: 'u2' });
  assert.strictEqual(aysel.last('error').code, 'request_exists');
  await send(hub, aysel, { type: 'user_search', q: 'mur' });
  assert.strictEqual(aysel.last('user_search_result').results[0].relation, 'pending_out');
  await send(hub, murad, { type: 'friends_list' });
  assert.deepStrictEqual(murad.last('friends').incoming.map((r) => r.uid), ['u1']);
  await send(hub, murad, { type: 'friend_accept', uid: 'u1' });
  assert.strictEqual(murad.last('friend_added').friend.uid, 'u1');
  assert.strictEqual(aysel.last('friend_added').friend.uid, 'u2');
  assert.strictEqual(aysel.last('friend_added').friend.status, 'online');
  await send(hub, aysel, { type: 'friends_list' });
  assert.deepStrictEqual(aysel.last('friends').friends.map((f) => f.uid), ['u2']);
  await send(hub, aysel, { type: 'friend_request', toUid: 'u2' });
  assert.strictEqual(aysel.last('error').code, 'already_friends');
  console.log('2) təklif və qəbul OK');

  // 3) Qəbul etmək üçün təklif lazımdır, rədd/ləğv
  await send(hub, mehdi, { type: 'friend_accept', uid: 'u4' });
  assert.strictEqual(mehdi.last('error').code, 'no_request');
  await send(hub, leyla, { type: 'friend_request', toUid: 'u3' });
  await send(hub, mehdi, { type: 'friend_decline', uid: 'u4' });
  await send(hub, mehdi, { type: 'friend_accept', uid: 'u4' });
  assert.strictEqual(mehdi.last('error').code, 'no_request', 'rədd edilən təklif qəbul olunmur');
  await send(hub, leyla, { type: 'friend_request', toUid: 'u3' });
  await send(hub, leyla, { type: 'friend_cancel', uid: 'u3' });
  await send(hub, mehdi, { type: 'friends_list' });
  assert.deepStrictEqual(mehdi.last('friends').incoming, []);
  console.log('3) rədd və ləğv OK');

  // 4) Qarşılıqlı təklif avtomatik dostluq yaradır
  await send(hub, leyla, { type: 'friend_request', toUid: 'u3' });
  await send(hub, mehdi, { type: 'friend_request', toUid: 'u4' });
  assert.ok(mehdi.last('friend_added') && leyla.last('friend_added'));
  console.log('4) qarşılıqlı təklif OK');

  // 5) Status: oyunda / oflayn dəyişikliyi dostlara çatır
  await send(hub, aysel, { type: 'find_match' }); // u1 gözləyir
  const statuses = () => murad.all('friend_status').map((m) => `${m.uid}:${m.status}`);
  await send(hub, mehdi, { type: 'find_match' });
  // u1 ilə u3 oyuna düşdü
  assert.ok(murad.all('friend_status').some((m) => m.uid === 'u1' && m.status === 'ingame'), 'dost oyuna girdi: ' + statuses());
  hub.disconnect(aysel);
  assert.ok(murad.all('friend_status').some((m) => m.uid === 'u1' && m.status === 'offline'));
  const aysel2 = await login(hub, 'u1', 'Aysel');
  assert.ok(murad.all('friend_status').some((m) => m.uid === 'u1' && m.status === 'ingame'), 'qayıdanda oyunda görünür');
  await send(hub, aysel2, { type: 'resign' });
  assert.strictEqual(murad.last('friend_status').status, 'online');
  console.log('5) statuslar OK');

  // 6) Oyun və səs dəvəti yalnız dostlara
  const hub2 = new Hub({ store: new MemoryStore() });
  const a = await login(hub2, 'a', 'Aysel'), b = await login(hub2, 'b', 'Bahar'), c = await login(hub2, 'c', 'Cavid');
  await send(hub2, a, { type: 'invite', toUid: 'b' });
  assert.strictEqual(a.last('error').code, 'not_friends');
  await send(hub2, a, { type: 'voice_create' });
  await send(hub2, a, { type: 'voice_invite', toUid: 'b' });
  assert.strictEqual(a.last('error').code, 'not_friends');
  await send(hub2, a, { type: 'friend_request', toUid: 'b' });
  await send(hub2, b, { type: 'friend_accept', uid: 'a' });
  await send(hub2, a, { type: 'voice_invite', toUid: 'b' });
  const code = a.last('voice_joined').code;
  assert.deepStrictEqual([b.last('voice_invite').code, b.last('voice_invite').from.name], [code, 'Aysel']);
  await send(hub2, b, { type: 'voice_join', code });
  assert.strictEqual(a.last('voice_peer_joined').uid, 'b');
  await send(hub2, a, { type: 'voice_invite', toUid: 'b' });
  assert.strictEqual(a.last('error').code, 'user_busy', 'artıq danışıqdadır');
  await send(hub2, b, { type: 'voice_leave' });
  await send(hub2, a, { type: 'leave_room' });
  await send(hub2, a, { type: 'invite', toUid: 'b' });
  assert.ok(b.last('invite').code && a.last('invite_sent'));
  console.log('6) dostlara oyun və səs dəvəti OK');

  // 7) Bloklama: axtarışda görünmür, təklif edilmir, dostluğu silir
  await send(hub2, b, { type: 'block', uid: 'a' });
  assert.strictEqual(a.last('friend_removed').uid, 'b');
  assert.strictEqual(b.last('friend_removed').uid, 'a');
  await send(hub2, a, { type: 'user_search', q: 'bah' });
  assert.deepStrictEqual(a.last('user_search_result').results, []);
  await send(hub2, a, { type: 'friend_request', toUid: 'b' });
  assert.strictEqual(a.last('error').code, 'user_not_found', 'blok açıqlanmır');
  await send(hub2, c, { type: 'friend_request', toUid: 'ghost' });
  assert.strictEqual(c.last('error').code, 'user_not_found');
  // 8) Dostluğu bitirmək
  await send(hub2, a, { type: 'friend_request', toUid: 'c' });
  await send(hub2, c, { type: 'friend_accept', uid: 'a' });
  await send(hub2, a, { type: 'friend_remove', uid: 'c' });
  assert.strictEqual(c.last('friend_removed').uid, 'a');
  await send(hub2, a, { type: 'invite', toUid: 'c' });
  assert.strictEqual(a.last('error').code, 'not_friends');
  console.log('7-8) bloklama və dostluğu bitirmək OK');

  // 9) Spam: dəqiqədə 10 təkliflə məhdudlaşır
  const hub3 = new Hub({ store: new MemoryStore() });
  const s = await login(hub3, 's', 'Spammer');
  for (let i = 0; i < 12; i++) await login(hub3, 'x' + i, 'Target' + i);
  for (let i = 0; i < 12; i++) await send(hub3, s, { type: 'friend_request', toUid: 'x' + i });
  assert.strictEqual(s.last('error').code, 'rate_limited');
  assert.strictEqual(s.all('friend_request_sent').length, 10);
  console.log('9) spam limiti OK');
  console.log('Bütün dostluq testləri keçdi.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

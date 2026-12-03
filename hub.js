'use strict';
/**
 * NƏRDAX oyun mərkəzi (Hub). Şəbəkədən asılı deyil: conn = { send(string), close() }.
 * Bütün oyun qaydaları və zər atışı SERVERDƏDİR; müştəri yalnız "roll" və "move" istəyir.
 *
 * Müştəri → server:
 *   find_match, cancel_match, create_room, join_room{code}, leave_room,
 *   invite{toUid}, decline_invite{code}, roll, move{from,die}, resign,
 *   chat{kind:'preset'|'emoji'|'text', id|text}, block{uid}, unblock{uid},
 *   report{uid,reason}, presence{uids[]}, set_profile{name,country,avatar}, ping
 * Server → müştəri:
 *   welcome, profile, queued, room_created, match_found, state, opponent_disconnected,
 *   opponent_reconnected, game_over, chat, invite, invite_sent, invite_declined,
 *   presence, error{code}, kicked, pong,
 *   user_search{q}, friends_list, friend_request{toUid}, friend_accept{uid}, friend_decline{uid}, friend_cancel{uid}, friend_remove{uid}, voice_invite{toUid}
 *   (server → müştəri: user_search_result, friends, friend_request, friend_request_sent, friend_added, friend_removed, friend_status, voice_invite)
 *   voice_joined, voice_peer_joined, voice_peer_left, voice_peer_state, voice_signal, voice_left, voice_ended
 * Səsli danışıq (WebRTC) siqnalizasiyası: server/voice.js. Audio birbaşa oyunçular arasında (P2P) axır.
 */
const crypto = require('crypto');
const E = require('../engine');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PRESETS = new Set(['hello', 'good_luck', 'nice_move', 'well_played', 'thanks', 'hurry', 'oops', 'rematch']);
const NAME_RE = /^[\p{L}\p{N}_. -]{3,20}$/u;
const K_FACTOR = 32;

class Hub {
  constructor(opts = {}) {
    this.store = opts.store;
    this.graceMs = opts.graceMs ?? 60000;
    this.rng = opts.rng ?? (() => crypto.randomInt(0, 1 << 30) / (1 << 30));
    this.users = new Map(); // uid -> {uid, conn, name, country, rating, blocks, roomId, chatTimes, inviteTimes}
    this.queue = []; // {uid, since}
    this.rooms = new Map();
    this.codes = new Map();
    this.timer = null;
    this.channels = new Map(); // səsli kanallar
    this.voiceCodes = new Map();
    this.stun = opts.stun || ['stun:stun.l.google.com:19302'];
    this.turn = opts.turn || null; // {urls:[...], secret, ttl}
    this.handlers = {
      voice_create: this.hVoiceCreate, voice_join: this.hVoiceJoin, voice_leave: this.hVoiceLeave,
      voice_signal: this.hVoiceSignal, voice_state: this.hVoiceState, voice_invite: this.hVoiceInvite,
      user_search: this.hUserSearch, friends_list: this.hFriendsList, friend_request: this.hFriendRequest,
      friend_accept: this.hFriendAccept, friend_decline: this.hFriendDecline, friend_cancel: this.hFriendCancel, friend_remove: this.hFriendRemove,
      find_match: this.hFindMatch, cancel_match: this.hCancelMatch,
      create_room: this.hCreateRoom, join_room: this.hJoinRoom, leave_room: this.hLeaveRoom,
      invite: this.hInvite, decline_invite: this.hDeclineInvite,
      roll: this.hRoll, move: this.hMove, resign: this.hResign,
      chat: this.hChat, block: this.hBlock, unblock: this.hUnblock, report: this.hReport,
      presence: this.hPresence, set_profile: this.hSetProfile,
      ping: (u) => this.send(u.conn, { type: 'pong', t: Date.now() }),
    };
  }

  start() {
    this.timer = setInterval(() => this.tick(), 2000);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    for (const r of this.rooms.values()) this.clearTimers(r);
  }

  send(conn, obj) {
    if (!conn) return;
    try { conn.send(JSON.stringify(obj)); } catch { /* bağlantı qopub */ }
  }
  err(u, code) { this.send(u.conn, { type: 'error', code }); }

  // ───────────── Bağlantı ─────────────
  async connect(conn, profile) {
    const uid = profile.uid;
    let rec = await this.store.getUser(uid);
    if (!rec) rec = await this.store.createUser(profile);
    const blocks = await this.store.getBlocks(uid);
    const friends = new Set(await this.store.getFriends(uid));
    let u = this.users.get(uid);
    if (u && u.conn && u.conn !== conn) {
      this.send(u.conn, { type: 'kicked', reason: 'other_device' });
      try { u.conn.close(); } catch { /* */ }
    }
    if (!u) u = { uid, roomId: null, chatTimes: [], inviteTimes: [] };
    Object.assign(u, { conn, name: rec.name, country: rec.country, rating: rec.rating, blocks, friends });
    this.users.set(uid, u);
    conn.uid = uid;
    this.send(conn, { type: 'welcome', profile: this.publicProfile(rec) });
    const room = this.roomOf(u);
    if (room) this.resume(room, u);
    this.broadcastStatus(u);
  }

  disconnect(conn) {
    const u = this.users.get(conn.uid);
    if (!u || u.conn !== conn) return; // köhnə (kick olunmuş) bağlantı
    this.leaveVoice(u);
    u.conn = null;
    this.broadcastStatus(u);
    this.queue = this.queue.filter((q) => q.uid !== u.uid);
    const room = this.roomOf(u);
    if (!room) { this.users.delete(u.uid); return; }
    if (room.status === 'playing') {
      const opp = this.opponentUser(room, u.uid);
      if (opp) this.send(opp.conn, { type: 'opponent_disconnected', graceMs: this.graceMs });
    }
    room.timers[u.uid] = setTimeout(() => this.graceExpired(room, u.uid), this.graceMs);
    room.timers[u.uid].unref?.();
  }

  graceExpired(room, uid) {
    delete room.timers[uid];
    const u = this.users.get(uid);
    if (u && u.conn) return;
    if (room.status === 'playing') {
      const loserColor = this.colorOf(room, uid);
      this.finish(room, E.other(loserColor), 1, 'disconnect');
    } else if (room.status === 'waiting') {
      this.destroyRoom(room);
    }
    if (u && !u.conn && !u.roomId) this.users.delete(uid);
  }

  publicProfile(rec) {
    const { uid, name, country, avatar, rating, score, games, wins, losses } = rec;
    return { uid, name, country, avatar, rating, score, games, wins, losses };
  }

  async onMessage(conn, raw) {
    const u = this.users.get(conn.uid);
    if (!u || u.conn !== conn) return;
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return this.err(u, 'bad_json'); }
    if (!msg || typeof msg.type !== 'string') return this.err(u, 'bad_message');
    const h = this.handlers[msg.type];
    if (!h) return this.err(u, 'unknown_type');
    try { await h.call(this, u, msg); } catch (e) { console.error('handler error', msg.type, e); this.err(u, 'internal'); }
  }

  // ───────────── Köməkçilər ─────────────
  roomOf(u) { return u.roomId ? this.rooms.get(u.roomId) : null; }
  colorOf(room, uid) { return room.colors && room.colors.w === uid ? 'w' : 'b'; }
  opponentUser(room, uid) {
    const oid = room.players.find((p) => p !== uid);
    return oid ? this.users.get(oid) : null;
  }
  clearTimers(room) { for (const t of Object.values(room.timers)) clearTimeout(t); room.timers = {}; }
  newCode() {
    for (;;) {
      let c = '';
      for (let i = 0; i < 6; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
      if (!this.codes.has(c)) return c;
    }
  }
  newRoom(hostUid, type) {
    const room = {
      id: crypto.randomUUID(), code: type === 'private' ? this.newCode() : null, type,
      status: 'waiting', players: [hostUid], colors: null, state: null, seq: 0,
      log: [], chat: [], timers: {}, startedAt: null,
    };
    this.rooms.set(room.id, room);
    if (room.code) this.codes.set(room.code, room.id);
    this.users.get(hostUid).roomId = room.id;
    return room;
  }
  destroyRoom(room) {
    this.clearTimers(room);
    this.rooms.delete(room.id);
    if (room.code) this.codes.delete(room.code);
    for (const uid of room.players) {
      const u = this.users.get(uid);
      if (u && u.roomId === room.id) u.roomId = null;
    }
  }
  eitherBlocks(a, b) { return a.blocks.has(b.uid) || b.blocks.has(a.uid); }

  // ───────────── Rəqib axtarışı ─────────────
  hFindMatch(u) {
    if (u.roomId) return this.err(u, 'already_in_room');
    if (this.queue.some((q) => q.uid === u.uid)) return;
    this.queue.push({ uid: u.uid, since: Date.now() });
    this.send(u.conn, { type: 'queued' });
    this.tick();
  }
  hCancelMatch(u) { this.queue = this.queue.filter((q) => q.uid !== u.uid); }

  tick() {
    const now = Date.now();
    const win = (e) => 100 + ((now - e.since) / 1000) * 20; // gözlədikcə reytinq fərqi genişlənir
    for (;;) {
      let best = null;
      for (let i = 0; i < this.queue.length; i++) {
        for (let j = i + 1; j < this.queue.length; j++) {
          const a = this.queue[i], b = this.queue[j];
          const ua = this.users.get(a.uid), ub = this.users.get(b.uid);
          if (!ua || !ub || this.eitherBlocks(ua, ub)) continue;
          const diff = Math.abs(ua.rating - ub.rating);
          if (diff <= Math.max(win(a), win(b)) && (!best || diff < best.diff)) best = { a, b, diff };
        }
      }
      if (!best) return;
      this.queue = this.queue.filter((q) => q !== best.a && q !== best.b);
      const room = this.newRoom(best.a.uid, 'random');
      room.players.push(best.b.uid);
      this.users.get(best.b.uid).roomId = room.id;
      this.startGame(room);
    }
  }

  // ───────────── Özəl otaq və dəvət ─────────────
  hCreateRoom(u) {
    if (u.roomId) return this.err(u, 'already_in_room');
    const room = this.newRoom(u.uid, 'private');
    this.send(u.conn, { type: 'room_created', roomId: room.id, code: room.code, link: `nerdax://join/${room.code}` });
  }

  hJoinRoom(u, msg) {
    if (u.roomId) return this.err(u, 'already_in_room');
    const code = String(msg.code || '').trim().toUpperCase();
    const room = this.rooms.get(this.codes.get(code));
    if (!room || room.status !== 'waiting') return this.err(u, 'room_not_found');
    const host = this.users.get(room.players[0]);
    if (!host || host.uid === u.uid) return this.err(u, 'room_not_found');
    if (this.eitherBlocks(u, host)) return this.err(u, 'cannot_join');
    clearTimeout(room.timers[host.uid]);
    delete room.timers[host.uid];
    room.players.push(u.uid);
    u.roomId = room.id;
    this.startGame(room);
  }

  hLeaveRoom(u) {
    const room = this.roomOf(u);
    if (room && room.status === 'waiting') this.destroyRoom(room);
  }

  hInvite(u, msg) {
    const now = Date.now();
    u.inviteTimes = u.inviteTimes.filter((t) => now - t < 60000);
    if (u.inviteTimes.length >= 5) return this.err(u, 'rate_limited');
    const target = this.users.get(String(msg.toUid || ''));
    if (!target || !target.conn || target.uid === u.uid) return this.err(u, 'user_offline');
    if (!u.friends.has(target.uid)) return this.err(u, 'not_friends');
    if (target.roomId) return this.err(u, 'user_busy');
    if (this.eitherBlocks(u, target)) return this.err(u, 'user_offline'); // bloklananda səbəb açıqlanmır
    let room = this.roomOf(u);
    if (room && room.status !== 'waiting') return this.err(u, 'already_in_room');
    if (!room) room = this.newRoom(u.uid, 'private');
    u.inviteTimes.push(now);
    this.send(target.conn, {
      type: 'invite', code: room.code, roomId: room.id,
      from: { uid: u.uid, name: u.name, country: u.country },
    });
    this.send(u.conn, { type: 'invite_sent', toUid: target.uid, code: room.code });
  }

  hDeclineInvite(u, msg) {
    const room = this.rooms.get(this.codes.get(String(msg.code || '').toUpperCase()));
    if (!room || room.status !== 'waiting') return;
    const host = this.users.get(room.players[0]);
    if (host) this.send(host.conn, { type: 'invite_declined', byUid: u.uid });
  }

  // ───────────── Oyun ─────────────
  startGame(room) {
    const [a, b] = this.rng() < 0.5 ? room.players : [room.players[1], room.players[0]];
    room.colors = { w: a, b };
    room.state = E.newGame();
    room.status = 'playing';
    room.startedAt = Date.now();
    for (const uid of room.players) {
      const me = this.users.get(uid);
      const opp = this.opponentUser(room, uid);
      this.send(me.conn, {
        type: 'match_found', roomId: room.id, you: this.colorOf(room, uid),
        opponent: { uid: opp.uid, name: opp.name, country: opp.country, rating: opp.rating },
      });
    }
    this.sendState(room);
    for (const uid of room.players) this.broadcastStatus(this.users.get(uid));
  }

  sendState(room) {
    const legal = room.state.phase === 'move' ? E.legalMoves(room.state) : [];
    for (const uid of room.players) {
      const u = this.users.get(uid);
      if (u && u.conn) {
        this.send(u.conn, { type: 'state', roomId: room.id, you: this.colorOf(room, uid), seq: room.seq, state: room.state, legal });
      }
    }
  }

  resume(room, u) {
    clearTimeout(room.timers[u.uid]);
    delete room.timers[u.uid];
    if (room.status === 'waiting') {
      this.send(u.conn, { type: 'room_created', roomId: room.id, code: room.code, link: `nerdax://join/${room.code}` });
      return;
    }
    const opp = this.opponentUser(room, u.uid);
    this.send(u.conn, {
      type: 'match_found', roomId: room.id, you: this.colorOf(room, u.uid), resumed: true,
      opponent: opp && { uid: opp.uid, name: opp.name, country: opp.country, rating: opp.rating },
    });
    const legal = room.state.phase === 'move' ? E.legalMoves(room.state) : [];
    this.send(u.conn, { type: 'state', roomId: room.id, you: this.colorOf(room, u.uid), seq: room.seq, state: room.state, legal });
    if (opp) this.send(opp.conn, { type: 'opponent_reconnected' });
  }

  // Ortaq yoxlama: oyunçu oyundadır və növbə onundur?
  turnGuard(u) {
    const room = this.roomOf(u);
    if (!room || room.status !== 'playing') { this.err(u, 'not_in_game'); return null; }
    if (room.state.turn !== this.colorOf(room, u.uid)) { this.err(u, 'not_your_turn'); return null; }
    return room;
  }

  hRoll(u) {
    const room = this.turnGuard(u);
    if (!room) return;
    if (room.state.phase !== 'roll') return this.err(u, 'bad_phase');
    const color = room.state.turn;
    room.state = E.roll(room.state, this.rng);
    room.seq++;
    room.log.push({ t: 'roll', by: color, dice: room.state.passed ? room.state.passedDice : room.state.dice, passed: room.state.passed });
    this.sendState(room);
  }

  async hMove(u, msg) {
    const room = this.turnGuard(u);
    if (!room) return;
    const { from, die } = msg;
    if (!Number.isInteger(from) || !Number.isInteger(die) || from < 0 || from > 23 || die < 1 || die > 6) {
      return this.err(u, 'illegal_move');
    }
    if (room.state.phase !== 'move') return this.err(u, 'bad_phase');
    const color = room.state.turn;
    let next;
    try { next = E.play(room.state, { from, die }); } catch {
      this.err(u, 'illegal_move');
      return this.sendState(room); // müştərini serverlə sinxronlaşdır
    }
    room.state = next;
    room.seq++;
    room.log.push({ t: 'move', by: color, from, die });
    this.sendState(room);
    if (next.phase === 'over') await this.finish(room, next.winner, next.points, 'normal');
  }

  async hResign(u) {
    const room = this.roomOf(u);
    if (!room || room.status !== 'playing') return this.err(u, 'not_in_game');
    await this.finish(room, E.other(this.colorOf(room, u.uid)), 1, 'resign');
  }

  async finish(room, winnerColor, points, reason) {
    if (room.status === 'over') return;
    room.status = 'over';
    this.clearTimers(room);
    const winUid = room.colors[winnerColor];
    const loseUid = room.colors[E.other(winnerColor)];
    const [w, l] = await Promise.all([this.store.getUser(winUid), this.store.getUser(loseUid)]);
    const expected = 1 / (1 + 10 ** ((l.rating - w.rating) / 400));
    const mult = points === 2 ? 1.5 : 1; // mars daha çox reytinq verir
    const delta = Math.max(1, Math.round(K_FACTOR * mult * (1 - expected)));
    const wNew = w.rating + delta;
    const lNew = Math.max(100, l.rating - delta);
    await this.store.updateUser(winUid, { rating: wNew, games: w.games + 1, wins: w.wins + 1, score: w.score + points });
    await this.store.updateUser(loseUid, { rating: lNew, games: l.games + 1, losses: l.losses + 1 });
    await this.store.saveResult({
      roomId: room.id, type: room.type, reason, points, winnerUid: winUid, loserUid: loseUid,
      ratings: { [winUid]: [w.rating, wNew], [loseUid]: [l.rating, lNew] },
      startedAt: room.startedAt, finishedAt: Date.now(), log: room.log, // tam təkrar üçün
    });
    for (const uid of room.players) {
      const u = this.users.get(uid);
      if (!u) continue;
      u.rating = uid === winUid ? wNew : lNew;
      u.roomId = null;
      this.send(u.conn, {
        type: 'game_over', roomId: room.id, winner: winnerColor, winnerUid: winUid, points, reason,
        ratings: { [winUid]: [w.rating, wNew], [loseUid]: [l.rating, lNew] },
      });
    }
    this.endGameVoice(room.id);
    this.rooms.delete(room.id);
    if (room.code) this.codes.delete(room.code);
    for (const uid of room.players) this.broadcastStatus(this.users.get(uid));
  }

  // ───────────── Çat, bloklama, şikayət ─────────────
  hChat(u, msg) {
    const room = this.roomOf(u);
    if (!room || room.status !== 'playing') return this.err(u, 'not_in_game');
    const now = Date.now();
    u.chatTimes = u.chatTimes.filter((t) => now - t < 10000);
    if (u.chatTimes.length >= 5) return this.err(u, 'rate_limited');
    let payload;
    if (msg.kind === 'preset') {
      if (!PRESETS.has(msg.id)) return this.err(u, 'bad_message');
      payload = { kind: 'preset', id: msg.id };
    } else if (msg.kind === 'emoji') {
      const e = String(msg.id || '');
      if (!e || e.length > 8 || !/^\p{Extended_Pictographic}/u.test(e)) return this.err(u, 'bad_message');
      payload = { kind: 'emoji', id: e };
    } else if (msg.kind === 'text') {
      const t = String(msg.text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
      if (!t) return;
      payload = { kind: 'text', text: t };
    } else return this.err(u, 'bad_message');
    u.chatTimes.push(now);
    room.chat.push({ from: u.uid, ts: now, ...payload });
    if (room.chat.length > 30) room.chat.shift();
    const opp = this.opponentUser(room, u.uid);
    if (opp && opp.conn && !opp.blocks.has(u.uid)) {
      this.send(opp.conn, { type: 'chat', from: u.uid, ts: now, ...payload });
    }
  }

  async hBlock(u, msg) {
    const t = String(msg.uid || '');
    if (!t || t === u.uid) return this.err(u, 'bad_message');
    await this.store.addBlock(u.uid, t);
    u.blocks.add(t);
    await this.removeFriendship(u.uid, t);
    this.send(u.conn, { type: 'blocked', uid: t });
  }
  async hUnblock(u, msg) {
    const t = String(msg.uid || '');
    await this.store.removeBlock(u.uid, t);
    u.blocks.delete(t);
    this.send(u.conn, { type: 'unblocked', uid: t });
  }
  async hReport(u, msg) {
    const target = String(msg.uid || '');
    if (!target || target === u.uid) return this.err(u, 'bad_message');
    const room = this.roomOf(u);
    await this.store.saveReport({
      by: u.uid, target, reason: String(msg.reason || '').slice(0, 200), ts: Date.now(),
      roomId: room ? room.id : null, chat: room ? room.chat.slice(-20) : [], // moderator üçün son mesajlar
    });
    this.send(u.conn, { type: 'report_ok' });
  }

  hPresence(u, msg) {
    const uids = Array.isArray(msg.uids) ? msg.uids.slice(0, 100) : [];
    const out = {};
    for (const id of uids) {
      const t = this.users.get(String(id));
      out[id] = this.statusOf(t);
    }
    this.send(u.conn, { type: 'presence', status: out });
  }

  async hSetProfile(u, msg) {
    const patch = {};
    if (msg.name !== undefined) {
      const n = String(msg.name).trim();
      if (!NAME_RE.test(n)) return this.err(u, 'bad_name');
      patch.name = n;
      patch.nameLower = n.toLowerCase();
    }
    if (msg.country !== undefined) {
      const c = String(msg.country).toUpperCase();
      if (!/^[A-Z]{2}$/.test(c)) return this.err(u, 'bad_country');
      patch.country = c;
    }
    if (msg.avatar !== undefined) patch.avatar = String(msg.avatar).slice(0, 200);
    await this.store.updateUser(u.uid, patch);
    Object.assign(u, patch);
    this.send(u.conn, { type: 'profile', profile: this.publicProfile(await this.store.getUser(u.uid)) });
  }
}

require('./voice')(Hub);
require('./friends')(Hub);

module.exports = { Hub, PRESETS };

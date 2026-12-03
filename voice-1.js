'use strict';
/**
 * NƏRDAX səsli danışıq: yalnız SİQNALİZASİYA serverdədir, audio oyunçular arasında birbaşa (WebRTC P2P) axır.
 *  - Oyun kanalı: oyundakı iki oyunçu (voice_join, kodsuz). Oyun bitəndə bağlanır.
 *  - Özəl kanal: dostlarla (voice_create → kod, voice_join{code}), 4 nəfərə qədər (mesh).
 *  - Qoşulan yeni üzv mövcud üzvlərə offer göndərir (voice_signal ilə server yönləndirir).
 *  - Bloklanmış oyunçularla eyni kanala qoşulmaq olmaz.
 *  - TURN: coturn "use-auth-secret" rejimi üçün müvəqqəti etibarnamələr (HMAC-SHA1) verilir.
 */
const crypto = require('crypto');

const MAX_SIGNAL_CHARS = 8000;
const SIGNAL_LIMIT = 120; // 10 saniyədə

module.exports = function installVoice(Hub) {
  Object.assign(Hub.prototype, {
    iceServers(uid) {
      const list = [{ urls: this.stun }];
      if (this.turn && this.turn.urls && this.turn.secret) {
        const exp = Math.floor(Date.now() / 1000) + (this.turn.ttl || 3600);
        const username = `${exp}:${uid}`;
        const credential = crypto.createHmac('sha1', this.turn.secret).update(username).digest('base64');
        list.push({ urls: this.turn.urls, username, credential });
      }
      return list;
    },

    channelOf(u) { return u.voiceId ? this.channels.get(u.voiceId) : null; },

    newChannel(kind, max, id) {
      const ch = { id: id || crypto.randomUUID(), kind, max, code: null, members: new Map() };
      if (kind === 'private') {
        for (;;) {
          const c = this.newCode();
          if (!this.voiceCodes.has(c)) { ch.code = c; break; }
        }
        this.voiceCodes.set(ch.code, ch.id);
      }
      this.channels.set(ch.id, ch);
      return ch;
    },

    dropChannel(ch) {
      this.channels.delete(ch.id);
      if (ch.code) this.voiceCodes.delete(ch.code);
    },

    hVoiceCreate(u) {
      if (u.voiceId) return this.err(u, 'already_in_voice');
      this.joinChannel(this.newChannel('private', 4), u);
    },

    hVoiceJoin(u, msg) {
      if (u.voiceId) return this.err(u, 'already_in_voice');
      let ch;
      if (msg.code) {
        ch = this.channels.get(this.voiceCodes.get(String(msg.code).trim().toUpperCase()));
        if (!ch) return this.err(u, 'voice_not_found');
      } else {
        const room = this.roomOf(u);
        if (!room || room.status !== 'playing') return this.err(u, 'not_in_game');
        const id = 'g:' + room.id;
        ch = this.channels.get(id) || this.newChannel('game', 2, id);
      }
      this.joinChannel(ch, u);
    },

    joinChannel(ch, u) {
      const fail = (code) => { if (ch.members.size === 0) this.dropChannel(ch); this.err(u, code); };
      if (ch.members.size >= ch.max) return fail('voice_full');
      for (const uid of ch.members.keys()) {
        const mu = this.users.get(uid);
        if (mu && this.eitherBlocks(u, mu)) return fail('cannot_join');
      }
      const peers = [...ch.members.entries()].map(([uid, m]) => ({ uid, name: (this.users.get(uid) || {}).name, muted: m.muted }));
      ch.members.set(u.uid, { muted: false });
      u.voiceId = ch.id;
      this.send(u.conn, { type: 'voice_joined', channel: ch.id, kind: ch.kind, code: ch.code, peers, ice: this.iceServers(u.uid) });
      for (const p of peers) {
        const pu = this.users.get(p.uid);
        if (pu) this.send(pu.conn, { type: 'voice_peer_joined', uid: u.uid, name: u.name });
      }
    },

    leaveVoice(u) {
      const ch = this.channelOf(u);
      u.voiceId = null;
      if (!ch) return;
      ch.members.delete(u.uid);
      for (const uid of ch.members.keys()) {
        const pu = this.users.get(uid);
        if (pu) this.send(pu.conn, { type: 'voice_peer_left', uid: u.uid });
      }
      if (ch.members.size === 0) this.dropChannel(ch);
    },

    hVoiceLeave(u) {
      this.leaveVoice(u);
      this.send(u.conn, { type: 'voice_left' });
    },

    endGameVoice(roomId) {
      const ch = this.channels.get('g:' + roomId);
      if (!ch) return;
      for (const uid of ch.members.keys()) {
        const pu = this.users.get(uid);
        if (pu) { pu.voiceId = null; this.send(pu.conn, { type: 'voice_ended' }); }
      }
      this.dropChannel(ch);
    },

    hVoiceSignal(u, msg) {
      const ch = this.channelOf(u);
      if (!ch) return this.err(u, 'not_in_voice');
      const to = String(msg.to || '');
      if (to === u.uid || !ch.members.has(to)) return this.err(u, 'bad_message');
      const d = msg.data;
      const okShape = d && typeof d === 'object' && (
        ((d.type === 'offer' || d.type === 'answer') && typeof d.sdp === 'string') || 'candidate' in d);
      if (!okShape || JSON.stringify(d).length > MAX_SIGNAL_CHARS) return this.err(u, 'bad_message');
      const now = Date.now();
      u.sigTimes = (u.sigTimes || []).filter((t) => now - t < 10000);
      if (u.sigTimes.length >= SIGNAL_LIMIT) return this.err(u, 'rate_limited');
      u.sigTimes.push(now);
      const tu = this.users.get(to);
      if (tu && tu.conn) this.send(tu.conn, { type: 'voice_signal', from: u.uid, data: d });
    },

    // Dostu özəl səsli otağa çağırmaq (yalnız dostlar, yalnız özəl kanal)
    hVoiceInvite(u, msg) {
      const ch = this.channelOf(u);
      if (!ch || ch.kind !== 'private') return this.err(u, 'not_in_voice');
      const target = this.users.get(String(msg.toUid || ''));
      if (!target || !target.conn || this.eitherBlocks(u, target)) return this.err(u, 'user_offline');
      if (!u.friends.has(target.uid)) return this.err(u, 'not_friends');
      if (target.voiceId) return this.err(u, 'user_busy');
      const now = Date.now();
      u.inviteTimes = u.inviteTimes.filter((t) => now - t < 60000);
      if (u.inviteTimes.length >= 5) return this.err(u, 'rate_limited');
      u.inviteTimes.push(now);
      this.send(target.conn, { type: 'voice_invite', code: ch.code, from: { uid: u.uid, name: u.name, country: u.country } });
      this.send(u.conn, { type: 'voice_invite_sent', toUid: target.uid });
    },

    hVoiceState(u, msg) {
      const ch = this.channelOf(u);
      if (!ch) return this.err(u, 'not_in_voice');
      const m = ch.members.get(u.uid);
      m.muted = !!msg.muted;
      for (const uid of ch.members.keys()) {
        if (uid === u.uid) continue;
        const pu = this.users.get(uid);
        if (pu) this.send(pu.conn, { type: 'voice_peer_state', uid: u.uid, muted: m.muted });
      }
    },
  });
};

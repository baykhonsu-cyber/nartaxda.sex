'use strict';
/**
 * NƏRDAX dostluq sistemi.
 *  - İstifadəçi adı ilə axtarış (prefiks), dostluq təklifi göndərmək, qəbul/rədd/ləğv, dostluğu bitirmək.
 *  - Dostların statusu (onlayn / oyunda / oflayn) real vaxtda yenilənir.
 *  - Oyuna və səsli danışığa yalnız DOSTLARI dəvət etmək olar (spamın qarşısı).
 *  - Bloklama dostluğu da silir; bloklanmış və ya bloklayan istifadəçi axtarışda görünmür.
 */
const MAX_PENDING = 50;

module.exports = function installFriends(Hub) {
  Object.assign(Hub.prototype, {
    statusOf(t) {
      if (!t || !t.conn) return 'offline';
      const room = t.roomId ? this.rooms.get(t.roomId) : null;
      return room && room.status === 'playing' ? 'ingame' : 'online';
    },

    pub(rec) {
      return { uid: rec.uid, name: rec.name, country: rec.country, rating: rec.rating, avatar: rec.avatar || null };
    },

    broadcastStatus(u) {
      if (!u || !u.friends) return;
      const status = this.statusOf(u);
      for (const fid of u.friends) {
        const f = this.users.get(fid);
        if (f && f.conn) this.send(f.conn, { type: 'friend_status', uid: u.uid, status });
      }
    },

    async blockedBetween(u, otherUid) {
      if (u.blocks.has(otherUid)) return true;
      const o = this.users.get(otherUid);
      const ob = o ? o.blocks : await this.store.getBlocks(otherUid);
      return ob.has(u.uid);
    },

    rateOk(u, key, max, windowMs) {
      const now = Date.now();
      u[key] = (u[key] || []).filter((t) => now - t < windowMs);
      if (u[key].length >= max) return false;
      u[key].push(now);
      return true;
    },

    // ───── axtarış ─────
    async hUserSearch(u, msg) {
      const q = String(msg.q || '').trim().toLowerCase();
      if (q.length < 2 || q.length > 20) return this.err(u, 'bad_message');
      if (!this.rateOk(u, 'searchTimes', 10, 10000)) return this.err(u, 'rate_limited');
      const found = (await this.store.searchUsers(q, 12)).filter((r) => r.uid !== u.uid);
      const reqs = await this.store.getRequests(u.uid);
      const results = [];
      for (const r of found) {
        if (await this.blockedBetween(u, r.uid)) continue;
        const relation = u.friends.has(r.uid) ? 'friend'
          : reqs.outgoing.includes(r.uid) ? 'pending_out'
            : reqs.incoming.includes(r.uid) ? 'pending_in' : 'none';
        results.push({ ...this.pub(r), relation });
      }
      this.send(u.conn, { type: 'user_search_result', q, results: results.slice(0, 10) });
    },

    // ───── siyahı ─────
    async hFriendsList(u) {
      const reqs = await this.store.getRequests(u.uid);
      const load = async (ids) => (await this.store.getUsers(ids)).map((r) => this.pub(r));
      const friends = (await load([...u.friends])).map((f) => ({ ...f, status: this.statusOf(this.users.get(f.uid)) }));
      this.send(u.conn, { type: 'friends', friends, incoming: await load(reqs.incoming), outgoing: await load(reqs.outgoing) });
    },

    // ───── təklif ─────
    async hFriendRequest(u, msg) {
      const to = String(msg.toUid || '');
      if (!to || to === u.uid) return this.err(u, 'bad_message');
      if (!this.rateOk(u, 'reqTimes', 10, 60000)) return this.err(u, 'rate_limited');
      const target = await this.store.getUser(to);
      if (!target || (await this.blockedBetween(u, to))) return this.err(u, 'user_not_found'); // bloku açıqlamırıq
      if (u.friends.has(to)) return this.err(u, 'already_friends');
      const reqs = await this.store.getRequests(u.uid);
      if (reqs.incoming.includes(to)) return this.makeFriends(u, to); // qarşılıqlı təklif = avtomatik qəbul
      if (reqs.outgoing.includes(to)) return this.err(u, 'request_exists');
      if (reqs.outgoing.length >= MAX_PENDING) return this.err(u, 'too_many_requests');
      await this.store.addRequest(u.uid, to);
      this.send(u.conn, { type: 'friend_request_sent', toUid: to });
      const tu = this.users.get(to);
      if (tu && tu.conn) this.send(tu.conn, { type: 'friend_request', from: this.pub({ uid: u.uid, name: u.name, country: u.country, rating: u.rating }) });
    },

    async hFriendAccept(u, msg) {
      const from = String(msg.uid || '');
      const reqs = await this.store.getRequests(u.uid);
      if (!reqs.incoming.includes(from)) return this.err(u, 'no_request');
      await this.makeFriends(u, from);
    },

    async makeFriends(u, otherUid) {
      await this.store.removeRequest(otherUid, u.uid);
      await this.store.removeRequest(u.uid, otherUid);
      await this.store.addFriend(u.uid, otherUid);
      u.friends.add(otherUid);
      const o = this.users.get(otherUid);
      if (o) o.friends.add(u.uid);
      const orec = await this.store.getUser(otherUid);
      this.send(u.conn, { type: 'friend_added', friend: { ...this.pub(orec), status: this.statusOf(o) } });
      if (o && o.conn) this.send(o.conn, { type: 'friend_added', friend: { ...this.pub({ uid: u.uid, name: u.name, country: u.country, rating: u.rating }), status: this.statusOf(u) } });
    },

    async hFriendDecline(u, msg) {
      const from = String(msg.uid || '');
      await this.store.removeRequest(from, u.uid);
      this.send(u.conn, { type: 'friend_request_removed', uid: from });
    },
    async hFriendCancel(u, msg) {
      const to = String(msg.uid || '');
      await this.store.removeRequest(u.uid, to);
      this.send(u.conn, { type: 'friend_request_removed', uid: to });
    },

    async hFriendRemove(u, msg) {
      const other = String(msg.uid || '');
      if (!u.friends.has(other)) return this.err(u, 'bad_message');
      await this.removeFriendship(u.uid, other);
    },

    async removeFriendship(a, b) {
      await this.store.removeFriend(a, b);
      await this.store.removeRequest(a, b);
      await this.store.removeRequest(b, a);
      for (const [x, y] of [[a, b], [b, a]]) {
        const ux = this.users.get(x);
        if (ux) {
          const had = ux.friends.delete(y);
          if (had && ux.conn) this.send(ux.conn, { type: 'friend_removed', uid: y });
        }
      }
    },
  });
};

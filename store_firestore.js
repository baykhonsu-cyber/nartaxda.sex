'use strict';
/** Firestore adapteri (firebase-admin). MemoryStore ilə eyni interfeys. Qeyd: real Firebase layihəsi ilə hələ sınanmayıb. */
class FirestoreStore {
  constructor(db) {
    this.db = db;
  }
  user(uid) { return this.db.collection('users').doc(uid); }

  async getUser(uid) {
    const d = await this.user(uid).get();
    return d.exists ? d.data() : null;
  }
  async createUser(p) {
    const rec = {
      uid: p.uid, name: p.name || 'Oyunçu', nameLower: (p.name || 'Oyunçu').toLowerCase(), country: p.country || 'AZ', avatar: p.avatar || null,
      rating: 1000, score: 0, games: 0, wins: 0, losses: 0, createdAt: Date.now(),
    };
    await this.user(p.uid).set(rec);
    return rec;
  }
  async updateUser(uid, patch) { await this.user(uid).update(patch); }

  async getUsers(uids) {
    if (!uids.length) return [];
    const snaps = await this.db.getAll(...uids.map((id) => this.user(id)));
    return snaps.filter((d) => d.exists).map((d) => d.data());
  }
  // Prefiks axtarışı: nameLower sahəsi üzərində (Firestore avtomatik tək-sahə indeksi kifayətdir)
  async searchUsers(prefixLower, limit = 10) {
    const snap = await this.db.collection('users').where('nameLower', '>=', prefixLower)
      .where('nameLower', '<=', prefixLower + '\uf8ff').limit(limit).get();
    return snap.docs.map((d) => d.data());
  }
  async getFriends(uid) {
    const snap = await this.user(uid).collection('friends').get();
    return snap.docs.map((d) => d.id);
  }
  async addFriend(a, b) {
    const ts = Date.now();
    await Promise.all([this.user(a).collection('friends').doc(b).set({ ts }), this.user(b).collection('friends').doc(a).set({ ts })]);
  }
  async removeFriend(a, b) {
    await Promise.all([this.user(a).collection('friends').doc(b).delete(), this.user(b).collection('friends').doc(a).delete()]);
  }
  async getRequests(uid) {
    const col = this.db.collection('friend_requests');
    const [inc, out] = await Promise.all([col.where('to', '==', uid).get(), col.where('from', '==', uid).get()]);
    return { incoming: inc.docs.map((d) => d.data().from), outgoing: out.docs.map((d) => d.data().to) };
  }
  async addRequest(from, to) { await this.db.collection('friend_requests').doc(`${from}_${to}`).set({ from, to, ts: Date.now() }); }
  async removeRequest(from, to) { await this.db.collection('friend_requests').doc(`${from}_${to}`).delete(); }

  async getBlocks(uid) {
    const snap = await this.user(uid).collection('blocks').get();
    return new Set(snap.docs.map((d) => d.id));
  }
  async addBlock(uid, target) { await this.user(uid).collection('blocks').doc(target).set({ ts: Date.now() }); }
  async removeBlock(uid, target) { await this.user(uid).collection('blocks').doc(target).delete(); }

  async saveResult(r) { await this.db.collection('games').doc(r.roomId).set(r); }
  async saveReport(r) { await this.db.collection('reports').add(r); }
}
module.exports = { FirestoreStore };

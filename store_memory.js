'use strict';
/** Test və lokal inkişaf üçün yaddaşda saxlayan anbar. Eyni interfeysi Firestore adapteri də təqdim edir. */
class MemoryStore {
  constructor() {
    this.users = new Map();
    this.blocks = new Map();
    this.results = [];
    this.reports = [];
    this.friends = new Map(); // uid -> Set(uid)
    this.requests = []; // {from, to, ts}
  }
  async getUser(uid) {
    const u = this.users.get(uid);
    return u ? { ...u } : null;
  }
  async createUser(p) {
    const rec = {
      uid: p.uid,
      name: p.name || 'Oyunçu',
      nameLower: (p.name || 'Oyunçu').toLowerCase(),
      country: p.country || 'AZ',
      avatar: p.avatar || null,
      rating: 1000,
      score: 0,
      games: 0,
      wins: 0,
      losses: 0,
      createdAt: Date.now(),
    };
    this.users.set(p.uid, rec);
    return { ...rec };
  }
  async updateUser(uid, patch) {
    Object.assign(this.users.get(uid), patch);
  }
  async getUsers(uids) {
    return uids.map((id) => this.users.get(id)).filter(Boolean).map((u) => ({ ...u }));
  }
  async searchUsers(prefixLower, limit = 10) {
    const out = [];
    for (const u of this.users.values()) if (u.nameLower.startsWith(prefixLower)) out.push({ ...u });
    return out.sort((a, b) => b.rating - a.rating).slice(0, limit);
  }
  async getFriends(uid) { return [...(this.friends.get(uid) || [])]; }
  async addFriend(a, b) {
    for (const [x, y] of [[a, b], [b, a]]) { if (!this.friends.has(x)) this.friends.set(x, new Set()); this.friends.get(x).add(y); }
  }
  async removeFriend(a, b) { this.friends.get(a)?.delete(b); this.friends.get(b)?.delete(a); }
  async getRequests(uid) {
    return {
      incoming: this.requests.filter((r) => r.to === uid).map((r) => r.from),
      outgoing: this.requests.filter((r) => r.from === uid).map((r) => r.to),
    };
  }
  async addRequest(from, to) { this.requests.push({ from, to, ts: Date.now() }); }
  async removeRequest(from, to) { this.requests = this.requests.filter((r) => !(r.from === from && r.to === to)); }

  async getBlocks(uid) {
    return new Set(this.blocks.get(uid) || []);
  }
  async addBlock(uid, target) {
    if (!this.blocks.has(uid)) this.blocks.set(uid, new Set());
    this.blocks.get(uid).add(target);
  }
  async removeBlock(uid, target) {
    this.blocks.get(uid)?.delete(target);
  }
  async saveResult(r) {
    this.results.push(r);
  }
  async saveReport(r) {
    this.reports.push(r);
  }
}
module.exports = { MemoryStore };

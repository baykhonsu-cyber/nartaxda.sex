/* NƏRDAX şəbəkə müştərisi: avtorizasiya, ürək döyüntüsü, avtomatik yenidən qoşulma. */
(function () {
  'use strict';
  class NetClient {
    constructor({ url, getToken }) {
      this.url = url;
      this.getToken = getToken;
      this.ws = null;
      this.ready = false; // 'welcome' alınıb
      this.closedByUser = false;
      this.listeners = {};
      this.attempt = 0;
      this.hb = null;
      this.retryTimer = null;
    }

    on(type, fn) {
      (this.listeners[type] = this.listeners[type] || new Set()).add(fn);
      return () => this.listeners[type].delete(fn);
    }
    emit(type, data) {
      for (const fn of this.listeners[type] || []) { try { fn(data); } catch (e) { console.error(e); } }
    }

    /** İlk 'welcome' alınanda həll olunur. Qoşula bilməsə rədd edir. */
    connect() {
      this.closedByUser = false;
      return new Promise((resolve, reject) => {
        const off = this.on('welcome', () => { off(); offFail(); resolve(); });
        const offFail = this.on('auth_failed', () => { off(); offFail(); reject(new Error('auth_failed')); });
        this._open();
      });
    }

    async _open() {
      clearTimeout(this.retryTimer);
      let token;
      try { token = await this.getToken(); } catch { this.emit('auth_failed'); return; }
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'welcome') {
          this.ready = true;
          this.attempt = 0;
          this._startHeartbeat();
          this.emit('status', { connected: true });
        }
        if (msg.type === 'kicked') this.closedByUser = true; // başqa cihaz: yenidən qoşulma
        this.emit(msg.type, msg);
      };
      ws.onclose = (ev) => {
        this._stopHeartbeat();
        const wasReady = this.ready;
        this.ready = false;
        if (this.ws === ws) this.ws = null;
        if (ev.code === 4003) { this.closedByUser = true; this.emit('auth_failed'); }
        if (wasReady) this.emit('status', { connected: false });
        if (!this.closedByUser) {
          const delay = Math.min(10000, 1000 * 2 ** this.attempt++);
          this.retryTimer = setTimeout(() => this._open(), delay);
        }
      };
      ws.onerror = () => {};
    }

    send(msg) {
      if (!this.ws || this.ws.readyState !== 1 || !this.ready) return false;
      this.ws.send(JSON.stringify(msg));
      return true;
    }

    _startHeartbeat() {
      this._stopHeartbeat();
      this.hb = setInterval(() => this.send({ type: 'ping' }), 20000);
    }
    _stopHeartbeat() { clearInterval(this.hb); this.hb = null; }

    close() {
      this.closedByUser = true;
      clearTimeout(this.retryTimer);
      this._stopHeartbeat();
      if (this.ws) this.ws.close();
    }
  }
  window.NetClient = NetClient;
})();

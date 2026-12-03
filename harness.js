'use strict';
// Test körpüsü: brauzerdəki WebSocket-i prosesdəki real Hub-a bağlayır (index.js-in DEV_AUTH davranışı).
async function attachMock(page, hub, uid, name, url, extraLS = {}) {
  const conns = new Map();
  await page.exposeFunction('__hubOpen', (id) => {
    conns.set(id, { uid: null, authed: false, send: (s) => page.evaluate(([i, d]) => window.__wsRecv(i, d), [id, s]).catch(() => {}), close: () => {} });
  });
  await page.exposeFunction('__hubMsg', async (id, raw) => {
    const conn = conns.get(id);
    if (!conn) return;
    if (!conn.authed) {
      const [, u, n] = String(JSON.parse(raw).token).split(':');
      conn.authed = true;
      await hub.connect(conn, { uid: u, name: n });
      return;
    }
    await hub.onMessage(conn, raw);
  });
  await page.exposeFunction('__hubClose', (id) => { const c = conns.get(id); if (c) hub.disconnect(c); });
  await page.addInitScript(([u, n, ls]) => {
    localStorage.setItem('nerdax.dev', JSON.stringify({ uid: u, name: n }));
    for (const [k, v] of Object.entries(ls)) localStorage.setItem('nerdax.' + k, JSON.stringify(v));
    const socks = {}; let next = 1;
    window.__wsRecv = (id, data) => socks[id] && socks[id].onmessage && socks[id].onmessage({ data });
    window.WebSocket = class {
      constructor() { this.id = next++; socks[this.id] = this; this.readyState = 0; window.__hubOpen(this.id).then(() => { this.readyState = 1; this.onopen && this.onopen(); }); }
      send(d) { window.__hubMsg(this.id, d); }
      close() { if (this.readyState === 3) return; this.readyState = 3; window.__hubClose(this.id); this.onclose && this.onclose({ code: 1000 }); }
    };
  }, [uid, name, extraLS]);
  await page.goto(url);
}
module.exports = { attachMock };

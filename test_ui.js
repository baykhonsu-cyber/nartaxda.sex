'use strict';
// Real brauzerdə (Chromium) UI testi: oflayn AI oyunu və onlayn oyun (real Hub ilə, saxta WebSocket körpüsü).
const path = require('path');
const assert = require('assert');
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const { Hub } = require('../server/hub');
const { MemoryStore } = require('../server/store_memory');

const URL = 'file://' + path.join(__dirname, 'www', 'index.html') + '?nosplash';
const SHOTS = process.env.SHOTS || '/tmp/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage(browser, errors, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, colorScheme: opts.dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return page;
}

async function clickPoint(page, v) { await page.locator(`polygon.hit[data-v="${v}"]`).click({ force: true }); }
async function canAct(page) { await page.waitForFunction(() => { const b = window.__nerdax.Game.board; return b && b.canAct(); }, null, { timeout: 15000 }); }

// Bir klik-addım: zər at və ya bir gediş et. true = nəsə edildi.
async function humanStep(page) {
  const info = await page.evaluate(() => { const c = window.__nerdax.S.ctl; return c && c.state ? { phase: c.state.phase, turn: c.state.turn, me: c.me, legal: c.legal, over: c.over } : null; });
  if (!info || info.over || info.turn !== info.me) return false;
  if (info.phase === 'roll') { await page.locator('.roll-btn:not(.hidden)').click(); await sleep(900); return true; }
  await canAct(page);
  const m = info.legal[0];
  await clickPoint(page, m.from);
  if (m.to === 24) await page.locator('rect.off-zone.active').click({ force: true });
  else await clickPoint(page, m.to);
  await sleep(500);
  return true;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // ───────── 1) Oflayn AI ─────────
  {
    const page = await newPage(browser, errors);
    await page.goto(URL);
    assert.strictEqual(await page.locator('.logo h1').textContent(), 'NƏRDAX');
    assert.strictEqual(await page.locator('.menu .btn').count(), 5);
    await page.screenshot({ path: `${SHOTS}/01_home_light.png` });

    await page.locator('.menu .btn').nth(4).click(); // AI
    await page.screenshot({ path: `${SHOTS}/02_ai_sheet.png` });
    await page.locator('.sheet .btn.primary').click();
    await page.waitForSelector('#game:not(.hidden) svg');
    // 15 + 15 daş çəkilməlidir
    await sleep(300);
    const checkers = await page.locator('#game svg circle[fill="url(#cw)"], #game svg circle[fill="url(#cb)"]').count();
    assert.strictEqual(checkers, 30, '30 daş çəkilməlidir, tapıldı: ' + checkers);

    let humanMoves = 0;
    for (let i = 0; i < 120 && humanMoves < 14; i++) {
      if (await humanStep(page)) humanMoves++; else await sleep(400);
      if (humanMoves === 3) await page.screenshot({ path: `${SHOTS}/03_ai_game.png` });
    }
    assert.ok(humanMoves >= 10, 'insan addımları icra olunmalıdır: ' + humanMoves);
    const st = await page.evaluate(() => { const s = window.__nerdax.S.ctl.state; return { w: s.pos.w.reduce((a, b) => a + b, 0) + s.off.w, b: s.pos.b.reduce((a, b) => a + b, 0) + s.off.b, tc: s.turnCount }; });
    assert.deepStrictEqual([st.w, st.b], [15, 15]);
    assert.ok(st.tc.w + st.tc.b >= 4, 'AI də oynamalıdır');
    console.log('1) oflayn AI oyunu OK, insan addımı:', humanMoves, 'növbələr:', JSON.stringify(st.tc));

    // dil: Rus, gecə rejimi
    await page.evaluate(() => document.querySelector('.icon-btn')); // oyun ekranındayıq: menyu
    await page.locator('#game .icon-btn').last().click();
    await page.locator('.sheet .btn.danger').click();
    await page.locator('.sheet .seg').first().click(); // bəli, təslim
    await page.waitForSelector('#home:not(.hidden)');
    await page.locator('.home-top .icon-btn').click();
    await page.locator('.sheet .seg', { hasText: 'Русский' }).click();
    await page.locator('.sheet .seg', { hasText: 'Ночь' }).click();
    await page.screenshot({ path: `${SHOTS}/04_settings_ru_dark.png` });
    await page.locator('.overlay').click({ position: { x: 5, y: 5 } });
    assert.strictEqual(await page.locator('.menu .btn').first().textContent().then((s) => s.trim()), '🌍Онлайн-игра');
    await page.screenshot({ path: `${SHOTS}/05_home_ru_dark.png` });
    await page.context().close();
  }

  // ───────── 2) Onlayn: iki brauzer, real Hub ─────────
  {
    const hub = new Hub({ store: new MemoryStore() });
    const pages = [];
    async function attach(page, uid, name) {
      const conns = new Map();
      await page.exposeFunction('__hubOpen', (id) => {
        const conn = { uid: null, authed: false, send: (s) => page.evaluate(([i, d]) => window.__wsRecv(i, d), [id, s]).catch(() => {}), close: () => {} };
        conns.set(id, conn);
      });
      await page.exposeFunction('__hubMsg', async (id, raw) => {
        const conn = conns.get(id);
        if (!conn.authed) {
          const msg = JSON.parse(raw);
          const [, u, n] = String(msg.token).split(':');
          conn.authed = true;
          await hub.connect(conn, { uid: u, name: n });
          return;
        }
        await hub.onMessage(conn, raw);
      });
      await page.exposeFunction('__hubClose', (id) => { const c = conns.get(id); if (c) hub.disconnect(c); });
      await page.addInitScript(([u, n]) => {
        localStorage.setItem('nerdax.dev', JSON.stringify({ uid: u, name: n }));
        const socks = {}; let next = 1;
        window.__wsRecv = (id, data) => socks[id] && socks[id].onmessage && socks[id].onmessage({ data });
        window.WebSocket = class {
          constructor() { this.id = next++; socks[this.id] = this; this.readyState = 0; window.__hubOpen(this.id).then(() => { this.readyState = 1; this.onopen && this.onopen(); }); }
          send(d) { window.__hubMsg(this.id, d); }
          close() { this.readyState = 3; window.__hubClose(this.id); this.onclose && this.onclose({ code: 1000 }); }
        };
      }, [uid, name]);
      await page.goto(URL);
    }
    const A = await newPage(browser, errors, { dark: true });
    const B = await newPage(browser, errors);
    await attach(A, 'aysel1', 'Aysel');
    await attach(B, 'murad2', 'Murad');

    await A.locator('.menu .btn.primary').click();
    await A.waitForSelector('.spin');
    await A.screenshot({ path: `${SHOTS}/06_searching.png` });
    await B.locator('.menu .btn.primary').click();
    await A.waitForSelector('#game:not(.hidden) svg', { timeout: 8000 });
    await B.waitForSelector('#game:not(.hidden) svg', { timeout: 8000 });
    console.log('2a) iki oyunçu rəqib tapdı');

    // Hər kəs öz növbəsində klik edir; 16 addım
    let done = 0;
    for (let i = 0; i < 200 && done < 16; i++) {
      let acted = false;
      for (const p of [A, B]) { if (await humanStep(p)) { acted = true; done++; } }
      if (!acted) await sleep(300);
      if (done === 8) { await A.screenshot({ path: `${SHOTS}/07_online_A.png` }); await B.screenshot({ path: `${SHOTS}/08_online_B.png` }); }
    }
    assert.ok(done >= 12, 'onlayn klik addımları: ' + done);
    // Müştəri vəziyyəti serverlə eyni olmalıdır
    const room = [...hub.rooms.values()][0];
    await sleep(800);
    const seqA = await A.evaluate(() => window.__nerdax.Game.board.state.pos.w.join());
    assert.strictEqual(seqA, room.state.pos.w.join(), 'müştəri və server eyni vəziyyətdə olmalıdır');
    console.log('2b) onlayn gedişlər serverlə sinxron OK, addım:', done);

    // Çat
    await A.locator('#game .icon-btn', { hasText: '💬' }).click();
    await A.screenshot({ path: `${SHOTS}/09_chat.png` });
    await A.locator('.chat-grid .btn').nth(1).click(); // Uğurlar
    await B.waitForSelector('.bubble');
    assert.strictEqual((await B.locator('.bubble').textContent()).trim(), 'Uğurlar!');
    console.log('2c) çat OK');

    // Təslim → nəticə pəncərəsi, reytinq dəyişir
    await A.locator('#game .icon-btn', { hasText: '☰' }).click();
    await A.locator('.sheet .btn.danger').click();
    await A.locator('.sheet .seg').first().click();
    await B.waitForSelector('.sheet .big');
    const bText = await B.locator('.sheet').textContent();
    assert.ok(bText.includes('1000 → 1016'), 'qalibin reytinqi: ' + bText);
    await B.screenshot({ path: `${SHOTS}/10_result_win.png` });
    await A.waitForSelector('.sheet .big');
    await A.screenshot({ path: `${SHOTS}/11_result_lose.png` });
    console.log('2d) təslim + reytinq OK');
    hub.stop();
  }

  await browser.close();
  assert.deepStrictEqual(errors, [], 'brauzer xətaları: ' + errors.join(' | '));
  console.log('Bütün UI testləri keçdi.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

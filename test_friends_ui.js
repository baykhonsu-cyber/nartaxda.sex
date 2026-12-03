'use strict';
// Dostluq: axtarış → təklif → qəbul → oyun təklifi → oyun → səsli zəng (real WebRTC) — iki brauzer, real Hub.
const path = require('path');
const assert = require('assert');
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const { Hub } = require('../server/hub');
const { MemoryStore } = require('../server/store_memory');
const { attachMock } = require('./harness');

const URL = 'file://' + path.join(__dirname, 'www', 'index.html') + '?nosplash';
const SHOTS = process.env.SHOTS || '/tmp/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage(browser, errors, dark) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, permissions: ['microphone'], colorScheme: dark ? 'dark' : 'light' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return page;
}
async function waitConnected(p) {
  await p.waitForFunction(() => { const v = window.__nerdax.voice; return v && [...v.peers.values()].some((x) => x.pc.connectionState === 'connected'); }, null, { timeout: 20000 });
}
async function inboundBytes(p) {
  return p.evaluate(async () => { let n = 0; for (const peer of window.__nerdax.voice.peers.values()) (await peer.pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') n += r.bytesReceived; }); return n; });
}
const closeSheet = (p) => p.locator('.overlay').last().click({ position: { x: 5, y: 5 } });

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const hub = new Hub({ store: new MemoryStore(), graceMs: 30000 });
  const A = await newPage(browser, errors, true), B = await newPage(browser, errors, false);
  await attachMock(A, hub, 'aysel1', 'Aysel', URL, { voiceConsent: true });
  await attachMock(B, hub, 'murad2', 'Murad', URL, { voiceConsent: true });
  // Hər ikisi onlayn olsun (ana səhifədə Dostlar açılır → giriş)
  await B.locator('.menu .btn', { hasText: 'Dostlar' }).click();
  await B.waitForSelector('#friend-search');
  await closeSheet(B);

  // 1) Axtarış və təklif
  await A.locator('.menu .btn', { hasText: 'Dostlar' }).click();
  await A.waitForSelector('#friend-search');
  await A.screenshot({ path: `${SHOTS}/30_friends_empty.png` });
  await A.locator('#friend-search').fill('mur');
  await A.locator('#friend-search-btn').click();
  await A.waitForSelector('.frow[data-uid="murad2"] [data-act="add"]');
  await A.screenshot({ path: `${SHOTS}/31_friends_search.png` });
  await A.locator('.frow[data-uid="murad2"] [data-act="add"]').click();
  await A.waitForSelector('.frow[data-uid="murad2"] >> text=Göndərildi');
  console.log('1) axtarış və dostluq təklifi OK');

  // 2) İkinci istifadəçi təklifi görür və qəbul edir
  await B.waitForSelector('.menu .badge');
  assert.strictEqual((await B.locator('.menu .badge').textContent()).trim(), '1');
  await B.locator('.menu .btn', { hasText: 'Dostlar' }).click();
  await B.waitForSelector('.frow[data-uid="aysel1"] [data-act="accept"]');
  await B.screenshot({ path: `${SHOTS}/32_friends_request.png` });
  await B.locator('.frow[data-uid="aysel1"] [data-act="accept"]').click();
  await B.waitForSelector('.frow[data-uid="aysel1"] [data-act="play"]');
  await A.waitForSelector('.frow[data-uid="murad2"] [data-act="play"]');
  assert.ok((await A.locator('.frow[data-uid="murad2"]').last().textContent()).includes('Onlayn'));
  await A.screenshot({ path: `${SHOTS}/33_friends_list.png` });
  console.log('2) qəbul və dostlar siyahısı OK');
  await closeSheet(B);

  // 3) Oyun təklifi → qəbul → oyun
  await A.locator('.frow[data-uid="murad2"] [data-act="play"]').click();
  await B.waitForSelector('.sheet .btn.primary'); // dəvət pəncərəsi
  await B.screenshot({ path: `${SHOTS}/34_game_invite.png` });
  await B.locator('.sheet .btn.primary').click();
  await A.waitForSelector('#game:not(.hidden) svg');
  await B.waitForSelector('#game:not(.hidden) svg');
  console.log('3) dosta oyun təklifi və oyun OK');

  // 4) Oyun bitir, dostun statusu düzəlir; səsli zəng
  await A.locator('#game .icon-btn', { hasText: '☰' }).click();
  await A.locator('.sheet .btn.danger').click();
  await A.locator('.sheet .seg').first().click();
  for (const p of [A, B]) { await p.locator('.sheet .btn', { hasText: /Ana səhifə/ }).click(); await p.waitForSelector('#home:not(.hidden)'); }
  await A.locator('.menu .btn', { hasText: 'Dostlar' }).click();
  await A.waitForSelector('.frow[data-uid="murad2"] [data-act="call"]:not([disabled])');
  await A.locator('.frow[data-uid="murad2"] [data-act="call"]').click();
  await A.waitForSelector('#mic-toggle');
  await B.waitForSelector('#voice-accept');
  await B.screenshot({ path: `${SHOTS}/35_voice_invite.png` });
  await B.locator('#voice-accept').click();
  await waitConnected(A); await waitConnected(B);
  for (let i = 0; i < 40 && (await inboundBytes(B)) < 500; i++) await sleep(250);
  assert.ok((await inboundBytes(B)) > 500, 'audio dostun cihazına çatmalıdır');
  await A.screenshot({ path: `${SHOTS}/36_friend_call.png` });
  console.log('4) dostla səsli zəng (real WebRTC) OK');

  // 5) Dostluğu bitir
  await B.locator('#leave-voice').click(); await A.locator('#leave-voice').click();
  await B.locator('.menu .btn', { hasText: 'Dostlar' }).click();
  await B.locator('.frow[data-uid="aysel1"] .ib', { hasText: '✕' }).click();
  await B.locator('.sheet.center .btn.danger').click();
  await B.waitForSelector('.frow[data-uid="aysel1"]', { state: 'detached' });
  await A.locator('.menu .btn', { hasText: 'Dostlar' }).click().catch(() => {});
  await sleep(300);
  console.log('5) dostluğu bitirmək OK');

  await browser.close();
  hub.stop();
  assert.deepStrictEqual(errors, [], 'brauzer xətaları: ' + errors.join(' | '));
  console.log('Bütün dostluq UI testləri keçdi.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

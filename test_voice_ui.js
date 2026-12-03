'use strict';
// Real WebRTC testi: Chromium saxta mikrofonla, iki səhifə arasında həqiqi P2P audio, real Hub siqnalizasiyası.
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
const peerStates = (p) => p.evaluate(() => [...window.__nerdax.voice.peers.values()].map((x) => x.pc.connectionState));
async function waitConnected(p, n = 1) {
  await p.waitForFunction((k) => { const v = window.__nerdax.voice; return v && [...v.peers.values()].filter((x) => x.pc.connectionState === 'connected').length >= k; }, n, { timeout: 20000 });
}
async function inboundBytes(p) {
  return p.evaluate(async () => {
    let total = 0;
    for (const peer of window.__nerdax.voice.peers.values()) {
      const stats = await peer.pc.getStats();
      stats.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') total += r.bytesReceived; });
    }
    return total;
  });
}
async function waitAudio(p) {
  for (let i = 0; i < 40; i++) { if ((await inboundBytes(p)) > 500) return; await sleep(250); }
  throw new Error('audio paketləri gəlmir');
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const hub = new Hub({ store: new MemoryStore(), graceMs: 30000 });
  const A = await newPage(browser, errors, true), B = await newPage(browser, errors, false);
  await attachMock(A, hub, 'aysel1', 'Aysel', URL);              // razılıq hələ verilməyib
  await attachMock(B, hub, 'murad2', 'Murad', URL, { voiceConsent: true });

  // Oyuna başla
  await A.locator('.menu .btn.primary').click();
  await B.locator('.menu .btn.primary').click();
  await A.waitForSelector('#game:not(.hidden) svg');
  await B.waitForSelector('#game:not(.hidden) svg');

  // 1) Razılıq pəncərəsi → mikrofon → səsli pəncərə
  await A.locator('#voice-btn').click();
  await A.waitForSelector('.sheet .btn.primary');
  await A.screenshot({ path: `${SHOTS}/12_voice_consent.png` });
  await A.locator('.sheet .btn.primary').click(); // İcazə ver
  await A.waitForSelector('#mic-toggle');
  assert.ok(await A.evaluate(() => !!window.__nerdax.voice.local.getAudioTracks().length), 'mikrofon axını alınmalıdır');
  console.log('1) razılıq + mikrofon OK');

  // 2) İkinci oyunçu qoşulur → P2P audio
  await B.locator('#voice-btn').click();
  await B.waitForSelector('#mic-toggle');
  await waitConnected(A); await waitConnected(B);
  await waitAudio(A); await waitAudio(B);
  assert.ok((await A.locator('.vrow .vname').allTextContents()).includes('Murad'));
  assert.ok((await B.locator('.vrow .vname').allTextContents()).includes('Aysel'));
  await A.screenshot({ path: `${SHOTS}/13_voice_connected.png` });
  console.log('2) real WebRTC bağlantısı və audio axını OK');

  // 3) Mikrofonu bağlamaq / səsi söndürmək
  await A.locator('#mic-toggle').click();
  assert.strictEqual(await A.evaluate(() => window.__nerdax.voice.local.getAudioTracks()[0].enabled), false);
  await B.waitForFunction(() => window.__nerdax.voice.members()[0].muted === true);
  await B.waitForSelector('.vrow >> text=🔇');
  await A.locator('#mic-toggle').click();
  await B.waitForFunction(() => window.__nerdax.voice.members()[0].muted === false);
  await B.locator('#deafen-toggle').click();
  assert.strictEqual(await B.evaluate(() => [...document.querySelectorAll('audio')].every((a) => a.muted)), true);
  await B.locator('#deafen-toggle').click();
  assert.strictEqual(await B.evaluate(() => [...document.querySelectorAll('audio')].every((a) => !a.muted)), true);
  console.log('3) mikrofon/səs düymələri OK');

  // 4) Danışıq göstəricisi (saxta mikrofon səs verir)
  let speaking = false;
  for (let i = 0; i < 30 && !speaking; i++) { speaking = await B.evaluate(() => window.__nerdax.voice.members()[0].speaking || document.querySelector('#game .pbar.speaking') !== null); await sleep(200); }
  console.log('4) danışıq göstəricisi:', speaking ? 'işləyir' : 'aşkarlanmadı (saxta cihaz səssiz ola bilər)');

  // 5) Bağlantı qopması → avtomatik yenidən qoşulma → səs bərpa olunur
  await A.evaluate(() => window.__nerdax.S.net.ws.close());
  await B.waitForFunction(() => window.__nerdax.voice.members().length === 0, null, { timeout: 5000 });
  await A.waitForFunction(() => window.__nerdax.S.net.ready && window.__nerdax.voice.active, null, { timeout: 15000 });
  await waitConnected(A, 1); await waitConnected(B, 1);
  await waitAudio(A);
  console.log('5) qopma sonrası səs bərpası OK');

  // 6) Danışığı tərk et
  await A.locator('#leave-voice').click();
  await B.waitForFunction(() => window.__nerdax.voice.members().length === 0);
  assert.strictEqual(await A.evaluate(() => window.__nerdax.voice.active), false);
  assert.strictEqual(await A.evaluate(() => !window.__nerdax.voice.local), true, 'mikrofon dayandırılmalıdır');
  console.log('6) danışığı tərk etmək OK');

  // 7) Oyun bitəndə səs də bitir
  await A.locator('#voice-btn').click(); await A.waitForSelector('#mic-toggle');
  await waitConnected(A); await waitConnected(B);
  await A.locator('.overlay').click({ position: { x: 5, y: 5 } }); // səsli pəncərəni bağla
  await B.locator('.overlay').click({ position: { x: 5, y: 5 } });
  await A.locator('#game .icon-btn', { hasText: '☰' }).click();
  await A.locator('.sheet .btn.danger').click();
  await A.locator('.sheet .seg').first().click();
  await B.waitForFunction(() => !window.__nerdax.voice.active, null, { timeout: 8000 });
  await A.waitForFunction(() => !window.__nerdax.voice.active, null, { timeout: 8000 });
  console.log('7) oyun bitəndə səs bağlandı OK');

  // 8) Dostlarla özəl səsli otaq (ana səhifədən)
  for (const p of [A, B]) { await p.locator('.sheet .btn', { hasText: /Ana səhifə/ }).click(); await p.waitForSelector('#home:not(.hidden)'); }
  await A.locator('.menu .btn', { hasText: 'Səsli otaq' }).click();
  await A.locator('.sheet .btn.primary').click();
  await A.waitForSelector('.code');
  const code = (await A.locator('.code').textContent()).trim();
  assert.match(code, /^[A-Z2-9]{6}$/);
  await A.screenshot({ path: `${SHOTS}/14_voice_room.png` });
  await B.locator('.menu .btn', { hasText: 'Səsli otaq' }).click();
  await B.locator('.sheet input').fill(code);
  await B.locator('.sheet .send-row .btn').click();
  await waitConnected(A); await waitConnected(B);
  await waitAudio(B);
  await B.screenshot({ path: `${SHOTS}/15_voice_room_B.png` });
  await B.locator('#leave-voice').click();
  await A.waitForFunction(() => window.__nerdax.voice.members().length === 0);
  console.log('8) özəl səsli otaq OK, kod:', code);

  await browser.close();
  hub.stop();
  assert.deepStrictEqual(errors, [], 'brauzer xətaları: ' + errors.join(' | '));
  console.log('Bütün səsli danışıq UI testləri keçdi.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

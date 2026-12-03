'use strict';
const path = require('path');
const assert = require('assert');
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const URL = 'file://' + path.join(__dirname, 'www', 'index.html');
const SHOTS = process.env.SHOTS || '/tmp/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(URL);

  // Mətn düzgündür
  const words = await page.locator('#splash .sp-word').allTextContents();
  assert.deepStrictEqual(words, ['Necati', 'Gasan', 'və', 'Bərdə', 'xidməti', 'Grup']);
  assert.strictEqual(await page.locator('#splash').getAttribute('aria-label'), 'Necati Gasan və Bərdə xidməti Grup');

  await sleep(1000 - (Date.now() - t0));
  await page.screenshot({ path: `${SHOTS}/20_splash_1s.png` });
  await sleep(2800 - (Date.now() - t0));
  await page.screenshot({ path: `${SHOTS}/21_splash_2_8s.png` });
  await sleep(4600 - (Date.now() - t0));
  const opAt46 = await page.evaluate(() => getComputedStyle(document.getElementById('splash')).opacity);
  assert.strictEqual(opAt46, '1', '4.6 s-də hələ tam görünməlidir');
  await page.screenshot({ path: `${SHOTS}/22_splash_4_6s.png` });

  // Solur və silinir
  await page.waitForFunction(() => !document.getElementById('splash'), null, { timeout: 4000 });
  const gone = (Date.now() - t0) / 1000;
  assert.ok(gone >= 5.5 && gone <= 6.6, 'splash 5 s dayanıb sonra getməlidir, getdi: ' + gone.toFixed(2) + ' s');
  await page.screenshot({ path: `${SHOTS}/23_after_splash.png` });
  // Ondan sonra tətbiq işləyir
  await page.locator('.menu .btn').first().waitFor();
  assert.strictEqual(await page.locator('.menu .btn').count(), 5);
  await browser.close();
  assert.deepStrictEqual(errors, []);
  console.log('Splash OK: 5 s dayandı, ' + gone.toFixed(2) + ' s-də silindi.');
})().catch((e) => { console.error(e); process.exit(1); });

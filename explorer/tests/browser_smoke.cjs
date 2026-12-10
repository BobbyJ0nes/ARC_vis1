/* End-to-end checks with the installed Playwright package and local Chrome/Edge.
 * Start python explorer/server.py first; then node explorer/tests/browser_smoke.cjs.
 * Screenshots and results are written to artifacts/validation/.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '..');
const resultDir = path.resolve(root, '../artifacts/validation');
fs.mkdirSync(resultDir, { recursive: true });
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(path.join(os.homedir(), 'AppData/Roaming/npm/node_modules/playwright')); }
const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean);
const executablePath = candidates.find(p => fs.existsSync(p));
const BASE = process.env.ARC_URL || 'http://127.0.0.1:8765';

(async () => {
  const browser = await playwright.chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport: { width: 1512, height: 1100 }, deviceScaleFactor: 1 });
  const errors = [];
  const external = [];
  const checks = [];
  page.on('pageerror', err => errors.push(String(err)));
  page.on('console', msg => { if (msg.type() === 'error' && msg.text().includes('Unable to draw data view')) errors.push(msg.text()); });
  page.on('request', req => { if (/^https?:/.test(req.url()) && !req.url().startsWith(BASE)) external.push(req.url()); });
  const check = (label, condition) => { assert.ok(condition, label); checks.push(label); };
  const selectFeatured = async id => {
    const buttons = page.locator('#featured button');
    const texts = await buttons.allTextContents();
    const index = texts.findIndex(t => new RegExp(`\\b${id}\\b`).test(t));
    assert.ok(index >= 0, `Featured event ${id} exists`);
    await buttons.nth(index).click();
    await page.waitForFunction(id => document.querySelector('#storyTitle').textContent.includes(String(id)) && document.querySelector('#loadingOverlay').hidden, id);
  };
  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#storyTitle')?.textContent.includes('27'), null, { timeout: 30000 });
    check('Default event is catch 27', (await page.locator('#storyTitle').innerText()).includes('27'));
    check('57 catch events in library', await page.locator('#eventList button').count() === 57);
    check('Loading overlay is visually hidden', !(await page.locator('#loadingOverlay').isVisible()));
    check('Video error overlay is visually hidden', !(await page.locator('#videoError').isVisible()));
    check('Movement empty overlay is visually hidden', !(await page.locator('#trajectoryEmpty').isVisible()));
    check('Catch video is explicitly manual', /manual|unaligned|align/i.test(await page.locator('#videoSyncBadge').innerText()));
    check('Unaligned catch does not follow cursor', !(await page.locator('#videoFollow').isChecked()));
    await page.screenshot({ path: path.join(resultDir, 'desktop-catch.png'), fullPage: true });
    await page.evaluate(() => { const s = document.querySelector('#scrubber'); s.value = '0.5'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    check('Missing interval has no current observation', /no recorded observation/i.test(await page.locator('#cursorNote').innerText()));
    check('Gap does not display a stale position as current', await page.locator('.readout').filter({ hasText: 'Position X' }).locator('.ro-value').innerText() === '—');
    await page.evaluate(() => { const s = document.querySelector('#scrubber'); s.value = '0'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => document.querySelector('#videoEl').readyState >= 2);
    await page.locator('#videoAlign').click();
    check('Manual alignment enables following without claiming clock sync', await page.locator('#videoFollow').isChecked() && /manual/i.test(await page.locator('#videoSyncBadge').innerText()));
    await page.locator('#videoSelect').selectOption('1');
    check('Switching catch cameras does not reuse another offset', !(await page.locator('#videoFollow').isChecked()));
    await page.locator('#videoSelect').selectOption('0');

    const before = await page.locator('#timeReadout').innerText();
    await page.locator('#nextSample').click();
    check('Sample step advances cursor', await page.locator('#timeReadout').innerText() !== before);
    await page.locator('#playPause').click();
    const playingBefore = await page.locator('#scrubber').inputValue();
    await page.waitForTimeout(350);
    await page.locator('#playPause').click();
    check('Playback advances shared timeline', Number(await page.locator('#scrubber').inputValue()) > Number(playingBefore));
    await page.locator('#windowToggle').click();
    check('Full-window toggle is active', await page.locator('#windowToggle').getAttribute('aria-pressed') === 'true');
    await page.locator('#windowToggle').click();
    for (const label of ['Top', 'Perspective', 'Side']) {
      const b = page.locator('#trajectoryTabs button').filter({ hasText: new RegExp(label, 'i') });
      if (await b.count()) await b.click();
    }
    await selectFeatured(33);
    check('Invalid-location example is explained', /invalid/i.test(await page.locator('#qualityStrip').innerText()));
    await selectFeatured(32);
    check('Bounce label is displayed', /bounce/i.test(await page.locator('.story').innerText()));

    await page.locator('#datasetTabs button').filter({ hasText: /bat/i }).click();
    await page.waitForFunction(() => document.querySelector('#loadingOverlay').hidden && /delivery/i.test(document.querySelector('#storyTitle').textContent));
    check('68 LBW events in library', await page.locator('#eventList button').count() === 68);
    await selectFeatured(36);
    check('Pad-then-bat coach note is visible', /pad then bat/i.test(await page.locator('.story').innerText()));
    check('LBW video uses tracking clock', /clock|synch/i.test(await page.locator('#videoSyncBadge').innerText()));
    await page.waitForFunction(() => document.querySelector('#videoEl').readyState >= 1);
    const sampleStats = await page.evaluate(async () => {
      const e = await (await fetch('/api/event/lbw/36')).json();
      const v = e.videos.find(v => v.camera === document.querySelector('#videoSelect').selectedOptions[0].dataset.camera);
      return { t: Number(document.querySelector('#scrubber').value), videoTime: document.querySelector('#videoEl').currentTime, offset: v.offsetSeconds };
    });
    check('LBW video and sensor cursor agree within 0.3s', Math.abs(sampleStats.videoTime - (sampleStats.t - sampleStats.offset)) < 0.3);
    await page.waitForFunction(() => { const v = document.querySelector('#videoEl'); return v.readyState >= 2 && !v.seeking; });
    await page.screenshot({ path: path.join(resultDir, 'desktop-lbw.png'), fullPage: true });
    const appOption = await page.locator('#videoSelect option[data-camera="app_behind_bowler"]').getAttribute('value');
    await page.locator('#videoSelect').selectOption(appOption);
    check('Inconsistent behind-bowler clock is manual, not falsely synced', /manual/i.test(await page.locator('#videoSyncBadge').innerText()) && !(await page.locator('#videoFollow').isChecked()));
    await selectFeatured(38);
    check('Bat-then-pad coach note is visible', /bat then pad/i.test(await page.locator('.story').innerText()));
    const tied = await page.evaluate(async () => {
      const e = await (await fetch('/api/event/lbw/38')).json();
      const i = e.samples.findIndex((s, i, all) => i + 1 < all.length && s.t === all[i + 1].t && s.t >= e.focusRange[0] && s.t <= e.focusRange[1]);
      const s = document.querySelector('#scrubber'); s.step = 'any'; s.value = String(e.samples[i].t); s.dispatchEvent(new Event('input', { bubbles: true }));
      return { first: e.samples[i].idx, second: e.samples[i + 1].idx };
    });
    check('A tied timestamp selects its first recorded row', (await page.locator('#cursorNote').innerText()).includes(`idx ${tied.first} ·`));
    await page.locator('#nextSample').click();
    check('Stepping visits the next row even at the same timestamp', (await page.locator('#cursorNote').innerText()).includes(`idx ${tied.second} ·`));
    await page.locator('#prevSample').click();
    check('Reverse stepping returns to the earlier tied row', (await page.locator('#cursorNote').innerText()).includes(`idx ${tied.first} ·`));
    await page.locator('#rateSelect').selectOption('0.25');
    check('Video playback rate matches slow-motion sensor playback', await page.locator('#videoEl').evaluate(v => v.playbackRate) === 0.25);

    await page.locator('#searchInput').fill('no-such-event-zz');
    check('Unmatched search has empty library', await page.locator('#eventList button').count() === 0);
    await page.locator('#searchInput').fill('');
    check('Clearing search restores library', await page.locator('#eventList button').count() === 68);

    await page.evaluate(() => { location.hash = '#lbw/1'; });
    await page.waitForFunction(() => document.querySelector('#storyTitle').textContent === 'Delivery 1' && document.querySelector('#loadingOverlay').hidden);
    check('No-video event has an honest visible empty state', await page.locator('#videoEmpty').isVisible() && await page.locator('#videoSelect').isDisabled());
    await page.evaluate(() => { location.hash = '#lbw/38'; });
    await page.waitForFunction(() => document.querySelector('#storyTitle').textContent === 'Delivery 38' && document.querySelector('#loadingOverlay').hidden);
    await page.waitForFunction(() => { const v = document.querySelector('#videoEl'); return v.readyState >= 2 && !v.seeking; });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    check('Mobile layout has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(resultDir, 'mobile.png'), fullPage: true });
    check('No external runtime requests', external.length === 0);
    check('No uncaught JavaScript errors', errors.length === 0);
    fs.writeFileSync(path.join(resultDir, 'browser-results.json'), JSON.stringify({ checks, errors, external }, null, 2));
    console.log(`PASS: ${checks.length} browser checks. Screenshots: ${resultDir}`);
  } catch (err) {
    await page.screenshot({ path: path.join(resultDir, 'failure.png'), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(resultDir, 'browser-results.json'), JSON.stringify({ checks, errors, external, failure: String(err) }, null, 2));
    throw err;
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });

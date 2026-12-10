const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
let pw;
try { pw = require('playwright'); } catch { pw = require(path.join(os.homedir(), 'AppData/Roaming/npm/node_modules/playwright')); }
const BASE = process.env.ARC_URL || 'http://127.0.0.1:8765';
const out = path.resolve(__dirname, '../../artifacts/validation');
fs.mkdirSync(out, { recursive: true });
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && fs.existsSync(p));
(async () => {
  const browser = await pw.chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
  const page = await browser.newPage({ viewport: { width: 1512, height: 1080 }, colorScheme: 'light' });
  const checks = [], errors = [];
  const check = (name, ok) => { assert.ok(ok, name); checks.push(name); };
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error' && /Unable to draw|init failed/.test(msg.text())) errors.push(msg.text()); });
  const readyVideo = () => page.waitForFunction(() => { const v = document.querySelector('#videoEl'); return v.readyState >= 2 && !v.seeking && v.videoWidth > 0; });
  const waitEvent = title => page.waitForFunction(title => document.querySelector('#storyTitle').textContent === title && document.querySelector('#loadingOverlay').hidden, title);
  const frameStats = () => page.evaluate(() => {
    const v = document.querySelector('#videoEl'), c = document.createElement('canvas'); c.width = 80; c.height = 45;
    const ctx = c.getContext('2d'); ctx.drawImage(v, 0, 0, 80, 45);
    const data = ctx.getImageData(0, 0, 80, 45).data; let min = 255, max = 0;
    for (let i = 0; i < data.length; i += 4) { const l = (data[i] + data[i + 1] + data[i + 2]) / 3; min = Math.min(min, l); max = Math.max(max, l); }
    return { contrast: max - min, width: v.videoWidth, source: v.currentSrc, time: v.currentTime };
  });
  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await waitEvent('Catch 27'); await readyVideo();
    check('Catch clip renders real non-black frames', (await frameStats()).contrast > 30);
    check('Direct video link matches active source', await page.locator('#videoOpen').getAttribute('href') === '/media/catch-videos/catch_27_iphone15.mp4');
    const t0 = await page.locator('#videoEl').evaluate(v => v.currentTime);
    await page.locator('#videoPlayPause').click(); await page.waitForTimeout(450);
    await page.locator('#videoPlayPause').click();
    check('Dedicated video button plays and pauses actual frames', await page.locator('#videoEl').evaluate(v => v.currentTime > 0 && v.paused) && (await frameStats()).time > t0);
    for (const camera of ['iphone17', 'pixel']) {
      const option = await page.locator(`#videoSelect option[data-camera="${camera}"]`).getAttribute('value');
      await page.locator('#videoSelect').selectOption(option); await readyVideo();
      check(`${camera} catch camera decodes and displays footage`, (await frameStats()).contrast > 30);
    }
    await page.locator('#videoSelect').selectOption('0'); await readyVideo();
    await page.locator('#withVideoOnly').check();
    check('With-video filter shows all 50 filmed catches', await page.locator('#eventList button').count() === 50);
    await page.locator('#withVideoOnly').uncheck();
    check('Tracking-only catches remain accessible', /no footage/i.test(await page.locator('#eventList button[data-id="1"] .badge-no-video').innerText()));
    await page.locator('#eventList button[data-id="1"]').click(); await waitEvent('Catch 1');
    check('Missing-footage message distinguishes absent data from a loading failure', /supplied/i.test(await page.locator('#videoEmptyMessage').innerText()) && await page.locator('#videoEmpty').isVisible());
    await page.locator('#nextVideoEvent').click(); await waitEvent('Catch 8'); await readyVideo();
    check('Empty-state action opens an actual supplied clip', (await frameStats()).contrast > 30);
    await page.locator('#datasetTabs button[data-dataset="lbw"]').click(); await waitEvent('Delivery 36'); await readyVideo();
    check('LBW tab defaults to a filmed event with decoded frames', (await frameStats()).contrast > 30);
    const sensorBefore = Number(await page.locator('#scrubber').inputValue());
    await page.locator('#videoPlayPause').click(); await page.waitForTimeout(200); await page.locator('#videoPlayPause').click();
    check('Synced video button moves the sensor replay too', Number(await page.locator('#scrubber').inputValue()) > sensorBefore);
    await page.evaluate(() => { location.hash = '#lbw/6'; }); await waitEvent('Delivery 6'); await readyVideo();
    check('Delivery 6 displays its supplied iPhone 17 footage', (await frameStats()).contrast > 30 && (await frameStats()).source.includes('iphone17'));
    await page.locator('#datasetTabs button[data-dataset="catches"]').click(); await waitEvent('Catch 27'); await readyVideo();
    check('Returning to catches selects an event with footage', (await frameStats()).contrast > 30);

    await page.locator('#trajectoryTabs button[data-value="perspective"]').click();
    const canvas = page.locator('#trajectoryCanvas');
    await canvas.scrollIntoViewIfNeeded();
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    const box = await canvas.boundingBox();
    const startTime = await page.locator('#scrubber').inputValue();
    const initial = await canvas.evaluate(c => c.toDataURL());
    await page.mouse.move(box.x + box.width * .55, box.y + box.height * .48);
    await page.mouse.down(); await page.mouse.move(box.x + box.width * .7, box.y + box.height * .6, { steps: 12 }); await page.mouse.up();
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    check('Dragging perspective visibly rotates scene', await canvas.evaluate(c => c.toDataURL()) !== initial);
    check('Orbiting does not scrub or change sensor time', await page.locator('#scrubber').inputValue() === startTime);
    const rotated = await canvas.evaluate(c => c.toDataURL());
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, -240);
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    check('Mouse wheel changes perspective zoom', await canvas.evaluate(c => c.toDataURL()) !== rotated);
    const zoomed = await canvas.evaluate(c => c.toDataURL());
    await page.mouse.move(box.x + box.width * .45, box.y + box.height * .45);
    await page.keyboard.down('Shift'); await page.mouse.down(); await page.mouse.move(box.x + box.width * .55, box.y + box.height * .5, { steps: 8 }); await page.mouse.up(); await page.keyboard.up('Shift');
    await page.mouse.move(5, 5); await page.waitForTimeout(100);
    check('Shift-drag pans perspective without changing time', await canvas.evaluate(c => c.toDataURL()) !== zoomed && await page.locator('#scrubber').inputValue() === startTime);
    await page.locator('#resetView').click(); await page.waitForTimeout(100);
    check('Reset restores the original camera', await canvas.evaluate(c => c.toDataURL()) === initial);

    await page.locator('#themeToggle').click();
    check('Theme button activates dark mode', await page.locator('html').getAttribute('data-theme') === 'dark');
    check('Theme choice is saved', await page.evaluate(() => localStorage.getItem('arc-fieldnotes-theme')) === 'dark');
    await page.screenshot({ path: path.join(out, 'dark-perspective.png'), fullPage: true });
    await page.reload({ waitUntil: 'domcontentloaded' }); await waitEvent('Catch 27'); await readyVideo();
    check('Dark mode survives reload', await page.locator('html').getAttribute('data-theme') === 'dark');
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200);
    check('Theme and camera controls fit mobile without overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: path.join(out, 'dark-mobile.png'), fullPage: true });
    await page.locator('#themeToggle').click();
    check('Theme can switch back to light', await page.locator('html').getAttribute('data-theme') === 'light');
    check('No JavaScript or rendering errors', errors.length === 0);
    console.log(`PASS: ${checks.length} refinement checks.`);
    fs.writeFileSync(path.join(out, 'refinement-results.json'), JSON.stringify({ checks, errors }, null, 2));
  } catch (error) {
    fs.writeFileSync(path.join(out, 'refinement-results.json'), JSON.stringify({ checks, errors, failure: String(error) }, null, 2));
    await page.screenshot({ path: path.join(out, 'refinement-failure.png'), fullPage: true }).catch(() => {});
    throw error;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

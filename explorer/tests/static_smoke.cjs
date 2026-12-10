/* Test the exported site under /ARC_vis1/, without any Python API. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
let pw;
try { pw = require('playwright'); } catch { pw = require(path.join(os.homedir(), 'AppData/Roaming/npm/node_modules/playwright')); }
const root = path.resolve(__dirname, '../../docs');
const out = path.resolve(__dirname, '../../artifacts/validation'); fs.mkdirSync(out, { recursive: true });
const prefix = '/ARC_vis1/';
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.json':'application/json', '.mp4':'video/mp4' };
const requests = [], checks = [], errors = [];
const check = (label, ok) => { assert.ok(ok, label); checks.push(label); };
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); requests.push(name);
  if (!name.startsWith(prefix)) { res.writeHead(404); res.end(); return; }
  const file = path.resolve(root, name.slice(prefix.length) || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  const size = fs.statSync(file).size;
  let start = 0, end = size - 1, status = 200;
  if (req.headers.range) {
    const m = req.headers.range.match(/^bytes=(\d+)-(\d*)$/);
    if (m) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), end) : end; status = 206; }
  }
  if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
  const headers = { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Length': end - start + 1, 'Accept-Ranges':'bytes' };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') res.end();
  else { const stream = fs.createReadStream(file, { start, end }); stream.pipe(res); res.on('close', () => stream.destroy()); }
});
(async () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
  let rows = 0, events = 0; const clips = new Set();
  for (const [dataset, list] of Object.entries(catalog.events)) for (const item of list) {
    const e = JSON.parse(fs.readFileSync(path.join(root, `data/event/${dataset}/${item.id}.json`), 'utf8'));
    events++; rows += e.samples.length;
    assert.equal(e.samples.length, item.sampleCount);
    assert.ok(e.samples.every(s => typeof s.t_nano === 'string'));
    assert.ok(!Object.keys(e.meta).some(k => /call_|session_id|delivery_id|tag/.test(k)));
    for (const v of e.videos) { assert.ok(v.url.startsWith('media/') && v.url.endsWith('.mp4')); assert.ok(fs.statSync(path.join(root, v.url)).size > 0); clips.add(v.url); }
  }
  check('All 125 events and 125517 sensor samples are published', events === 125 && rows === 125517);
  check('Every one of the 329 video references has a nonempty browser preview', clips.size === 329);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}${prefix}`;
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && fs.existsSync(p));
  const browser = await pw.chromium.launch({ headless:true, ...(executablePath ? { executablePath } : {}) });
  const page = await browser.newPage({ viewport:{ width:1440, height:1024 }, colorScheme:'light' });
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror', e => errors.push(String(e)));
  const waitEvent = text => page.waitForFunction(text => document.querySelector('#storyTitle').textContent === text && document.querySelector('#loadingOverlay').hidden, text);
  const ready = () => page.waitForFunction(() => { const v = document.querySelector('#videoEl'); return v.readyState >= 2 && v.videoWidth > 0 && !v.seeking; });
  try {
    await page.goto(base, { waitUntil:'domcontentloaded' }); await waitEvent('Catch 27'); await ready();
    check('Nested project URL loads without a backend', /browser/i.test(await page.locator('#healthText').innerText()));
    check('Catch preview resolves under the project prefix', (await page.locator('#videoEl').evaluate(v => v.currentSrc)).includes('/ARC_vis1/media/catch-videos/catch_27_iphone15.mp4'));
    await page.locator('#videoPlayPause').click(); await page.waitForTimeout(300); await page.locator('#videoPlayPause').click();
    check('Compressed preview actually plays', await page.locator('#videoEl').evaluate(v => v.currentTime > .05));
    await page.locator('#datasetTabs button[data-dataset="lbw"]').click(); await waitEvent('Delivery 36'); await ready();
    check('LBW JSON and preview load from static files', /pad then bat/i.test(await page.locator('.story').innerText()));
    const timing = await page.evaluate(async () => {
      const e = await (await fetch('./data/event/lbw/36.json')).json();
      const v = e.videos.find(v => v.camera === 'iphone15');
      return Math.abs(document.querySelector('#videoEl').currentTime - (Number(document.querySelector('#scrubber').value) - v.offsetSeconds));
    });
    check('Compressed LBW preview retains clock alignment', timing < .1);
    const app = await page.locator('#videoSelect option[data-camera="app_behind_bowler"]').getAttribute('value');
    await page.locator('#videoSelect').selectOption(app); await ready();
    check('Converted WebM app recording decodes as MP4', await page.locator('#videoEl').evaluate(v => v.currentSrc.endsWith('_app_behind_bowler.mp4') && v.videoWidth > 0));
    await page.locator('#themeToggle').click();
    await page.locator('#trajectoryTabs button[data-value="perspective"]').click();
    const canvas = page.locator('#trajectoryCanvas'); await canvas.scrollIntoViewIfNeeded();
    const rect = await canvas.boundingBox(), yaw = await canvas.getAttribute('data-yaw'), time = await page.locator('#scrubber').inputValue();
    await page.mouse.move(rect.x + 100, rect.y + 100); await page.mouse.down(); await page.mouse.move(rect.x + 160, rect.y + 130, {steps:8}); await page.mouse.up();
    check('Mouse camera works in browser-only mode without seeking time', await canvas.getAttribute('data-yaw') !== yaw && await page.locator('#scrubber').inputValue() === time);
    await page.screenshot({ path:path.join(out,'static-desktop.png'), fullPage:true });
    await page.goto(base + '#lbw/38', { waitUntil:'domcontentloaded' }); await waitEvent('Delivery 38'); await ready();
    check('Deep links load the correct exported event', /bat then pad/i.test(await page.locator('.story').innerText()));
    check('Dark preference persists on static navigation', await page.locator('html').getAttribute('data-theme') === 'dark');
    await page.setViewportSize({width:390,height:844}); await page.waitForTimeout(150);
    check('Published mobile layout has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check('All requests stay beneath the project prefix; no root API calls', requests.every(p => p.startsWith(prefix)) && !requests.some(p => p.includes('/api/')));
    check('No JavaScript errors', errors.length === 0);
    fs.writeFileSync(path.join(out,'static-results.json'), JSON.stringify({checks,errors,requestCount:requests.length},null,2));
    console.log(`PASS: ${checks.length} static-hosting checks under ${prefix}`);
  } catch (error) { await page.screenshot({path:path.join(out,'static-failure.png'),fullPage:true}).catch(()=>{}); throw error; }
  finally { await browser.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); }
})().catch(error => { console.error(error); server.closeAllConnections(); server.close(); process.exitCode=1; });

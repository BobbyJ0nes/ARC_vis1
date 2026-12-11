// written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.
// way ~ checks that the pieces hold together as one site.
//   starts the bridge on a spare port with the controller left alone, then:
//   1. asks it for the overview, the pages, an event, part of a clip, and for things it must refuse
//   2. walks overview -> needle -> bench -> pitch -> overview in a headless browser, carrying one delivery
// prints one PASS / FAIL line per check. exits non-zero on any FAIL.
// run: node rc/tests/way.cjs        (needs playwright-core and Chrome or Edge; PLAYWRIGHT_CORE can point at a copy)
const path = require('path'), fs = require('fs'), http = require('http');
const { spawn } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const ROOT = path.resolve(__dirname, '../..');
const PORT = 5195, BASE = 'http://127.0.0.1:' + PORT;

let failed = 0, passed = 0;
function line(ok, name, detail) {
  if (ok) passed++; else failed++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ': ' + detail : ''));
}
function get(url, headers) {
  return new Promise((resolve) => {
    const req = http.get(BASE + url, { headers: headers || {} }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', () => resolve({ status: 0, headers: {}, body: Buffer.alloc(0) }));
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const bridge = spawn(process.execPath, [path.join(ROOT, 'rc/bridge.mjs'), '--no-controller'],
    { env: Object.assign({}, process.env, { RC_BRIDGE_PORT: String(PORT) }), stdio: 'ignore' });
  let browser;
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await wait(150); up = (await get('/status')).status === 200; }
    line(up, 'the bridge starts with the controller left alone', BASE);
    if (!up) throw new Error('no bridge');

    /* 1. what it hands out, and what it refuses */
    const home = await get('/');
    line(home.status === 200 && /FIELDNOTES/.test(home.body.toString()), 'the overview is at /', 'status ' + home.status);
    const pages = [];
    for (const p of ['/needle/', '/bench/', '/pitch/', '/rc/', '/needle/data/raw.js', '/bench/js/read.js', '/rc/rc.js', '/data/catalog.json', '/data/event/lbw/38.json']) {
      const r = await get(p);
      if (r.status !== 200 || !r.body.length) pages.push(p + ' ' + r.status);
    }
    line(!pages.length, 'the pages, the rows and the overview\'s events are served', pages.join(', ') || '9 of 9');
    const dir = path.join(ROOT, 'docs/media/lbw-videos'), clip = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.mp4')) : null;
    if (clip) {
      const r = await get('/media/lbw-videos/' + clip, { Range: 'bytes=100-299' });
      line(r.status === 206 && r.body.length === 200 && /^bytes 100-299\//.test(r.headers['content-range'] || ''), 'a clip is served in parts', `${clip}: ${r.status}, ${r.body.length} bytes, ${r.headers['content-range']}`);
    } else line(true, 'a clip is served in parts', 'no clip in docs/media to ask for: skipped');
    const closed = [];
    for (const p of ['/data/training/lbw.sqlite', '/rc/../data/training/lbw.sqlite', '/rc/%2e%2e/%2e%2e/README.md', '/needle/..%2f..%2fAGENTS.md',
      '/README.md', '/AGENTS.md', '/analysis/README.md', '/explorer/server.py', '/rc/bridge.mjs', '/references/README.md', '/.gitignore']) {
      const r = await get(p);
      if (r.status !== 404) closed.push(p + ' ' + r.status);
    }
    line(!closed.length, 'nothing else in the repository can be reached', closed.join(', ') || '11 of 11 refused');

    /* 2. the walk, with one delivery */
    try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ channel: 'msedge' }); }
    const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(BASE + '/#/lbw/5');
    await page.waitForFunction(() => { const t = document.getElementById('storyTitle'); return t && /5/.test(t.textContent); }, null, { timeout: 15000 });
    const closer = await page.evaluate(() => ({ shown: !document.getElementById('closerLinks').hidden,
      hrefs: ['closerNeedle', 'closerBench', 'closerPitch'].map((id) => document.getElementById(id).getAttribute('href')) }));
    line(closer.shown && closer.hrefs.join() === 'needle/index.html?d=5,bench/index.html?d=5,pitch/index.html?d=5', 'the overview offers the closer pages for an LBW delivery', closer.hrefs.join(' '));

    await Promise.all([page.waitForNavigation(), page.click('#closerNeedle')]);
    await page.waitForFunction(() => window.NEEDLE && window.NEEDLE.state && document.getElementById('who').textContent);
    const inNeedle = await page.evaluate(() => ({ who: document.getElementById('who').textContent, at: location.pathname + location.search }));
    line(inNeedle.who === 'delivery 5' && inNeedle.at === '/needle/index.html?d=5', 'needle opens on the same delivery', `${inNeedle.who} at ${inNeedle.at}`);

    await page.keyboard.press('ArrowDown');                     // another delivery, chosen in needle
    const moved = await page.evaluate(() => ({ who: document.getElementById('who').textContent, search: location.search,
      bench: document.querySelector('a[data-way="bench"]').getAttribute('href') }));
    const id = Number(moved.who.replace('delivery ', ''));
    line(id !== 5 && moved.search === '?d=' + id && moved.bench === '../bench/index.html?d=' + id, 'choosing another delivery moves the address and the links', `${moved.who}, ${moved.search}, bench link ${moved.bench}`);

    await Promise.all([page.waitForNavigation(), page.click('a[data-way="bench"]')]);
    await page.waitForFunction(() => window.BENCH && window.BENCH.sel);
    const inBench = await page.evaluate(() => ({ id: window.BENCH.sel().id, at: location.pathname + location.search }));
    line(inBench.id === id, 'bench opens on the delivery needle was showing', `delivery ${inBench.id} at ${inBench.at}`);

    await Promise.all([page.waitForNavigation(), page.click('.tools a[data-way="pitch"]')]);
    await page.waitForFunction(() => window.PITCH_STATE && window.PITCH_LIST);
    const inPitch = await page.evaluate(() => ({ id: window.PITCH_LIST[window.PITCH_STATE.di].id, at: location.pathname + location.search,
      bridge: window.RC.state.bridge, phase: window.RC.state.phase }));
    line(inPitch.id === id, 'pitch opens on it too', `delivery ${inPitch.id} at ${inPitch.at}`);
    // a page listens on the usual port (5198) unless told otherwise: point this one at the bridge started here
    await page.goto(`${BASE}/pitch/index.html?d=${id}&rc=127.0.0.1:${PORT}`);
    await page.waitForFunction(() => window.RC && window.RC.state.bridge, null, { timeout: 8000 }).catch(() => {});
    await wait(1200);
    const heard = await page.evaluate(() => ({ bridge: window.RC.state.bridge, live: window.RC.state.live, phase: window.RC.state.phase }));
    line(heard.bridge && !heard.live && heard.phase === 'no cli', 'pitch hears the bridge, and no controller is not an error', `bridge ${heard.bridge}, live ${heard.live}, phase "${heard.phase}"`);

    await Promise.all([page.waitForNavigation(), page.click('.status a[data-way="overview"]')]);
    await page.waitForFunction((n) => { const t = document.getElementById('storyTitle'); return t && new RegExp('\\b' + n + '\\b').test(t.textContent); }, id, { timeout: 15000 });
    const back = await page.evaluate(() => ({ title: document.getElementById('storyTitle').textContent, at: location.pathname + location.hash }));
    line(/lbw\/\d+/.test(back.at) && back.at.endsWith('lbw/' + id), 'and the overview opens on it again', `${back.title} at ${back.at}`);

    line(!errors.length, 'no script errors on the way', errors.join(' | ') || 'none');
  } catch (e) {
    line(false, 'the walk ran to its end', e.message);
  } finally {
    if (browser) await browser.close();
    bridge.kill();
  }
  console.log(failed ? `${passed} passed, ${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();

// written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code.
// drive the needle page from disk in a headless browser: check every control, save pictures to look at.
// run: node needle/tests/check.cjs <folder for the pictures>
// needs playwright-core and Chrome or Edge. PLAYWRIGHT_CORE can point at a copy of playwright-core elsewhere.
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const out = process.argv[2];
const url = 'file:///' + path.resolve(__dirname, '..', 'index.html').split(path.sep).join('/') + '?rc=off';   // rc=off: no live controller in a check
(async () => {
  let browser;
  try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ channel: 'msedge' }); }
  const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(url);
  await page.waitForFunction(() => window.NEEDLE && window.NEEDLE.state && document.getElementById('who').textContent.length > 0, null, { timeout: 15000 });
  console.log('ready in', Date.now() - t0, 'ms');
  const st = () => page.evaluate(() => { const N = window.NEEDLE, S = N.state, d = S.list[S.di]; return { id: d.id, pos: S.pos, rel: S.pos - d.zero, s0: S.s0 - d.zero, s1: S.s1 - d.zero, span: S.span, playing: S.playing, speed: S.speed, yaw: +N.view.yaw.toFixed(3), tilt: +N.view.tilt.toFixed(3), zoom: +N.view.zoom.toFixed(3), turning: S.turning }; });
  const a = await st(); await page.waitForTimeout(600); const b = await st();
  console.log('opens playing:', a.playing, '| clock advances:', b.pos > a.pos, `(${a.rel} -> ${b.rel} slots from the first jump in 0.6 s at speed ${a.speed})`);
  await page.keyboard.press(' ');
  const c = await st(); await page.waitForTimeout(250); const c2 = await st();
  console.log('space pauses:', !c.playing && c2.pos === c.pos);

  // put now on the second jump of delivery 38 and look
  await page.evaluate(() => { const N = window.NEEDLE, S = N.state, d = S.list[S.di]; S.pos = S.posF = d.zero + 19; N.kick(); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: out + '/needle_01_second.png' });

  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const e1 = await st(); await page.keyboard.press('ArrowLeft'); const e2 = await st();
  await page.keyboard.press('Shift+ArrowRight'); const e3 = await st();
  console.log('arrow keys step samples:', e1.rel, e2.rel, e3.rel);

  await page.click('.seg[data-key="span"] button[data-value="tight"]');
  await page.waitForTimeout(200);
  const f = await st(); console.log('0.2 s view:', f.span, 'slots shown', f.s1 - f.s0, 'around', f.rel);
  await page.screenshot({ path: out + '/needle_02_tight.png' });

  await page.click('.seg[data-key="span"] button[data-value="all"]');
  await page.waitForTimeout(200);
  const g = await st(); console.log('all view:', g.span, 'slots', g.s0, '..', g.s1);
  await page.screenshot({ path: out + '/needle_03_all.png' });
  await page.click('.seg[data-key="span"] button[data-value="second"]');

  // the box: drag turns it, wheel goes closer, double-click resets
  const bx = await page.locator('#box').boundingBox();
  await page.mouse.move(bx.x + bx.width * 0.55, bx.y + bx.height * 0.5); await page.mouse.down();
  await page.mouse.move(bx.x + bx.width * 0.65, bx.y + bx.height * 0.42, { steps: 8 }); await page.mouse.up();
  const h1 = await st();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200);
  await page.waitForTimeout(150);
  const h2 = await st();
  console.log('drag turns the box:', h1.yaw !== c.yaw || h1.tilt !== c.tilt, `(yaw ${c.yaw} -> ${h1.yaw}, tilt ${c.tilt} -> ${h1.tilt})`, '| scroll goes closer:', h2.zoom > h1.zoom, `(zoom ${h2.zoom})`);
  await page.screenshot({ path: out + '/needle_04_closer.png' });
  await page.mouse.dblclick(bx.x + bx.width * 0.55, bx.y + bx.height * 0.5);
  await page.waitForTimeout(700);
  const h3 = await st(); console.log('double-click glides the view home:', Math.abs(h3.zoom - 1) < 1e-6 && Math.abs(h3.yaw - c.yaw) < 1e-6 && Math.abs(h3.tilt - c.tilt) < 1e-6);

  // strip scrub, pitch click, wall click, up/down, turn, speed, play to the end and wrap
  const sb = await page.locator('#strip').boundingBox();
  await page.mouse.move(sb.x + sb.width * 0.8, sb.y + sb.height * 0.5); await page.waitForTimeout(80);
  const hov = await page.evaluate(() => window.NEEDLE.state.hover);
  const wb0 = await page.locator('#wall').boundingBox();
  await page.mouse.move(wb0.x + wb0.width * 0.5, wb0.y + 60); await page.waitForTimeout(80);
  const ov = await page.evaluate(() => [window.NEEDLE.state.hover, window.NEEDLE.state.over]);
  console.log('pointer over the strip shows a ghost line:', hov !== null, '| leaving clears it:', ov[0] === null, '| pointer over the wall marks a box:', ov[1] >= 0);
  await page.mouse.click(sb.x + sb.width * 0.25, sb.y + sb.height * 0.5); const i1 = await st();
  await page.mouse.move(sb.x + sb.width * 0.3, sb.y + 40); await page.mouse.down(); await page.mouse.move(sb.x + sb.width * 0.7, sb.y + 40, { steps: 6 }); await page.mouse.up();
  const i2 = await st(); console.log('strip click and drag move now:', i1.rel, '->', i2.rel);
  const pb = await page.locator('#pitch').boundingBox();
  await page.mouse.click(pb.x + pb.width * 0.6, pb.y + pb.height * 0.5); const j = await st(); console.log('pitch click moves now:', i2.rel, '->', j.rel);
  const wb = await page.locator('#wall').boundingBox();
  await page.mouse.click(wb.x + wb.width * 0.5, wb.y + 60); const k = await st(); console.log('wall click picks a delivery:', k.id, 'at', k.rel, 'slots from its own first jump');
  await page.waitForTimeout(150);
  await page.screenshot({ path: out + '/needle_05_pad.png' });
  await page.keyboard.press('ArrowDown'); const k2 = await st(); await page.keyboard.press('ArrowUp'); const k3 = await st();
  console.log('down / up change delivery:', k.id, '->', k2.id, '->', k3.id);
  await page.click('#turn'); await page.waitForTimeout(400); const l = await st(); await page.click('#turn');
  console.log('turn drifts the view:', l.turning && l.yaw !== k3.yaw);
  await page.click('.seg[data-key="speed"] button[data-value="1"]'); await page.click('#play');
  await page.waitForTimeout(2600); const mm = await st();
  console.log('real-time play wraps round after the end:', mm.playing, 'speed', mm.speed, 'now at', mm.rel);
  await page.keyboard.press(' ');
  const text = await page.evaluate(() => document.querySelector('.now').innerText.replace(/\n+/g, ' | '));
  console.log('readout:', text.slice(0, 330));
  console.log(errors.length ? 'ERRORS: ' + errors.join(' | ') : 'no script errors');
  await browser.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

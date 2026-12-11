// written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.
// check ~ drives the pitch page from disk in a headless browser: the clock, the keys, the camera, the controller
// (frames fed by hand, then a recorded stream through the real bridge), and pictures to look at.
// one PASS / FAIL line per check; exits non-zero on any FAIL.
// run: node pitch/tests/check.cjs [folder for the pictures]
const path = require('path'), fs = require('fs'), os = require('os');
const { spawn } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');   // PLAYWRIGHT_CORE: a copy of playwright-core elsewhere
const ROOT = path.resolve(__dirname, '../..');
const out = process.argv[2] || path.join(ROOT, 'pitch/shots/review');
const url = 'file:///' + path.join(ROOT, 'pitch/index.html').replace(/\\/g, '/');
fs.mkdirSync(out, { recursive: true });

let failed = 0;
const line = (ok, name, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let browser;
  try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ channel: 'msedge' }); }
  const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const st = () => page.evaluate(() => {
    const S = window.PITCH_STATE, d = window.PITCH_LIST[S.di], c = window.PITCH.cam, r = window.RC.state;
    return { id: d.id, pos: S.pos, rel: S.pos - d.c0, s0: S.loop.s0 - d.c0, s1: S.loop.s1 - d.c0, playing: S.playing, stop: S.stop, cstop: d.cstop, lens: S.lens, over: S.over, peek: S.peek, box: S.box, hands: S.hands,
      cam: { tx: c.tx, ty: c.ty, tz: c.tz, yaw: c.yaw, tilt: c.tilt, dist: c.dist }, rc: { live: r.live, bridge: r.bridge, lw: r.lw, frames: r.frames, mode: r.mode, battery: r.battery } };
  });
  const ink = () => page.evaluate(() => {      // how many pixels of the stage are lit, and how many carry the two session inks
    const c = document.getElementById('space'), px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let lit = 0, blue = 0, orange = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 40) lit++;
      if (px[i + 3] > 60 && px[i + 2] > px[i] * 1.8 && px[i + 2] > 120) blue++;
      if (px[i + 3] > 60 && px[i] > px[i + 2] * 2.2 && px[i] > 150) orange++;
    }
    return { lit, blue, orange };
  });

  await page.goto(url + '?rc=off');
  await page.waitForFunction(() => window.PITCH_STATE && document.getElementById('who').textContent.length > 0, null, { timeout: 15000 });

  /* ---- the data as the page holds it */
  const facts = await page.evaluate(() => {
    const L = window.PITCH_LIST, P = window.PITCH;
    let noContact = 0, badStretch = 0, noStop = 0, fits = 0, fitOff = 0, worst = 0;
    for (const d of L) {
      if (!d.contact) noContact++;
      if (!(d.q1 > d.q0 + 20) || d.slot[d.q0] > d.home.s0 || d.slot[d.q1] < d.home.s1) badStretch++;
      if (d.stops.indexOf(d.contact) < 0) noStop++;
      for (const J of d.stops) {
        const f = P.fitOf(d, J);
        for (const [mine, bench] of [[f.speedIn, J.speedBefore], [f.speedOut, J.speedAfter]]) {
          if ((mine == null) !== (bench == null)) fitOff++;
          else if (mine != null) { fits++; const gap = Math.abs(mine - bench); if (gap > worst) worst = gap; if (gap > 1e-6) fitOff++; }
        }
      }
    }
    return { n: L.length, noContact, badStretch, noStop, fits, fitOff, worst, stops: L.reduce((s, d) => s + d.stops.length, 0) };
  });
  line(facts.n === 68 && facts.noContact === 0, 'deliveries', `${facts.n} loaded, ${facts.noContact} without a contact`);
  line(facts.badStretch === 0 && facts.noStop === 0, 'stretches', `${facts.badStretch} with a stretch that does not hold its loop, ${facts.noStop} whose contact is not among its ${facts.stops} numbered jumps (all deliveries)`);
  line(facts.fitOff === 0, 'fitted speeds equal bench\'s', `${facts.fits} speeds compared, ${facts.fitOff} differ, largest gap ${facts.worst.toExponential(1)} m/s`);

  /* ---- opens on 38, looping */
  const a = await st(); await wait(700); const b = await st();
  line(a.id === 38 && a.playing && b.pos !== a.pos && b.pos >= b.s0 + (b.pos - b.rel) && b.rel >= b.s0 && b.rel <= b.s1, 'opens looping', `delivery ${a.id}, ${a.rel} -> ${b.rel} slots from the contact in 0.7 s, loop ${b.s0}..${b.s1}`);
  const lit0 = await ink();
  line(lit0.lit > 3000, 'the stage is drawn', `${lit0.lit} lit pixels`);
  await page.evaluate(() => { window.PITCH.api.toggle(false); window.PITCH.api.setPos(window.PITCH_LIST[window.PITCH_STATE.di].c0 + 30); });
  await wait(150);
  await page.screenshot({ path: path.join(out, 'pitch_01_opens.png') });

  /* ---- keys */
  const k0 = await st();
  await page.keyboard.press('ArrowRight'); const k1 = await st();
  await page.keyboard.press('Shift+ArrowLeft'); const k2 = await st();
  line(k1.pos === k0.pos + 1 && k2.pos === k1.pos - 10 && !k2.playing, 'arrows step', `${k0.rel} -> ${k1.rel} -> ${k2.rel}, paused ${!k2.playing}`);
  await page.keyboard.press(' '); const k3 = await st(); await wait(300); const k4 = await st();
  line(k3.playing && k4.pos !== k3.pos, 'space plays', `playing ${k3.playing}, moved ${k4.pos !== k3.pos}`);

  await page.keyboard.press('j'); await wait(1100);
  const f1 = await st();
  const J = await page.evaluate(() => { const d = window.PITCH_LIST[window.PITCH_STATE.di], J = d.stops[window.PITCH_STATE.stop]; return { no: J.no, at: J.at - d.c0, end: d.slot[J.k1] - d.c0, x: J.place.x, y: J.place.y, z: J.place.z }; });
  line(f1.stop === f1.cstop && f1.s0 === J.at - 12 && f1.s1 === J.end + 24, 'j isolates the contact', `jump ${J.no}, loop ${f1.s0}..${f1.s1} (the jump runs ${J.at}..${J.end})`);
  line(Math.abs(f1.cam.tx - J.x) < 0.02 && Math.abs(f1.cam.tz - J.z) < 0.02 && f1.cam.dist <= 4.41, 'the camera glides to it', `looking at ${f1.cam.tx.toFixed(2)}, ${f1.cam.ty.toFixed(2)}, ${f1.cam.tz.toFixed(2)} from ${f1.cam.dist.toFixed(1)} m; the jump is at ${J.x.toFixed(2)}, ${J.y.toFixed(2)}, ${J.z.toFixed(2)}`);
  const said = await page.evaluate(() => document.getElementById('focus-say').textContent);
  line(/jump 2 · in 26\.4 mph · out 7\.1 mph · kept 27% · turned 146° · lasted 25 ms · 16\.6 → 3\.7 g/.test(said), 'the words for delivery 38\'s contact', said);
  await page.evaluate(() => { const S = window.PITCH_STATE; window.PITCH.api.toggle(false); window.PITCH.api.setPos(S.loop.s0 + 22); });
  await page.keyboard.press('l'); await wait(150);
  const l1 = await st();
  await page.screenshot({ path: path.join(out, 'pitch_02_contact_spin.png') });
  await page.keyboard.press('l'); await wait(150);
  const l2 = await st();
  await page.screenshot({ path: path.join(out, 'pitch_03_contact_shock.png') });
  await page.keyboard.press('l'); const l3 = await st();
  line(l1.lens === 'spin' && l2.lens === 'shock' && l3.lens === 'path', 'l turns the lens', `${l1.lens} -> ${l2.lens} -> ${l3.lens}`);

  await page.keyboard.press('k'); const f2 = await st();
  await page.keyboard.press('Escape'); const f3 = await st();
  line(f2.stop === f1.stop - 1 && f3.stop === -1 && f3.s0 === -50 && f3.s1 === 100, 'k steps back, Escape lets go', `stop ${f1.stop} -> ${f2.stop} -> ${f3.stop}, loop back to ${f3.s0}..${f3.s1}`);

  /* ---- every delivery at once */
  await page.keyboard.press('h'); await wait(900);
  await page.evaluate(() => { window.PITCH.api.toggle(false); window.PITCH.api.setPos(window.PITCH_LIST[window.PITCH_STATE.di].c0 + 60); });
  const before = await ink();
  await page.keyboard.press('a'); await wait(200); const o1 = await st(), with1 = await ink();
  await page.screenshot({ path: path.join(out, 'pitch_04_all_68.png') });
  await page.keyboard.press('a'); await wait(200); const o2 = await st();
  await page.screenshot({ path: path.join(out, 'pitch_05_all_from_one_point.png') });
  await page.keyboard.press('a'); const o3 = await st();
  line(o1.over === 1 && o2.over === 2 && o3.over === 0 && with1.blue > before.blue + 300 && with1.orange > before.orange + 300, 'a shows every delivery', `off -> ${o1.over} -> ${o2.over} -> ${o3.over}; session-ink pixels ${before.blue}+${before.orange} -> ${with1.blue}+${with1.orange}`);

  await page.keyboard.press('f'); await wait(1000);
  await page.screenshot({ path: path.join(out, 'pitch_06_whole_pitch.png') });
  const w1 = await st();
  line(w1.cam.dist > 20, 'f shows the whole pitch', `from ${w1.cam.dist.toFixed(1)} m`);
  await page.keyboard.press('h'); await wait(900);

  await page.keyboard.press('ArrowDown'); const d1 = await st();
  await page.keyboard.press('ArrowUp'); const d2 = await st();
  line(d1.id === 39 && d2.id === 38, 'up and down change delivery', `${d1.id} then ${d2.id}`);

  /* ---- mouse */
  const box = await page.locator('#space').boundingBox();
  const m0 = await st();
  await page.mouse.move(box.x + 500, box.y + 400); await page.mouse.down(); await page.mouse.move(box.x + 620, box.y + 440, { steps: 6 }); await page.mouse.up();
  const m1 = await st();
  await page.mouse.move(box.x + 500, box.y + 400); await page.mouse.wheel(0, -400); await wait(100);
  const m2 = await st();
  line(m1.cam.yaw > m0.cam.yaw && m1.cam.tilt > m0.cam.tilt && m2.cam.dist < m1.cam.dist, 'drag turns, wheel comes closer', `yaw ${m0.cam.yaw.toFixed(2)} -> ${m1.cam.yaw.toFixed(2)}, tilt ${m0.cam.tilt.toFixed(2)} -> ${m1.cam.tilt.toFixed(2)}, ${m1.cam.dist.toFixed(1)} -> ${m2.cam.dist.toFixed(1)} m`);
  const sb = await page.locator('#strip').boundingBox();
  await page.mouse.click(sb.x + sb.width * 0.6, sb.y + sb.height / 2); const s1 = await st();
  line(!s1.playing && s1.pos !== m2.pos, 'the strip moves now', `to ${s1.rel} slots from the contact`);
  await page.keyboard.press('h'); await wait(900);

  /* ---- the controller, frames fed by hand */
  const feed = (axes, buttons, mode) => page.evaluate(([axes, buttons, mode]) => window.RC.feed({ axes: Object.assign({ left_h: 0, left_v: 0, right_h: 0, right_v: 0, left_wheel: 0, right_wheel: 0 }, axes), mode: mode || 'normal', buttons: buttons || [] }), [axes, buttons, mode]);
  const hold = async (axes, ms, buttons, mode) => { for (let t = 0; t < ms; t += 100) { await feed(axes, buttons, mode); await wait(100); } };
  await page.evaluate(() => { window.RC.run(); window.PITCH.api.toggle(true); });
  await feed({ left_wheel: 16384, right_h: 3277 }); const half = await page.evaluate(() => ({ lw: window.RC.state.lw, rx: window.RC.state.rx }));
  line(half.lw > 0.42 && half.lw < 0.52 && half.rx > 0.03 && half.rx < 0.08, 'the controller\'s real scale', `half travel on the dial (16384 of 32767) reads ${half.lw.toFixed(2)}, a tenth on a stick reads ${half.rx.toFixed(3)}: not full speed`);
  await feed({});
  const c0 = await st();
  await hold({ left_wheel: 16384 }, 600); const c1 = await st();
  await hold({}, 200); const c1b = await st(); await wait(250); const c1c = await st();
  line(c1.rc.live && !c1.playing && c1.pos > c0.pos && c1c.pos === c1b.pos, 'left dial runs time, and stops when let go', `${c0.rel} -> ${c1.rel} slots in 0.6 s at half travel, then still at ${c1c.rel}`);
  await hold({ left_wheel: -32767 }, 400); const c2 = await st();
  line(c2.pos < c1c.pos, 'left dial the other way runs it back', `${c1c.rel} -> ${c2.rel}`);
  await hold({}, 100);
  const r0 = await st(); await hold({ right_h: 32767, right_v: 32767 }, 500); await hold({}, 100); const r1 = await st();
  line(r1.cam.yaw < r0.cam.yaw && r1.cam.tilt > r0.cam.tilt, 'right stick swings and lifts', `yaw ${r0.cam.yaw.toFixed(2)} -> ${r1.cam.yaw.toFixed(2)}, tilt ${r0.cam.tilt.toFixed(2)} -> ${r1.cam.tilt.toFixed(2)}`);
  await hold({ left_h: 32767 }, 400); await hold({}, 100); const p1 = await st();
  line(Math.hypot(p1.cam.tx - r1.cam.tx, p1.cam.tz - r1.cam.tz) > 0.5, 'left stick slides the look-at point', `${Math.hypot(p1.cam.tx - r1.cam.tx, p1.cam.tz - r1.cam.tz).toFixed(2)} m in 0.4 s`);
  await hold({ right_wheel: 32767 }, 400); await hold({}, 100); const z1 = await st();
  line(z1.cam.dist < p1.cam.dist, 'right dial comes closer', `${p1.cam.dist.toFixed(1)} -> ${z1.cam.dist.toFixed(1)} m`);
  await hold({}, 200, ['C2']); await hold({}, 100); const b1 = await st();
  line(b1.stop === b1.cstop, 'C2 pressed: the contact', `stop ${b1.stop} of delivery ${b1.id}`);
  await hold({}, 700, ['C2']); await hold({}, 100); const b2 = await st();
  line(b2.id === 39 && b2.stop === -1, 'C2 held: the next delivery', `delivery ${b2.id}`);
  await hold({}, 700, ['C1']); await hold({}, 100); const b3 = await st();
  await hold({}, 200, ['REC']); await hold({}, 100); const b4 = await st();
  line(b3.id === 38 && b4.lens === 'spin', 'C1 held: back. record: the lens', `delivery ${b3.id}, lens ${b4.lens}`);
  await hold({}, 300, ['CAMh']); const b5 = await st();
  await hold({}, 200, ['CAMh', 'CAMf']); await hold({}, 100, ['CAMh']); await hold({}, 100); const b6 = await st();
  line(b5.peek && !b6.peek && b6.over === 1, 'shutter: half peeks, full keeps', `peek ${b5.peek} -> ${b6.peek}, kept ${b6.over}`);
  await hold({}, 200, ['RTH']); await hold({}, 100); const b7 = await st();
  await hold({}, 200, [], 'sport'); const b8 = await st(); await hold({}, 200, [], 'unknown'); const b9 = await st(); await hold({}, 200, [], 'cinema'); const b10 = await st();
  line(b7.playing !== b6.playing && b8.hands === 2.2 && b9.hands === 2.2 && b10.hands === 0.35, 'pause, and the C / N / S switch', `playing ${b6.playing} -> ${b7.playing}; hands x${b8.hands} (sport), still x${b9.hands} on an unreadable frame, x${b10.hands} (cinema)`);
  // fine hands (the switch on C): a touch of the left dial is exactly one sample, whichever way
  await page.evaluate(() => window.PITCH.api.toggle(false));
  const fa = await st();
  await feed({ left_wheel: 20000 }, [], 'cinema'); await wait(120); await feed({}, [], 'cinema'); await wait(60); const fb = await st();
  await feed({ left_wheel: -20000 }, [], 'cinema'); await wait(120); await feed({}, [], 'cinema'); await wait(60); const fc = await st();
  line(fb.pos === fa.pos + 1 && fc.pos === fa.pos, 'on C, a touch of the left dial is one sample', `${fa.rel} -> ${fb.rel} -> ${fc.rel}`);
  // a silence: the stick's last word was 'full right', then nothing. the swing must ease off, not run on
  await feed({}, [], 'normal'); await wait(60);
  await feed({ right_h: 32767 }, [], 'normal'); await wait(250); const e0 = await st(); await wait(500); const e1 = await st(); await wait(300); const e2 = await st();
  line(Math.abs(e1.cam.yaw - e0.cam.yaw) < 0.55 && Math.abs(e2.cam.yaw - e1.cam.yaw) < 0.06, 'a silence eases a held stick off', `the swing ran at 2 rad a second; in the half second after 0.25 s of silence it moved ${Math.abs(e1.cam.yaw - e0.cam.yaw).toFixed(2)} rad (1.00 if it ran on), then ${Math.abs(e2.cam.yaw - e1.cam.yaw).toFixed(3)} in the next 0.3 s`);
  await feed({}, [], 'normal'); await wait(60);
  // a link that dies with the dial pushed over must not leave time running
  await page.evaluate(() => window.PITCH.api.over(0));
  await hold({ left_wheel: 32767 }, 300, [], 'normal'); await wait(1900); const q1 = await st(); await wait(300); const q2 = await st();
  line(!q1.rc.live && q1.rc.lw === 0 && q2.pos === q1.pos, 'frames stop: everything rests', `live ${q1.rc.live}, dial ${q1.rc.lw}, time still at ${q2.rel}`);

  /* ---- the real bridge, playing back a recorded stream, read by the page from disk */
  const rec = path.join(os.tmpdir(), 'arc_rc_replay_' + process.pid + '.ndjson');
  const rows = [];
  let t = Date.parse('2026-12-11T12:00:00Z');
  const push = (axes, n) => { for (let i = 0; i < n; i++, t += 80) rows.push(JSON.stringify({ schema: 1, type: 'state', time: new Date(t).toISOString(), state: { axes: Object.assign({ left_h: 0, left_v: 0, right_h: 0, right_v: 0, left_wheel: 0, right_wheel: 0 }, axes), mode: 'normal', buttons: [] } })); };
  push({}, 5); push({ left_wheel: 20000 }, 12); push({}, 5);
  fs.writeFileSync(rec, rows.join('\n') + '\n');
  const bridge = spawn(process.execPath, [path.join(ROOT, 'rc/bridge.mjs'), '--replay', rec], { env: Object.assign({}, process.env, { RC_BRIDGE_PORT: '5196' }), stdio: 'ignore' });
  try {
    await wait(500);
    await page.goto(url + '?rc=127.0.0.1:5196');
    await page.waitForFunction(() => window.PITCH_STATE && window.RC.state.live, null, { timeout: 8000 }).catch(() => {});
    const g0 = await st(); await wait(1500); const g1 = await st();
    line(g1.rc.bridge && g1.rc.live && g1.rc.frames > 5 && !g1.playing, 'the page hears the bridge from disk', `bridge ${g1.rc.bridge}, live ${g1.rc.live}, ${g1.rc.frames} frames; the replayed dial moved time ${g0.rel} -> ${g1.rel}`);
    const word = await page.evaluate(() => document.getElementById('rc-say').textContent);
    line(/^controller · N/.test(word), 'the controller line', word);
  } finally { bridge.kill(); try { fs.unlinkSync(rec); } catch (e) { /* temp file */ } }

  /* ---- the guide, and a smaller window */
  await page.goto(url + '?rc=off');
  await page.waitForFunction(() => window.PITCH_STATE);
  await page.click('#guide-open'); await wait(150);
  await page.screenshot({ path: path.join(out, 'pitch_07_guide.png') });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1366, height: 700 });
  await page.keyboard.press('j'); await wait(1100);
  await page.evaluate(() => { const S = window.PITCH_STATE; window.PITCH.api.toggle(false); window.PITCH.api.setPos(S.loop.s0 + 22); window.PITCH.api.lens('spin'); });
  await wait(150);
  await page.screenshot({ path: path.join(out, 'pitch_08_small_window.png') });

  /* ---- how long one repaint takes on a big screen (a 4K window at 150 %). a note, not a pass or fail:
     this headless browser draws on the processor alone, so a real one should be quicker */
  const big = await browser.newPage({ viewport: { width: 2560, height: 1340 }, deviceScaleFactor: 1.5 });
  big.on('pageerror', (e) => errors.push(e.message));
  await big.goto(url + '?rc=off');
  await big.waitForFunction(() => window.PITCH_STATE);
  const cost = await big.evaluate(() => {
    const A = window.PITCH.api, out = {};
    A.toggle(false); A.setPos(window.PITCH_LIST[window.PITCH_STATE.di].c0 + 40);
    out.path = A.paintMs(30); A.lens('spin'); out.spin = A.paintMs(30); A.lens('shock'); out.shock = A.paintMs(30);
    A.lens('path'); A.over(2); out.all68 = A.paintMs(30);
    const c = document.getElementById('space'); out.canvas = c.width + ' x ' + c.height;
    return out;
  });
  console.log(`NOTE  one repaint at ${cost.canvas} pixels: path ${cost.path.toFixed(1)} ms, spin ${cost.spin.toFixed(1)} ms, shock ${cost.shock.toFixed(1)} ms, all 68 ${cost.all68.toFixed(1)} ms (60 a second leaves 16.7 ms)`);
  await big.close();

  line(errors.length === 0, 'no script errors', errors.length ? errors.join(' | ') : 'none');
  await browser.close();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

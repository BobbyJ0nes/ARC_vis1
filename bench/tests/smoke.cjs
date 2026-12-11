// written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code.
// smoke ~ drive bench (the frame and view one) from disk in a headless browser and print one line per check
// (PASS / FAIL / NOTE). it loads the page by file:// URL, uses the real controls where it can (clicks on the
// timeline's own markers, drags on the dividers, keys), reads the state back, and leaves no tags behind.
// run: node bench/tests/smoke.cjs [--shots <folder>]   (with --shots it also saves the four review pictures)
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');   // PLAYWRIGHT_CORE: a copy of playwright-core elsewhere
const url = 'file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/') + '?rc=off';   // rc=off: no live controller in a check
const shotsAt = process.argv.indexOf('--shots');
const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;

let failed = 0, passed = 0;
function line(ok, name, detail) {
  if (ok === false) failed++;
  if (ok === true) passed++;
  console.log((ok === null ? 'NOTE' : ok ? 'PASS' : 'FAIL') + '  ' + name + (detail !== undefined ? ': ' + detail : ''));
}

/* the controls a person can see: buttons, inputs, selects with a box inside the window, not hidden, not see-through,
   not scrolled out of a box that clips them. runs in the page */
function controlsSeen() {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
    for (let n = e; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false;
      if (n !== e && /(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) {
        const p = n.getBoundingClientRect();
        if (r.bottom <= p.top || r.top >= p.bottom || r.right <= p.left || r.left >= p.right) return false;
      }
    }
    return true;
  };
  const ctl = (root) => (root ? [...root.querySelectorAll('button, input, select, textarea')].filter((e) => e.type !== 'hidden' && vis(e)) : []);
  const name = (e) => (e.tagName === 'INPUT' ? e.type + ' ' + (e.getAttribute('aria-label') || '') : (e.getAttribute('aria-label') || e.textContent.trim()).slice(0, 24));
  const stage = ctl(document.querySelector('.one .stagep') || document.querySelector('.one .boxp'));
  return { stage: stage.length, stageNames: stage.map(name), view: ctl(document.querySelector('.view[data-mode="one"]')).length, page: ctl(document.body).length };
}

(async () => {
  let browser;
  try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ channel: 'msedge' }); }
  const context = await browser.newContext({ viewport: { width: 1680, height: 960 } });
  const page = await context.newPage();
  const errors = [], failedLoads = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', (r) => failedLoads.push(r.url()));
  const ready = () => page.waitForFunction(() => window.BENCH && window.BENCH.ready, null, { timeout: 20000 });
  const st = () => page.evaluate(() => { const B = window.BENCH, s = B.state, d = B.list[s.di]; return { mode: s.mode, di: s.di, id: d.id, pos: s.pos, rel: s.pos - d.zero, pick: s.pick, loop: s.loop, playing: s.playing, pace: s.pace, view: s.view, opts: s.opts }; });
  const settle = (ms = 150) => page.waitForTimeout(ms);
  const blur = () => page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  const pause = () => page.evaluate(() => window.BENCH.toggle(false));
  const rect = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
  // a jump of delivery `id` numbered `no`: its index and slots
  const jumpOf = (id, no) => page.evaluate(([id, no]) => {
    const B = window.BENCH, di = B.list.findIndex((d) => d.id === id), d = B.list[di], J = d.read.jumps.find((j) => j.no === no);
    return { di, i: J.i, k0: J.k0, k1: J.k1, s0: d.slot[J.k0], s1: d.slot[J.k1], first: d.slot[0], last: d.slot[d.n - 1] };
  }, [id, no]);
  // where a clickable part sits on view one's timeline, in page coordinates
  const partAt = (kind, i) => page.evaluate(([kind, i]) => {
    const tl = window.BENCH.timelineOne, r = tl.canvas.getBoundingClientRect();
    const h = tl.hits().find((h) => h.kind === kind && h.i === i && (kind === 'hold' || h.marker));
    if (!h) return null;
    return { x: r.left + (kind === 'hold' ? (h.x0 + h.x1) / 2 : Math.min(h.x1 - 4, (h.x0 + h.x1) / 2)), y: r.top + (kind === 'hold' ? h.y1 - 5 : h.y0 + 7), tag: h.tag };
  }, [kind, i]);
  // the slots a pass of the loop visits while it plays for `ms`, from the page's own 'pos' messages
  const watchLoop = (ms) => page.evaluate((ms) => new Promise((done) => {
    const B = window.BENCH, seen = [];
    const off = B.on((s, why) => { if (why === 'pos') seen.push({ p: s.pos, t: performance.now() }); });
    setTimeout(() => { off(); done({ seen, loop: B.state.loop }); }, ms);
  }), ms);
  // seconds from now reaching the loop's first slot (after a wrap) to reaching its last
  const timePass = () => page.evaluate(() => new Promise((done) => {
    const B = window.BENCH, L = B.state.loop;
    let t0 = null;
    const off = B.on((s, why) => {
      if (why !== 'pos') return;
      if (s.pos === L.s0) t0 = performance.now();
      else if (s.pos === L.s1 && t0 !== null) { off(); done({ took: (performance.now() - t0) / 1000, want: B.passSeconds(), span: L.s1 - L.s0 }); }
    });
    setTimeout(() => { off(); done(null); }, 15000);
  }));
  const dragBy = async (sel, dx, dy, steps = 8) => {
    const g = await page.locator(sel).boundingBox();
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps }); await page.mouse.up();
    await settle();
  };

  /* ================================================================ as it opens */
  const t0 = Date.now();
  await page.goto(url);
  await ready();
  await settle(400);
  line(errors.length === 0 && failedLoads.length === 0, 'loads with no script errors and no failed resources', 'ready in ' + (Date.now() - t0) + ' ms' + (errors.length ? ' | errors: ' + errors.join(' | ') : '') + (failedLoads.length ? ' | failed: ' + failedLoads.join(', ') : ''));
  if (shots) await page.screenshot({ path: path.join(shots, 'v2_one_default.png') });
  const seen0 = await page.evaluate(controlsSeen);
  line(null, 'controls visible before any interaction', 'on the stage ' + seen0.stage + ' (' + seen0.stageNames.join(', ') + '); in view one ' + seen0.view + '; on the whole page ' + seen0.page);
  line(seen0.stage === 3 && seen0.stageNames.some((n) => /^how to read the box/.test(n)) && seen0.stageNames.some((n) => /^(play|pause)$/.test(n)) && seen0.stageNames.some((n) => /range pace/.test(n)),
    'the stage holds only the "?", play / pause and pace', seen0.stageNames.join(', '));
  const open0 = await page.evaluate(() => {
    const B = window.BENCH, s = B.state, d = B.sel(), sec = B.second(d), hint = document.querySelector('.one .stagep .stage-hint');
    const stage = document.querySelector('.one .stagep');
    const kinds = [...stage.children].map((e) => e.className);
    return { id: d.id, playing: s.playing, loop: s.loop, sec, hint: hint ? hint.textContent : null, hintShown: !!hint && hint.offsetParent !== null, kinds, title: stage.querySelector('.who').textContent, read: stage.querySelector('.ov-read').textContent };
  });
  const a0 = await st(); await settle(600); const a1 = await st();
  line(open0.playing && a1.pos !== a0.pos && open0.loop.s0 === open0.sec.s0 && open0.loop.s1 === open0.sec.s1,
    'it opens playing, looping the delivery\'s second', 'delivery ' + open0.id + ', loop slots ' + open0.loop.s0 + ' to ' + open0.loop.s1 + ' (' + ((open0.loop.s1 - open0.loop.s0) * 5) + ' ms); now ' + a0.rel + ' then ' + a1.rel + ' slots from jump 1 after 0.6 s');
  line(open0.hintShown && open0.hint === 'click a numbered jump to loop it · drag to select a stretch', 'a one-time hint sits on the stage', '"' + open0.hint + '"');
  line(/^delivery 38 · its second$/.test(open0.title) && /from jump 1|at jump 1/.test(open0.read) && /size/.test(open0.read) && /ax/.test(open0.read),
    'the stage says the title, and now as time from jump 1, size and the three axes', open0.title + ' | ' + open0.read.replace(/\s+/g, ' '));

  /* the list */
  const rows = await page.locator('#list li[data-di]').count();
  line(rows === 68, 'the list shows every delivery', rows + ' rows; header "' + (await page.locator('.side-head h2').innerText()).replace(/\s+/g, ' ') + '"');

  /* ================================================================ the loop */
  /* clicking jump 2's marker on the timeline isolates it, and the loop becomes 12 slots before it to 24 after */
  const j2 = await jumpOf(38, 2);
  const at2 = await partAt('jump', j2.i);
  await page.mouse.click(at2.x, at2.y);
  await settle(200);
  let s = await st();
  const want2 = { s0: j2.s0 - 12, s1: j2.s1 + 24 };
  line(!!s.pick && s.pick.kind === 'jump' && s.pick.i === j2.i && s.loop.s0 === want2.s0 && s.loop.s1 === want2.s1 && s.playing,
    'clicking a jump\'s marker on the timeline isolates it and loops it', 'delivery 38 jump 2 (rows ' + j2.k0 + ' to ' + j2.k1 + '): loop ' + s.loop.s0 + ' to ' + s.loop.s1 + ', want ' + want2.s0 + ' to ' + want2.s1);
  const hintGone = await page.evaluate(() => !document.querySelector('.one .stagep .stage-hint'));
  line(hintGone, 'the hint goes after the first click');

  /* pace 1: time one pass; then pace 4 with the slider, time again */
  const pass1 = await timePass();
  await page.focus('.one .stagep .pace input');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const pace4 = (await st()).pace;
  const pass4 = await timePass();
  const loopRun = await watchLoop(3200);              // a pass of 0.8 s and a 0.5 s rest: two wraps at least
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  const pace1 = (await st()).pace;
  await blur();
  const ps = loopRun.seen.map((o) => o.p), L4 = loopRun.loop;
  const inside = ps.every((p) => p >= L4.s0 && p <= L4.s1), whole = ps.every((p, i) => Number.isInteger(p) && (i === 0 || p !== ps[i - 1]));
  const wraps = ps.filter((p, i) => i > 0 && p < ps[i - 1]).length, wrapToStart = ps.every((p, i) => i === 0 || p >= ps[i - 1] || p === L4.s0);
  line(ps.length > 20 && inside && whole && wraps >= 2 && wrapToStart, 'the loop runs and wraps inside its stretch, one message per whole slot',
    ps.length + ' slots heard in 3.2 s at pace 4, all within ' + L4.s0 + ' to ' + L4.s1 + ': ' + inside + '; ' + wraps + ' wraps, each back to the first slot: ' + wrapToStart + '; never the same slot twice running: ' + whole);
  const ok1 = pass1 && Math.abs(pass1.took - pass1.want) / pass1.want < 0.15, ok4 = pass4 && Math.abs(pass4.took - pass4.want) / pass4.want < 0.2;
  line(pace4 === 4 && pace1 === 1 && ok1 && ok4 && pass1.took / pass4.took > 3 && pass1.took / pass4.took < 5,
    'pace changes how long a pass takes', pass1 && pass4 ? 'a ' + (pass1.span * 5) + ' ms stretch: ' + pass1.took.toFixed(2) + ' s at pace 1 (rule ' + pass1.want.toFixed(2) + ' s), ' + pass4.took.toFixed(2) + ' s at pace 4 (rule ' + pass4.want.toFixed(2) + ' s); ratio ' + (pass1.took / pass4.took).toFixed(2) : 'no pass timed');

  if (shots) {
    // mid-loop on 38's jump 2
    await page.mouse.click(at2.x, at2.y);
    await settle(1500);
    await page.mouse.move(5, 5);
    await page.screenshot({ path: path.join(shots, 'v2_one_jump_looping.png') });
  }

  /* a hold bar on the timeline: the loop is exactly its rows */
  const hold = await page.evaluate(() => { const B = window.BENCH, d = B.sel(), H = d.read.holds.find((h) => h.name === 'after 2'); return { i: H.i, s0: d.slot[H.k0], s1: d.slot[H.k1] }; });
  const atH = await partAt('hold', hold.i);
  await page.mouse.click(atH.x, atH.y);
  await settle();
  s = await st();
  line(!!s.pick && s.pick.kind === 'hold' && s.pick.i === hold.i && s.loop.s0 === hold.s0 && s.loop.s1 === hold.s1, 'clicking a hold bar loops exactly its rows',
    'hold "after 2": loop ' + s.loop.s0 + ' to ' + s.loop.s1 + ', its rows ' + hold.s0 + ' to ' + hold.s1);

  /* a jump number on the pitch (one that is drawn: close numbers give way to each other) */
  const num = await page.evaluate(() => {
    const B = window.BENCH, d = B.sel(), r = B.placeOne.canvas.getBoundingClientRect(), list = B.placeOne.numbers(), n = list.find((b) => d.read.jumps[b.i].no >= 1);
    return n ? { i: n.i, no: d.read.jumps[n.i].no, x: r.left + (n.x0 + n.x1) / 2, y: r.top + (n.y0 + n.y1) / 2, drawn: list.map((b) => d.read.jumps[b.i].no) } : null;
  });
  if (num) await page.mouse.click(num.x, num.y);
  await settle();
  s = await st();
  line(!!num && !!s.pick && s.pick.kind === 'jump' && s.pick.i === num.i, 'clicking a jump\'s number on the pitch isolates that jump', num ? 'numbers drawn ' + num.drawn.join(' ') + '; clicked ' + num.no + ': pick ' + JSON.stringify(s.pick) : 'no number drawn');

  /* a row of the parts table, and the card in words */
  const jumpRow = page.locator('table.parts tbody tr[data-kind="jump"]').nth(1);
  const wantI = +(await jumpRow.getAttribute('data-i'));
  await jumpRow.locator('td').first().click();
  await settle();
  s = await st();
  const cardJump = await page.locator('.card').innerText(), sayJump = await page.locator('.card .say').first().innerText();
  line(!!s.pick && s.pick.kind === 'jump' && s.pick.i === wantI && s.pick.di === s.di, 'clicking a jump row sets state.pick to that jump', JSON.stringify(s.pick));
  line(/jump/.test(cardJump) && /swings|swing has no direction/.test(cardJump), 'the card states the jump\'s measures', sayJump.slice(0, 170));

  /* dragging across the timeline: a stretch, looped over exactly its rows */
  await page.evaluate(() => { const B = window.BENCH; B.set({ view: B.second(B.sel()) }, 'view'); });
  const tb = await page.locator('.one .timep canvas').boundingBox();
  const y = tb.y + tb.height * 0.5;
  await page.mouse.move(tb.x + tb.width * 0.52, y); await page.mouse.down();
  await page.mouse.move(tb.x + tb.width * 0.66, y, { steps: 6 }); await page.mouse.up();
  await settle();
  s = await st();
  const rangeSlots = await page.evaluate(() => { const B = window.BENCH, d = B.sel(), p = B.state.pick; return p ? [d.slot[p.k0], d.slot[p.k1]] : null; });
  const cardRange = await page.locator('.card').innerText(), sayRange = await page.locator('.card .say').first().innerText();
  line(!!s.pick && s.pick.kind === 'range' && s.pick.k1 > s.pick.k0 && s.loop.s0 === rangeSlots[0] && s.loop.s1 === rangeSlots[1], 'dragging across the timeline isolates a stretch and loops exactly its rows',
    s.pick ? 'rows ' + s.pick.k0 + ' to ' + s.pick.k1 + ', loop ' + s.loop.s0 + ' to ' + s.loop.s1 : 'none');
  line(/rows over \d+ ms/.test(cardRange) && /from the stumps/.test(cardRange), 'the card states the stretch\'s measures', sayRange.slice(0, 170));

  /* a click elsewhere on the timeline moves now and keeps playing */
  const tAt = await page.evaluate(() => { const B = window.BENCH, tl = B.timelineOne, r = tl.canvas.getBoundingClientRect(), ax = tl.rows().find((x) => x.id === 'ax'); return { x: r.left + tl.xOf(-40), y: r.top + ax.y + ax.h / 2, want: -40 }; });
  const before = await st();
  await page.mouse.click(tAt.x, tAt.y);
  const after = await st();
  line(after.playing && Math.abs(after.rel - tAt.want) <= 6 && after.pick && after.pick.kind === 'range', 'a click elsewhere on the timeline moves now and keeps playing',
    'now ' + before.rel + ' to ' + after.rel + ' slots from jump 1 (clicked ' + tAt.want + '), playing ' + after.playing + ', the stretch still isolated');

  /* a double-click on the timeline lets go: the second loops again, now stays where it was */
  await page.mouse.dblclick(tAt.x, tAt.y);
  await settle();
  s = await st();
  const sec = await page.evaluate(() => window.BENCH.second(window.BENCH.sel()));
  line(s.pick === null && s.loop.s0 === sec.s0 && s.loop.s1 === sec.s1 && Math.abs(s.rel - tAt.want) < 60, 'a double-click on the timeline lets go, and the second loops again', 'loop ' + s.loop.s0 + ' to ' + s.loop.s1 + ', now ' + s.rel + ' slots from jump 1');

  /* Escape clears the isolated part */
  await page.locator('table.parts tbody tr[data-kind="jump"]').nth(1).locator('td').first().click();
  await page.mouse.move(5, 5);
  await page.keyboard.press('Escape');
  s = await st();
  line(s.pick === null, 'Escape clears the isolated part');

  /* keys: space plays and pauses; left / right step a sample and pause; j / k go to the next / previous jump */
  await blur();
  const p0 = (await st()).playing; await page.keyboard.press(' '); const p1 = (await st()).playing; await page.keyboard.press(' '); const p2 = (await st()).playing;
  // paused just inside jump 3, k isolates jump 3 and j the jump after it
  await page.evaluate(() => { const B = window.BENCH, J = B.sel().read.jumps.find((j) => j.no === 3); B.toggle(false); B.set({ pos: J.at + 1 }, 'pos'); });
  await page.keyboard.press('k'); const kp = await st();
  await page.keyboard.press('j'); const jp = await st();
  await page.keyboard.press('ArrowRight'); const rp = await st();
  await settle(300); const rp2 = await st();
  line(p0 && !p1 && p2, 'space plays and pauses', 'playing ' + p0 + ', ' + p1 + ', ' + p2);
  line(!!jp.pick && jp.pick.kind === 'jump' && !!kp.pick && jp.pick.i === kp.pick.i + 1 && !rp.playing && rp.pos > jp.pos && rp2.pos === rp.pos,
    'j / k isolate jumps; arrows step samples and pause', 'k: jump i ' + (kp.pick ? kp.pick.i : 'none') + ', j: jump i ' + (jp.pick ? jp.pick.i : 'none') + ', right: ' + jp.rel + ' to ' + rp.rel + ' slots from jump 1, then still at ' + rp2.rel);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.BENCH.toggle(true));

  /* "whole recording" zooms right out */
  await page.click('.one .ov-whole');
  s = await st();
  const whole1 = await page.evaluate(() => { const d = window.BENCH.sel(); return { a: d.slot[0], b: d.slot[d.n - 1] }; });
  line(s.view.s0 <= whole1.a && s.view.s1 >= whole1.b && s.view.s1 - s.view.s0 < (whole1.b - whole1.a) * 1.1, '"whole recording" zooms the timeline right out', 'view ' + Math.round(s.view.s0) + ' to ' + Math.round(s.view.s1) + ', recording ' + whole1.a + ' to ' + whole1.b);
  await page.evaluate(() => { const B = window.BENCH; B.set({ view: B.second(B.sel()) }, 'view'); });

  /* ================================================================ settings, guide, help */
  await page.click('#settings-open');
  await settle();
  const drawer = await page.evaluate(() => {
    const dr = document.getElementById('drawer'), inside = (id) => !!dr.querySelector('#' + id);
    const top = document.querySelector('.top'), topCtl = [...top.querySelectorAll('button, input, select')].filter((e) => e.offsetParent !== null).map((e) => e.getAttribute('aria-label') || e.textContent.trim());
    return {
      open: !dr.hidden, sections: [...dr.querySelectorAll('.dsec')].map((x) => x.getAttribute('aria-label')),
      moved: ['calm', 'brk', 'rule-reset', 'count-jumps', 'layer-tracker', 'layer-sound', 'tags-export', 'tags-import', 'tags-file', 'tag-count', 'opt-two-axes', 'opt-near', 'layout-reset'].filter((id) => !inside(id)),
      links: [...dr.querySelectorAll('.links a')].map((a) => a.dataset.way),
      cautions: /clip clocks are unverified, and the clip filed under delivery 36 shows a different ball/.test(dr.textContent) && /at most one contact per delivery/.test(dr.textContent) && /nothing here is filled in for you/.test(dr.textContent),
      gone: ['[data-pop="rule"]', '[data-pop="others"]', '[data-pop="tags"]', '#start', '#start-hide'].filter((sel) => document.querySelector(sel)), topCtl
    };
  });
  line(drawer.open && drawer.sections.join('|') === 'how it reads|other readers|your tags|view options|layout|other pages' && !drawer.moved.length && drawer.links.join() === 'overview,needle,pitch,hands' && drawer.cautions && !drawer.gone.length,
    'the settings drawer holds the controls that moved, in order, with their cautions', drawer.sections.join(' · ') + (drawer.moved.length ? ' | missing: ' + drawer.moved.join(', ') : '') + (drawer.gone.length ? ' | still on the page: ' + drawer.gone.join(', ') : ''));
  line(drawer.topCtl.length === 5 && drawer.topCtl.includes('settings') && drawer.topCtl.includes('a short guide'), 'the top bar holds the three views, "?" and "settings"', drawer.topCtl.join(', '));
  /* the rule: 914 at the default, a different count after a slider moves, 914 again after */
  const count = () => page.locator('#count-jumps').innerText();
  const c0 = await count(), f0 = await page.locator('#count-first').innerText();
  await page.focus('#calm'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const c1 = await count(), calm1 = await page.evaluate(() => window.BENCH.rule.calm);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  const c2 = await count(), calm2 = await page.evaluate(() => window.BENCH.rule.calm);
  line(c0 === '914', 'the rule counts 914 jumps at calm 0.10, break 0.30', c0 + ' jumps; jump 1 found in ' + f0 + ' deliveries');
  line(c1 !== c0 && c2 === '914' && Math.abs(calm2 - 0.10) < 1e-9, 'moving the calm slider changes the count, and putting it back restores it', 'calm ' + calm1.toFixed(2) + ': ' + c1 + ' jumps; calm ' + calm2.toFixed(2) + ': ' + c2);
  /* view options live in B.state.opts, and say so with why = 'opts' */
  await page.evaluate(() => { window.__whys = []; window.BENCH.on((s, why) => window.__whys.push(why)); });
  await page.click('#opt-two-axes');
  await page.fill('#opt-near', '3.1'); await page.locator('#opt-near').dispatchEvent('change');
  const o1 = (await st()).opts, whys = await page.evaluate(() => window.__whys.filter((w) => w === 'opts').length);
  await page.click('#opt-two-axes'); await page.fill('#opt-near', '2.6'); await page.locator('#opt-near').dispatchEvent('change');
  const o2 = (await st()).opts;
  line(o1.twoAxes === true && o1.near === 3.1 && whys >= 2 && o2.twoAxes === false && o2.near === 2.6, 'view options in the drawer set state.opts (why = \'opts\')', JSON.stringify(o1) + ' then ' + JSON.stringify(o2));
  await page.keyboard.press('Escape');
  await settle();
  const drawerClosed = await page.locator('#drawer').isHidden();
  if (!drawerClosed) await page.keyboard.press('Escape');
  line(drawerClosed || await page.locator('#drawer').isHidden(), 'Escape closes the drawer');

  /* the guide: the start-here line, moved here, and the keys */
  await page.click('[data-pop="guide"]');
  const guide = await page.evaluate(() => { const g = document.getElementById('pop-guide'); return { open: !g.hidden, start: g.querySelector('.start-line').textContent, keys: [...g.querySelectorAll('.keys dt')].map((d) => d.textContent) }; });
  await page.keyboard.press('Escape');
  const guideClosed = await page.locator('#pop-guide').isHidden();
  line(guide.open && guide.start === 'start here: pick a delivery · press j to step through its jumps · tag what you can tell · hold two against each other in view 2 · look across all of them in view 3' && ['space', 'left / right', 'j / k', 't', 'Escape'].every((k) => guide.keys.includes(k)) && guideClosed,
    'the "?" guide holds the start-here line and the keys; Escape closes it', guide.keys.join(', '));

  /* help: a "?" on each window opens 4 to 6 lines saying how to read it; Escape closes it */
  const helps = await page.evaluate(() => [...document.querySelectorAll('.side button.help, .view[data-mode="one"] button.help')].map((b) => b.getAttribute('aria-label')));
  const said = {};
  for (let i = 0; i < helps.length; i++) {
    await page.locator('.side button.help, .view[data-mode="one"] button.help').nth(i).click();
    said[helps[i]] = await page.evaluate(() => { const p = document.querySelector('.help-pop'); return p.hidden ? null : [...p.querySelectorAll('li')].map((li) => li.textContent); });
    await page.keyboard.press('Escape');
  }
  const helpClosed = await page.evaluate(() => document.querySelector('.help-pop').hidden);
  const counts = Object.values(said).map((l) => (l ? l.length : 0));
  const box = (said['how to read the box'] || []).join(' '), tlh = (said['how to read the timeline'] || []).join(' '), parts = (said['how to read parts'] || []).join(' ');
  line(helps.length === 5 && counts.every((n) => n >= 4 && n <= 6) && helpClosed, 'each window has a "?" that opens 4 to 6 lines, and Escape closes it', helps.map((h, i) => h.replace('how to read ', '') + ' ' + counts[i]).join(', '));
  line(/a disc is one distinct reading/.test(box) && /bigger disc/.test(box) && /square frame/.test(box) && /beyond/.test(box) && /dotted line/.test(box) && /1 g/.test(box) && /shadow/.test(box) && /bright is the isolated part, dim is the rest/.test(box),
    'the box\'s help explains its marks', 'discs, frames, dotted lines, the 1 g ring, the shadow, bright and dim');
  line(/never crosses a lost slot/.test(tlh) && ['parts', 'tags', 'ax', 'size', 'step', 'marks', 'sound', 'loop'].every((w) => tlh.includes(w)) && /a hold is/.test(parts) && /a jump is/.test(parts) && /how it reads/.test(parts),
    'the timeline\'s help names every lane, the tags on markers, the loop and the lost-slot rule; the parts help defines hold and jump and names the rule');

  /* the way to the video: the stage's title line links to the project's explorer for the delivery on show */
  await blur();
  const link = async () => page.evaluate(() => { const a = document.querySelector('.one .explorer'), B = window.BENCH; return { href: a.href, target: a.target, title: a.title, want: B.explorerUrl(B.sel()), id: B.sel().id }; });
  const l1 = await link(); await page.keyboard.press('ArrowDown'); const l2 = await link(); await page.keyboard.press('ArrowUp');
  line(l1.href === 'https://bobbyj0nes.github.io/ARC_vis1/#/lbw/' + l1.id && l1.href === l1.want && l1.target === '_blank' && /needs the network/.test(l1.title) && /unverified/.test(l1.title) && l2.href.endsWith('#/lbw/' + l2.id) && l2.id !== l1.id,
    '"watch in the explorer" opens this delivery in a new tab', l1.href + ', then ' + l2.href);

  /* ================================================================ dividers and filling */
  const sizesOf = (key) => page.evaluate((key) => window.BENCH.splitOf(key).sizes(), key);
  const defaultsOf = (key) => page.evaluate((key) => window.BENCH.splitOf(key).defaults(), key);
  const g1 = '.one > .gutter >> nth=0', gLower = '.one .lower > .gutter';
  const stage0 = await rect('.one .stagep'), rows0 = await sizesOf('one.rows');
  await dragBy(g1, 0, 60);
  const stage1 = await rect('.one .stagep'), rows1 = await sizesOf('one.rows');
  await dragBy(gLower, -80, 0);
  const card1 = await rect('.one .cardp'), lower1 = await sizesOf('one.lower');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}'));
  line(Math.abs(stage1.h - stage0.h - 60) <= 2 && rows1[0] > rows0[0] && card1.w < 560 && kept['one.rows'] && kept['one.lower'], 'dragging a divider resizes the windows and the sizes are stored',
    'stage ' + Math.round(stage0.h) + ' to ' + Math.round(stage1.h) + ' px; card ' + Math.round(card1.w) + ' px wide; stored keys: ' + Object.keys(kept).join(', '));
  // a drag far past the end stops at the neighbour's minimum
  await dragBy(g1, 0, 900, 12);
  const tlMin = await rect('.one .timep');
  await dragBy(g1, 0, -900, 12);
  const stageMin = await rect('.one .stagep');
  line(tlMin.h >= 103 && tlMin.h <= 106 && stageMin.h >= 149 && stageMin.h <= 152, 'a dragged divider stops at each window\'s minimum', 'timeline ' + Math.round(tlMin.h) + ' px (min 104), stage ' + Math.round(stageMin.h) + ' px (min 150)');
  await dragBy(g1, 0, stage1.h - stageMin.h);        // back to about where the first drag left it
  const rowsKept = await sizesOf('one.rows'), stageKept = await rect('.one .stagep');

  /* filling: double-click the stage's title, then Escape; double-click twice */
  const viewR = await rect('.view[data-mode="one"]');
  await page.dblclick('.one .stagep .who');
  await settle(300);
  const filled = await rect('.one .stagep'), filledClass = await page.evaluate(() => document.querySelector('.one .stagep').classList.contains('filled'));
  if (shots) { await page.mouse.move(5, 5); await page.screenshot({ path: path.join(shots, 'v2_one_filled_box.png') }); }
  await page.keyboard.press('Escape');
  await settle();
  const back = await rect('.one .stagep');
  await page.dblclick('.one .timep h2'); await settle();
  const tlFilled = await rect('.one .timep');
  await page.dblclick('.one .timep h2'); await settle();
  const tlBack = await rect('.one .timep');
  const near = (a, b) => Math.abs(a.l - b.l) < 1.5 && Math.abs(a.t - b.t) < 1.5 && Math.abs(a.w - b.w) < 1.5 && Math.abs(a.h - b.h) < 1.5;
  line(filledClass && near(filled, viewR) && near(back, stageKept) && near(tlFilled, viewR) && !near(tlBack, viewR), 'a window fills the view on a double-click of its title and goes back on Escape or a second double-click',
    'view ' + Math.round(viewR.w) + ' x ' + Math.round(viewR.h) + '; stage filled ' + Math.round(filled.w) + ' x ' + Math.round(filled.h) + ', back to ' + Math.round(back.w) + ' x ' + Math.round(back.h) + '; timeline filled ' + Math.round(tlFilled.w) + ' x ' + Math.round(tlFilled.h) + ', back to ' + Math.round(tlBack.h) + ' high');

  /* the list folds to a rail when its divider goes far left, and a click on the rail opens it */
  const side0 = await rect('.side');
  await dragBy('#body > .gutter', -240, 0, 10);
  const side1 = await rect('.side'), folded = await page.evaluate(() => document.querySelector('.side').classList.contains('folded'));
  await page.click('#list-unfold');
  await settle();
  const side2 = await rect('.side');
  line(folded && side1.w <= 32 && Math.abs(side2.w - side0.w) < 2, 'the list folds to a thin rail, and the rail opens it again', Math.round(side0.w) + ' px, folded ' + Math.round(side1.w) + ' px, opened ' + Math.round(side2.w) + ' px');

  /* ================================================================ a tag: set from the card, kept, shown, then removed */
  const at2b = await partAt('jump', j2.i);            // the windows have moved since
  await page.mouse.click(at2b.x, at2b.y);
  await settle();
  await page.click('.card .tagc button[data-what="pad"]');
  await settle();
  const tagged = await page.evaluate(() => {
    const B = window.BENCH, d = B.sel(), J = B.partOf(B.state.pick);
    return { count: B.tags.count(), tag: B.tags.get(d, J), stored: localStorage.getItem('arc.bench.tags.v1'), swatch: !!document.querySelector('#list li[data-di="' + B.state.di + '"] .swatch'), row: !!document.querySelector('table.parts tr[data-kind="jump"][data-i="' + J.i + '"] .swatch'), i: J.i };
  });
  await settle(100);
  const marker = await partAt('jump', tagged.i);
  line(tagged.count === 1 && tagged.tag && tagged.tag.what === 'pad' && /"pad"/.test(tagged.stored || ''), 'setting a tag from the card stores it', JSON.stringify(tagged.tag));
  line(tagged.swatch && tagged.row && marker && marker.tag === 'pad', 'the tag shows in the list, in the parts row, and on the jump\'s marker on the timeline', 'list swatch ' + tagged.swatch + ', row swatch ' + tagged.row + ', marker tag ' + (marker && marker.tag));

  /* ================================================================ after a reload */
  await page.reload();
  await ready();
  await settle(300);
  const afterR = await page.evaluate(() => {
    const B = window.BENCH, all = B.tags.all(), at = all[0] && B.tags.find(all[0]);
    const out = JSON.parse(B.tags.export());
    return { count: all.length, found: !!at, swatch: at ? !!document.querySelector('#list li[data-di="' + at.di + '"] .swatch') : false, exported: out.tags, kind: out.kind, hint: !!document.querySelector('.one .stage-hint'), rows: B.splitOf('one.rows').sizes() };
  });
  line(afterR.count === 1 && afterR.found && afterR.swatch, 'the tag survives a reload', afterR.count + ' tag, swatch in the list: ' + afterR.swatch);
  line(afterR.kind === 'arc.bench.tags' && afterR.exported.length === 1 && afterR.exported[0].what === 'pad', 'B.tags.export() yields JSON holding it', JSON.stringify(afterR.exported[0]));
  line(!afterR.hint, 'the hint does not come back after a reload');
  line(afterR.rows.every((v, i) => Math.abs(v - rowsKept[i]) < 1e-6), 'divider sizes survive a reload', afterR.rows.map((v) => v.toFixed(3)).join(' / '));
  await page.dblclick(g1);
  await settle();
  const rowsReset = await sizesOf('one.rows'), rowsDef = await defaultsOf('one.rows'), keptAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}'));
  line(rowsReset.every((v, i) => Math.abs(v - rowsDef[i]) < 1e-9) && !keptAfter['one.rows'], 'a double-click on a divider puts its split back to the defaults', rowsReset.map((v) => v.toFixed(2)).join(' / '));
  await page.click('#settings-open'); await page.click('#layout-reset'); await page.keyboard.press('Escape');
  const lowerReset = await sizesOf('one.lower'), lowerDef = await defaultsOf('one.lower');
  line(lowerReset.every((v, i) => Math.abs(v - lowerDef[i]) < 1e-9), '"reset the layout" in settings puts every split back', 'card and table ' + lowerReset.map((v) => v.toFixed(2)).join(' / '));
  const cleared = await page.evaluate(() => {
    const B = window.BENCH;
    for (const rec of B.tags.all()) { const at = B.tags.find(rec); if (at) B.tags.set(B.list[at.di], at.jump, null); }
    const o = JSON.parse(localStorage.getItem('arc.bench.tags.v1') || '{"tags":{}}');
    return { count: B.tags.count(), stored: Object.keys(o.tags || {}).length, swatches: document.querySelectorAll('#list .swatch, table.parts .swatch').length };
  });
  line(cleared.count === 0 && cleared.stored === 0 && cleared.swatches === 0, 'the test tag is removed again', cleared.count + ' tags left, ' + cleared.stored + ' stored, ' + cleared.swatches + ' swatches');

  /* ================================================================ the list: filters (with chips), sort, keys */
  const visible = () => page.evaluate(() => [...document.querySelectorAll('#list li[data-di]')].map((li) => window.BENCH.list[+li.dataset.di].id));
  const chipTexts = () => page.evaluate(() => [...document.querySelectorAll('#filter-chips .fchip')].map((c) => c.textContent));
  const all = await visible();
  await page.click('#filter-open');
  await page.click('.filters .seg[data-key="session"] button[data-value="pad"]'); const pad = await visible();
  await page.click('.filters .seg[data-key="session"] button[data-value="batpad"]'); const batpad = await visible();
  await page.click('.filters .seg[data-key="session"] button[data-value="all"]');
  await page.click('#filter-noted'); const noted = await visible(); await page.click('#filter-noted');
  await page.click('.filters .seg[data-key="tagged"] button[data-value="yes"]'); const tyes = await visible();
  await page.click('.filters .seg[data-key="tagged"] button[data-value="any"]');
  line(all.length === 68 && pad.length === 33 && batpad.length === 35 && noted.join() === '36,38,39,40' && tyes.length === 0, 'filters change the visible rows', 'all ' + all.length + ', pad ' + pad.length + ', batpad ' + batpad.length + ', with a coach note ' + noted.join(' ') + ', tagged ' + tyes.length);
  await page.click('.filters .seg[data-key="session"] button[data-value="pad"]'); await page.click('#filter-noted');
  const chips1 = await chipTexts(), withBoth = await visible(), head1 = await page.locator('#list-count').innerText();
  await page.keyboard.press('Escape');
  await page.locator('#filter-chips .fchip').first().click(); await settle(); const chips2 = await chipTexts(), oneLeft = await visible();
  await page.locator('#filter-chips .fchip').first().click(); await settle(); const chips3 = await chipTexts(), none = await visible();
  line(chips1.length === 2 && withBoth.join() === '36' && /1 of 68/.test(head1) && chips2.length === 1 && oneLeft.join() === '36,38,39,40' && !chips3.length && none.length === 68,
    'filters in force show as chips, and a click on a chip removes that filter', chips1.join(' + ') + ' (' + withBoth.join() + ', header "' + head1 + '"), then ' + chips2.join() + ' (' + oneLeft.length + '), then none (' + none.length + ')');
  await page.selectOption('#list-sort', 'speed'); const bySpeed = await visible();
  await page.selectOption('#list-sort', 'gap'); const byGap = await visible();
  await page.selectOption('#list-sort', 'jumps'); const byJumps = await visible();
  await page.selectOption('#list-sort', 'number');
  const speeds = await page.evaluate((ids) => ids.map((id) => window.BENCH.list.find((d) => d.id === id).speed), bySpeed);
  const fastestFirst = speeds.every((v, i) => i === 0 || v == null || speeds[i - 1] == null || v <= speeds[i - 1]);
  line(bySpeed.join() !== all.join() && byGap.join() !== all.join() && byJumps.join() !== all.join() && fastestFirst, 'the sort menu changes the order', 'speed starts ' + bySpeed.slice(0, 4).join(' ') + ', gap starts ' + byGap.slice(0, 4).join(' ') + ', jumps starts ' + byJumps.slice(0, 4).join(' '));

  /* the speed band: two boxes in the filter, empty = no limit, held in filter.speed; B.listPasses is the list's own test */
  const band = () => page.evaluate(() => {
    const B = window.BENCH, vis = [...document.querySelectorAll('#list li[data-di]')].map((li) => +li.dataset.di);
    const passing = B.list.map((d, i) => i).filter((i) => B.listPasses(B.list[i]));
    return { speed: B.state.filter.speed, n: vis.length, speeds: vis.map((i) => B.list[i].speed), same: passing.length === vis.length && passing.every((i) => vis.includes(i)) && B.listVisible().length === vis.length, chip: [...document.querySelectorAll('#filter-chips .fchip')].map((c) => c.textContent).join() };
  });
  await page.click('#filter-open');
  await page.fill('#speed-lo', '50'); const b1 = await band();
  await page.fill('#speed-hi', '53'); const b2 = await band();
  await page.fill('#speed-lo', ''); await page.fill('#speed-hi', ''); const b3 = await band();
  line(b1.speed.lo === 50 && b1.speed.hi === null && b1.speeds.every((v) => v >= 50) && b1.same && b2.speeds.every((v) => v >= 50 && v <= 53) && b2.same && /50 to 53 mph/.test(b2.chip) && b3.n === 68 && b3.speed.lo === null && b3.speed.hi === null,
    'the speed band filters the list, and B.listPasses agrees with it', 'from 50: ' + b1.n + ' rows; 50 to 53: ' + b2.n + ' (chip "' + b2.chip + '"); cleared: ' + b3.n);
  await page.keyboard.press('Escape');
  await blur();

  /* up / down move through the visible rows */
  const d0 = (await st()).id; await page.keyboard.press('ArrowDown'); const d1 = (await st()).id; await page.keyboard.press('ArrowUp'); const d2 = (await st()).id;
  line(d1 !== d0 && d2 === d0, 'up / down move through the deliveries', d0 + ' to ' + d1 + ' to ' + d2);

  /* keys 1 2 3 switch modes; the other views still load and work */
  const modeSays = async (mode) => page.evaluate((m) => {
    const el = document.querySelector('.view[data-mode="' + m + '"]');
    return { shown: !el.hidden, unbuilt: !!el.querySelector('.unbuilt'), registered: !!window.BENCH.views[m], h: Math.round(el.getBoundingClientRect().height) };
  }, mode);
  await page.keyboard.press('2'); const m2 = await st(), v2 = await modeSays('two');
  await page.keyboard.press('3'); const m3 = await st(), v3 = await modeSays('all');
  await page.keyboard.press('1'); const m1 = await st(), v1 = await modeSays('one');
  line(m2.mode === 'two' && v2.shown && m3.mode === 'all' && v3.shown && m1.mode === 'one' && v1.shown && v2.h > 300 && v3.h > 300, 'keys 1 2 3 switch modes', 'two then all then one; views two and three ' + v2.h + ' and ' + v3.h + ' px high');
  for (const [name, v] of [['two', v2], ['all', v3]]) {
    if (v.registered) line(null, 'mode ' + name + ' has a registered view', 'built by its worker');
    else line(v.unbuilt, 'mode ' + name + ' says "not built yet"');
  }
  const backLoop = await st(), secNow = await page.evaluate(() => window.BENCH.second(window.BENCH.sel()));
  line(backLoop.loop.s0 === secNow.s0 && backLoop.loop.s1 === secNow.s1, 'coming back to view one, its own loop is set again', 'loop ' + backLoop.loop.s0 + ' to ' + backLoop.loop.s1);

  /* clips say what they are: { di, at, label, kind, i } (a range carries k0, k1 and i null).
     A / B on a list row show only under the pointer, and only in view two */
  const abOne = await page.evaluate(() => document.querySelectorAll('#list .ab').length);
  await page.keyboard.press('2');
  const abTwo = await page.evaluate(() => { const b = document.querySelector('#list li[data-di="33"] .ab'); return { n: document.querySelectorAll('#list .ab').length, opacity: b ? getComputedStyle(b).opacity : null }; });
  await page.locator('#list li[data-di="33"]').hover();
  await settle(200);
  const abHover = await page.evaluate(() => getComputedStyle(document.querySelector('#list li[data-di="33"] .ab')).opacity);
  await page.locator('#list li[data-di="33"] .ab[data-ab="a"]').click();
  const ca = await page.evaluate(() => { const B = window.BENCH, s = B.state, d = B.list[33], J = d.read.jumps[d.read.first]; return { clip: s.a, want: { i: J.i, at: J.at } }; });
  line(abOne === 0 && abTwo.n === 136 && abTwo.opacity === '0' && abHover === '1', 'A / B show on a list row only under the pointer, and only in view two', 'view one: ' + abOne + ' buttons; view two: ' + abTwo.n + ', opacity ' + abTwo.opacity + ', under the pointer ' + abHover);
  await page.keyboard.press('1');
  const tb2 = await page.locator('.one .timep canvas').boundingBox();
  await page.mouse.move(tb2.x + tb2.width * 0.52, tb2.y + tb2.height * 0.5); await page.mouse.down();
  await page.mouse.move(tb2.x + tb2.width * 0.62, tb2.y + tb2.height * 0.5, { steps: 5 }); await page.mouse.up();
  await page.click('.card .acts button:has-text("set as B")');
  await page.locator('table.parts tbody tr[data-kind="hold"]').nth(1).locator('td').first().click();
  await page.click('.card .acts button:has-text("set as A")');
  const cb = await page.evaluate(() => { const s = window.BENCH.state; return { a: s.a, b: s.b, holdI: s.pick.i, sent: document.querySelector('.card [data-q="sent"]').textContent }; });
  line(ca.clip && ca.clip.kind === 'jump' && ca.clip.i === ca.want.i && ca.clip.at === ca.want.at && cb.b.kind === 'range' && cb.b.i === null && Number.isInteger(cb.b.k0) && cb.b.k1 > cb.b.k0 && cb.a.kind === 'hold' && cb.a.i === cb.holdI,
    'clips from the list, the card and a brushed stretch say their kind and index', 'list A: ' + JSON.stringify(ca.clip) + ' | card B: ' + cb.b.kind + ' rows ' + cb.b.k0 + ' to ' + cb.b.k1 + ', i ' + cb.b.i + ' | card A: hold i ' + cb.a.i + ' | "' + cb.sent + '"');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.BENCH.set({ a: null, b: null }, 'a'));

  /* the timeline for view two: lanes exactly as listed, each naming its clip; relative heights; stamps never dropped */
  const tl = await page.evaluate(() => new Promise((done) => {
    const B = window.BENCH, host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:420px;z-index:-1;';
    document.body.append(host);
    const a = B.list.findIndex((d) => d.id === 38), b = B.list.findIndex((d) => d.id === 5);
    const Ja = B.list[a].read.jumps[B.list[a].read.first + 1], Jb = B.list[b].read.jumps[B.list[b].read.first];
    const t = B.Timeline(host, { lanes: [B.lane('parts', { of: 'a' }), B.lane('parts', { of: 'b' }), B.lane('size', { of: 'both', weight: 3 }), B.lane('step', { of: 'both' }), B.lane('tracker', { of: 'b', show: () => true, px: 16, min: 16 })] });
    t.set({ tracks: [{ d: B.list[a], anchor: Ja.at, ink: 'a', label: 'A' }, { d: B.list[b], anchor: Jb.at, ink: 'b', label: 'B' }], t0: -30, t1: 80, now: 0, loop: [-12, 30] });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const rows = t.rows(), stamps = t.stamps(), one = B.timelineOne.rows(), oneStamps = B.timelineOne.stamps();
      host.remove();
      done({ rows, stamps, one: one.map((r) => r.id).join(' '), oneStamps });
    }));
  }));
  const order = tl.rows.map((r) => r.id + (r.ti < 0 ? '(both)' : r.ti === 0 ? '(a)' : '(b)')).join(' ');
  const size = tl.rows.find((r) => r.id === 'size'), step = tl.rows.find((r) => r.id === 'step');
  line(order === 'parts(a) parts(b) size(both) step(both) tracker(b)', 'lanes are drawn in the order listed, each naming its clip, with no axis lanes', order);
  line(Math.abs(size.h / step.h - 3 / 1.4) < 0.02, 'a lane\'s weight sets its relative height', 'size ' + size.h.toFixed(1) + ' px with weight 3, step ' + step.h.toFixed(1) + ' px with weight 1.4');
  const wantStamps = ['parts', 'parts', 'tracker'], gotStamps = tl.stamps.map((x) => x.id);
  line(wantStamps.every((id, i) => gotStamps[i] === id) && tl.stamps.length === 3 && tl.stamps[2].where === 'right end', 'a stamp with no room beside its name moves to the lane\'s right end', tl.stamps.map((x) => x.id + ' ' + x.text + ': ' + x.where).join(', '));
  line(tl.one === 'parts ax ay az size step' && tl.oneStamps.length === 1 && tl.oneStamps[0].id === 'parts', 'view one\'s timeline has no tags lane: parts, then the recorded lanes', tl.one + ' | stamps ' + tl.oneStamps.map((x) => x.id + ' ' + x.where).join(', '));

  /* ================================================================ a small window */
  await page.setViewportSize({ width: 1366, height: 700 });
  await page.evaluate(() => { const B = window.BENCH, di = B.list.findIndex((d) => d.id === 38), d = B.list[di]; B.choose(di); B.set({ pick: B.pickOf(di, 'jump', d.read.jumps.find((j) => j.no === 2).i) }, 'pick'); });
  await page.mouse.move(5, 5);
  await settle(500);
  const fitCheck = () => page.evaluate(() => {
    const sels = ['.top', '.side', '.one .stagep', '.one .timep', '.one .placep', '.one .cardp', '.one .partsp'];
    const boxes = sels.map((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { sel, l: r.left, t: r.top, r: r.right, b: r.bottom, h: r.height }; });
    const outside = boxes.filter((b) => b.l < 0 || b.t < 0 || b.r > innerWidth + 0.5 || b.b > innerHeight + 0.5).map((b) => b.sel);
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) overlaps.push(a.sel + ' / ' + b.sel);
    }
    const wide = ['.top', '.side-head', '.one .stagep .ov-top', '.one .cardp .phead', '.one .partsp .phead'].filter((sel) => { const e = document.querySelector(sel); return e.scrollWidth > e.clientWidth + 1; });
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight, outside, overlaps, wide, heights: boxes.slice(2).map((b) => Math.round(b.h)) };
  });
  const fit = await fitCheck(), seenSmall = await page.evaluate(controlsSeen);
  line(fit.sw <= fit.iw && fit.sh <= fit.ih && !fit.outside.length && !fit.overlaps.length && !fit.wide.length && seenSmall.stage === 3, 'at 1366 x 700 nothing overflows, no windows overlap, and the stage keeps its three controls',
    'page ' + fit.sw + ' x ' + fit.sh + ' in ' + fit.iw + ' x ' + fit.ih + '; windows ' + fit.heights.join(' / ') + ' px high' + (fit.outside.length ? ' | outside: ' + fit.outside.join(', ') : '') + (fit.overlaps.length ? ' | overlap: ' + fit.overlaps.join(', ') : '') + (fit.wide.length ? ' | too wide: ' + fit.wide.join(', ') : ''));
  if (shots) await page.screenshot({ path: path.join(shots, 'v2_one_small_window.png') });
  // the stage pulled as low as it goes: the timeline stops at its minimum and everything still fits
  await dragBy(g1, 0, 600, 10);
  const fitLow = await fitCheck();
  await page.dblclick(g1);
  line(fitLow.sw <= fitLow.iw && fitLow.sh <= fitLow.ih && !fitLow.outside.length && !fitLow.overlaps.length && fitLow.heights[1] >= 103, 'at 1366 x 700, with a divider dragged to its end, everything still fits',
    'windows ' + fitLow.heights.join(' / ') + ' px high' + (fitLow.outside.length ? ' | outside: ' + fitLow.outside.join(', ') : '') + (fitLow.overlaps.length ? ' | overlap: ' + fitLow.overlaps.join(', ') : ''));
  await page.setViewportSize({ width: 1680, height: 960 });
  await page.evaluate(() => window.BENCH.set({ pick: null }, 'pick'));
  if (shots) line(null, 'pictures saved', shots);

  const leftTags = await page.evaluate(() => window.BENCH.tags.count());
  line(errors.length === 0 && leftTags === 0, 'no script errors during the run, and no tags left behind', (errors.length ? errors.join(' | ') : 'none') + '; ' + leftTags + ' tags');
  await browser.close();
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

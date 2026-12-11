// written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 11.12.26 (v2: 11.12.26). not Bobby's code.
// two ~ drive view two (side by side, v2) from disk in a headless browser and print one line per check (PASS / FAIL / NOTE).
// it loads the page by file:// URL, uses the view's own controls (the title menus, the swap button, the switch, the
// timeline's markers, wheel and double-click, the dividers, keys), reads the numbers back from the page and from
// d.read, and leaves no tags behind.
// run: node bench/tests/two.cjs [--shots <folder>]   (with --shots it also saves the four review pictures)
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

/* the controls a person can see (as smoke.cjs counts them): buttons, inputs, selects with a box inside the window, not
   hidden, not see-through, not scrolled out of a box that clips them. runs in the page */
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
  const stage = ctl(document.querySelector('.two .tw-stage'));
  return { stage: stage.length, stageNames: stage.map(name), view: ctl(document.querySelector('.view[data-mode="two"]')).length };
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
  const settle = (ms = 200) => page.waitForTimeout(ms);
  const blur = () => page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  const diOf = (id) => page.evaluate((id) => window.BENCH.list.findIndex((d) => d.id === id), id);
  const jumpI = (di, no) => page.evaluate(([di, no]) => { const J = window.BENCH.list[di].read.jumps.find((j) => j.no === no); return J ? J.i : -1; }, [di, no]);
  // put a jump into a side directly (setting up, not a check)
  const put = (side, id, no) => page.evaluate(([side, id, no]) => {
    const B = window.BENCH, di = B.list.findIndex((d) => d.id === id), J = B.list[di].read.jumps.find((j) => j.no === no);
    B.set({ [side]: B.clipOf(B.pickOf(di, 'jump', J.i)) }, side);
  }, [side, id, no]);
  // what each side holds, from the state
  const sides = () => page.evaluate(() => {
    const B = window.BENCH, one = (c) => {
      if (!c) return null;
      const d = B.list[c.di], J = c.kind === 'jump' && c.i != null ? d.read.jumps[c.i] : null;
      return { di: c.di, id: d.id, no: J ? J.no : null, i: J ? J.i : null, kind: c.kind, session: d.session, speed: d.speed };
    };
    const s = B.state;
    return { a: one(s.a), b: one(s.b), mode: s.mode, win: s.win, loop: s.loop, pos: s.pos, pick: s.pick, pace: s.pace, playing: s.playing };
  });
  const cellText = (m, side) => page.locator('.tw-table tr[data-m="' + m + '"] td[data-side="' + side + '"]').innerText();
  // pause with now at slot p from the moments (the boxes draw what is reached up to now, so ink counts need a fixed now)
  const holdAt = async (p) => { await page.evaluate((p) => { const B = window.BENCH; B.toggle(false); B.set({ pos: p }, 'pos'); }, p); await settle(250); };
  const play = () => page.evaluate(() => window.BENCH.toggle(true));
  const rect = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
  const sizesOf = (key) => page.evaluate((key) => { const s = window.BENCH.splitOf(key); return s ? s.sizes() : null; }, key);
  const dragBy = async (sel, dx, dy, steps = 8) => {
    const g = await page.locator(sel).boundingBox();
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps }); await page.mouse.up();
    await settle();
  };
  // how many pixels of a canvas lie near an ink, and how many differ from the chart surface at all
  const inkCount = (sel, hex) => page.evaluate(([sel, hex]) => {
    const c = document.querySelector(sel);
    if (!c || !c.width || !c.height) return { near: 0, drawn: 0 };
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = parseInt(hex.slice(1), 16);
    const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    let near = 0, drawn = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (Math.abs(px[i] - 11) + Math.abs(px[i + 1] - 16) + Math.abs(px[i + 2] - 13) > 24) drawn++;
      if (Math.abs(px[i] - r) + Math.abs(px[i + 1] - g) + Math.abs(px[i + 2] - b) < 60) near++;
    }
    return { near, drawn };
  }, [sel, hex]);
  const timelineSum = () => page.evaluate(() => {
    const c = window.BENCH.timelineTwo.canvas, px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h = 0;
    for (let i = 0; i < px.length; i += 4) h = (h * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) >>> 0;
    return h;
  });
  const lanesNow = () => page.evaluate(() => window.BENCH.timelineTwo.rows().map((r) => ({ id: r.id, ti: r.ti, y: r.y, h: Math.round(r.h) })));
  const order = (rows) => rows.map((r) => r.id + (r.ti >= 0 ? ':' + 'AB'[r.ti] : ':both')).join(' ');
  // seconds from now reaching the loop's first slot (after a wrap) to reaching its last; null if no pass is seen in 16 s
  const timePass = () => page.evaluate(() => new Promise((done) => {
    const B = window.BENCH, L = B.state.loop;
    let t0 = null;
    const off = B.on((s, why) => {
      if (why !== 'pos') return;
      if (s.pos === L.s0) t0 = performance.now();
      else if (s.pos === L.s1 && t0 !== null) { off(); done({ took: (performance.now() - t0) / 1000, want: B.passSeconds(), span: L.s1 - L.s0 }); }
    });
    setTimeout(() => { off(); done(null); }, 16000);
  }));
  // every 'pos' heard for `ms`: now, and where each needle was put (its slot less its moment, and the row it was given)
  const watchSync = (ms) => page.evaluate((ms) => new Promise((done) => {
    const B = window.BENCH, N = window.NEEDLE, seen = [];
    const off = B.on((s, why) => {
      if (why !== 'pos') return;
      const n = B.views.two.needles(), row = (side) => N.rowAt(B.list[B.state[side].di], n[side].at + s.pos);
      seen.push({ p: s.pos, np: n.pos, ra: n.a.slot - n.a.at, rb: n.b.slot - n.b.at, ka: n.a.k === row('a'), kb: n.b.k === row('b') });
    });
    setTimeout(() => { off(); done({ seen, loop: B.state.loop }); }, ms);
  }), ms);
  // the view fits its window: no page scroll; its windows inside it and apart; nothing wider than its box
  const fits = () => page.evaluate(() => {
    const view = document.querySelector('.view[data-mode="two"]'), vr = view.getBoundingClientRect();
    const wins = [...document.querySelectorAll('.two > .panel, .two > .tw-lower > .panel')].map((e) => { const r = e.getBoundingClientRect(); return { sel: e.getAttribute('aria-label'), l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const outside = wins.filter((p) => p.l < vr.left - 0.5 || p.r > vr.right + 0.5 || p.t < vr.top - 0.5 || p.b > vr.bottom + 0.5).map((p) => p.sel);
    const overlaps = [];
    for (let i = 0; i < wins.length; i++) for (let j = i + 1; j < wins.length; j++) {
      const a = wins[i], b = wins[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) overlaps.push(a.sel + ' / ' + b.sel);
    }
    const spill = [...document.querySelectorAll('.two .panel, .two .table-wrap, .two .tw-title, .two .phead, .two .tw-says')].filter((e) => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map((e) => e.className + ' ' + e.scrollWidth + ' > ' + e.clientWidth);
    // the stage's own words and controls never sit on each other
    const parts = ['pick-a', 'chip-a', 'note-a', 'swap', 'pick-b', 'chip-b', 'note-b', 'match', 'help-stage', 'read-a', 'read-b', 'playhost', 'matchsay']
      .map((k) => ({ k, e: document.querySelector('.two [data-q="' + k + '"]') }))
      .filter((p) => p.e && p.e.offsetParent !== null && !p.e.hidden && p.e.getBoundingClientRect().width > 0)
      .map((p) => { const r = p.e.getBoundingClientRect(); return { k: p.k, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const clash = [];
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) clash.push(a.k + ' / ' + b.k);
    }
    const heights = wins.map((w) => Math.round(w.b - w.t));
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight, outside, overlaps, spill, clash, heights };
  });
  const fitOk = (f) => f.sw <= f.iw && f.sh <= f.ih && !f.outside.length && !f.overlaps.length && !f.spill.length && !f.clash.length;
  const fitSay = (f) => 'page ' + f.sw + ' x ' + f.sh + ' in ' + f.iw + ' x ' + f.ih + '; windows ' + f.heights.join(' / ') + ' px high' +
    (f.outside.length ? ' | outside: ' + f.outside.join(', ') : '') + (f.overlaps.length ? ' | overlap: ' + f.overlaps.join(', ') : '') +
    (f.spill.length ? ' | spills: ' + f.spill.join(', ') : '') + (f.clash.length ? ' | on top of each other: ' + f.clash.join(', ') : '');
  const menuSays = () => page.evaluate(() => {
    const m = document.querySelector('.tw-menu');
    return {
      open: !!m && !m.hidden,
      groups: m ? [...m.querySelectorAll('.tw-mgroup')].map((g) => g.querySelector('.tw-mtitle').textContent) : [],
      near: m ? [...m.querySelectorAll('[data-group="near"] .tw-mi')].map((b) => +b.dataset.di) : [],
      nearNone: m ? (m.querySelector('[data-group="near"] .tw-mnone') || {}).textContent || '' : '',
      noted: m ? [...m.querySelectorAll('[data-group="noted"] .tw-mi')].map((b) => +b.dataset.di) : [],
      every: m ? m.querySelectorAll('[data-group="every"] .tw-mi').length : 0
    };
  });

  /* ================================================================ as it opens */
  await page.goto(url);
  await ready();
  await page.keyboard.press('2');
  await settle(400);
  let s = await sides();
  const up = await page.evaluate(() => !!window.BENCH.views.two && !!document.querySelector('.view[data-mode="two"] .two'));
  line(errors.length === 0 && failedLoads.length === 0 && s.mode === 'two' && up, 'the page loads with no script errors and view two is up',
    'mode ' + s.mode + (errors.length ? ' | errors: ' + errors.join(' | ') : '') + (failedLoads.length ? ' | failed: ' + failedLoads.join(', ') : ''));

  /* the two control counts before any interaction */
  const seen0 = await page.evaluate(controlsSeen);
  line(null, 'controls visible before any interaction', 'on the stage ' + seen0.stage + ' (' + seen0.stageNames.join(', ') + '); in view two ' + seen0.view);
  line(seen0.stage === 5 && seen0.stageNames.filter((n) => /choose a delivery/.test(n)).length === 2 && seen0.stageNames.some((n) => /^how to read the two box/.test(n)) &&
    seen0.stageNames.some((n) => /^(play|pause)$/.test(n)) && seen0.stageNames.some((n) => /range pace/.test(n)),
  'with nothing chosen the stage holds only the two title pickers, its "?", play / pause and pace', seen0.stageNames.join(', '));

  /* the empty state: each half shows one line on how to fill it, and its picker, in that half */
  const empty = await page.evaluate(() => ['a', 'b'].map((side) => {
    const half = document.querySelector('.two [data-q="half-' + side + '"]'), box = document.querySelector('.two [data-q="empty-' + side + '"]');
    const pick = document.querySelector('.two [data-q="pick-' + side + '"]'), hr = half.getBoundingClientRect(), pr = pick.getBoundingClientRect();
    return { shown: !box.hidden && box.offsetParent !== null, pickInside: box.contains(pick) && pr.left >= hr.left && pr.right <= hr.right && pr.top > hr.top + 40,
      line: box.querySelector('.tw-eline').textContent, lines: box.querySelectorAll('p').length };
  }));
  line(s.a === null && s.b === null && empty.every((e, i) => e.shown && e.pickInside && e.lines === 1 && e.line.includes('press ' + 'AB'[i] + ' beside a delivery in the list')),
    'with nothing chosen each half shows one line on how to fill it, with its picker in the middle', empty.map((e) => '"' + e.line + '"').join(' / '));

  /* ================================================================ the title menus */
  const hint0 = await page.evaluate(() => { const h = document.querySelector('.two .stage-hint'); return h && h.offsetParent !== null ? h.textContent : null; });
  const di38 = await diOf(38), di5 = await diOf(5);
  await page.click('.two [data-q="pick-a"]');
  await settle();
  const menuA = await menuSays(), hint1 = await page.evaluate(() => !!document.querySelector('.two .stage-hint'));
  const notedWant = await page.evaluate(() => window.BENCH.list.map((d, di) => (d.note ? di : -1)).filter((di) => di >= 0));
  await page.click('.tw-menu [data-group="noted"] .tw-mi[data-di="' + di38 + '"]');
  await settle();
  const jumpsShown = await page.evaluate(() => [...document.querySelectorAll('.tw-menu .tw-mj')].map((b) => +b.dataset.no));
  await page.click('.tw-menu .tw-mj[data-no="2"]');
  await settle(300);
  const afterA = await sides(), menuClosed = await page.evaluate(() => document.querySelector('.tw-menu').hidden);
  // B's menu, with A filled: its speed group is the pad deliveries closest to A's 38.4 mph
  await page.click('.two [data-q="pick-b"]');
  await settle();
  const menuB = await menuSays();
  const nearWant = await page.evaluate(() => {
    const B = window.BENCH, a = B.list[B.state.a.di], other = a.session === 'pad' ? 'batpad' : 'pad';
    return B.list.map((d, di) => ({ di, gap: Math.abs(d.speed - a.speed), session: d.session, id: d.id })).filter((o) => o.session === other && o.gap === o.gap)
      .sort((p, q) => p.gap - q.gap || p.id - q.id).slice(0, 5).map((o) => o.di);
  });
  if (shots) { await page.mouse.move(5, 5); await page.screenshot({ path: path.join(shots, 'v2_two_menu.png') }); }
  await page.click('.tw-menu [data-group="near"] .tw-mi >> nth=0');
  await settle();
  const nearJump = await page.evaluate(() => { const b = document.querySelector('.tw-menu .tw-mj[data-no="1"]') || document.querySelector('.tw-menu .tw-mj'); return b ? +b.dataset.no : null; });
  await page.click('.tw-menu .tw-mj[data-no="' + nearJump + '"]');
  await settle(300);
  const afterB = await sides();
  const apartNear = await page.locator('[data-q="says"] p.tw-apart').count();
  line(menuA.open && menuA.groups.join(' | ') === 'coach notes | closest in speed from the other session type | every delivery' && /choose B first/.test(menuA.nearNone) &&
    menuA.noted.join() === notedWant.join() && menuA.every === 68 && jumpsShown.includes(2) && menuClosed &&
    afterA.a && afterA.a.id === 38 && afterA.a.no === 2 && menuB.near.join() === nearWant.join() && afterB.b && afterB.b.di === nearWant[0] && afterB.b.no === nearJump && afterB.b.session === 'pad',
  'a title menu loads a coach-noted delivery (38, then its jump 2) into A, and the closest in speed from the other session type into B',
  'groups: ' + menuA.groups.join(' | ') + '; A\'s speed group before B: "' + menuA.nearNone + '"; coach notes ' + menuA.noted.length + ', every delivery ' + menuA.every +
    '; A ' + (afterA.a ? afterA.a.id + ' jump ' + afterA.a.no : 'none') + '; B\'s speed group (pad, nearest 38.4 mph first): ' + menuB.near.length + ' rows, loaded ' + (afterB.b ? afterB.b.id + ' (' + afterB.b.speed + ' mph) jump ' + afterB.b.no : 'none'));

  /* then delivery 5 jump 1 into B from "every delivery" */
  await page.click('.two [data-q="pick-b"]');
  await page.click('.tw-menu [data-group="every"] .tw-mi[data-di="' + di5 + '"]');
  await page.click('.tw-menu .tw-mj[data-no="1"]');
  await settle(400);
  s = await sides();
  const titles = await page.evaluate(() => ['a', 'b'].map((side) => {
    const q = (k) => document.querySelector('.two [data-q="' + k + '-' + side + '"]');
    return { who: q('who').textContent, swatch: !!q('pick').querySelector('.abs.' + side), chip: q('chip').hidden ? '' : q('chip').textContent, note: q('note').hidden ? '' : q('note').textContent, inTitle: q('title').contains(q('pick')) };
  }));
  await holdAt(3);
  const inkA = await inkCount('.two [data-q="host-a"] canvas', '#e6ece8'), inkB = await inkCount('.two [data-q="host-b"] canvas', '#e24d8b');
  await play();
  line(s.b && s.b.id === 5 && s.b.no === 1 && titles[0].who === 'A · delivery 38 · jump 2' && titles[1].who === 'B · delivery 5 · jump 1' && titles.every((t) => t.swatch && t.inTitle) &&
    titles[0].chip === 'batpad' && titles[0].note === '“bat then pad”' && titles[1].chip === 'pad' && titles[1].note === '' && inkA.near > 40 && inkB.near > 40,
  'each title reads like "A · delivery 38 · jump 2" with its swatch, session chip and coach note, and both boxes are drawn',
    titles.map((t) => t.who + ' [' + t.chip + '] ' + t.note).join(' | ') + '; A box ' + inkA.near + ' px in A\'s ink, B box ' + inkB.near + ' px in B\'s');

  const seen1 = await page.evaluate(controlsSeen);
  line(seen1.stage === 7 && seen1.stageNames.some((n) => n === 'swap A and B') && seen1.stageNames.some((n) => /^one box, B turned/.test(n)),
    'with both chosen the stage adds only the swap button and its one switch', 'on the stage ' + seen1.stage + ' (' + seen1.stageNames.join(', ') + '); in view two ' + seen1.view);

  /* ================================================================ the analysis */
  const want = await page.evaluate(() => {
    const B = window.BENCH, F = B.fmt, J = (c) => B.list[c.di].read.jumps[c.i];
    const a = J(B.state.a), b = J(B.state.b);
    return { lastedA: F.ms(a.ms), lastedB: F.ms(b.ms), swingA: F.deg(a.turn), swingB: F.deg(b.turn), msA: a.ms, msB: b.ms, turnA: a.turn, turnB: b.turn, diffLasted: F.ms(b.ms - a.ms, true, true) };
  });
  const got = { lastedA: await cellText('lasted', 'a'), lastedB: await cellText('lasted', 'b'), swingA: await cellText('swing', 'a'), swingB: await cellText('swing', 'b'), diffLasted: await cellText('lasted', 'd') };
  line(got.lastedA === want.lastedA && got.lastedB === want.lastedB && got.swingA === want.swingA && got.swingB === want.swingB,
    'the table\'s lasted and swing cells equal d.read for those jumps',
    'lasted A ' + got.lastedA + ' (d.read ' + want.msA + ' ms), B ' + got.lastedB + ' (' + want.msB + ' ms); swing A ' + got.swingA + ' (' + want.turnA.toFixed(2) + '°), B ' + got.swingB + ' (' + want.turnB.toFixed(2) + '°)');
  const diffs = await page.evaluate(() => {
    const num = (t) => { const m = t.replace(/−/g, '-').match(/[-+]?\d+(\.\d+)?/); return m ? { v: parseFloat(m[0]), dp: m[1] ? m[1].length - 1 : 0 } : null; };
    const out = { checked: 0, bad: [] };
    for (const tr of document.querySelectorAll('.tw-table tbody.ms tr')) {
      const [a, b, d] = ['a', 'b', 'd'].map((side) => num(tr.querySelector('td[data-side="' + side + '"]').textContent));
      if (!a || !b || !d) continue;
      const tol = Math.pow(10, -Math.min(a.dp, b.dp, d.dp)) * 1.01;
      out.checked++;
      if (Math.abs(d.v - (b.v - a.v)) > tol) out.bad.push(tr.dataset.m + ': ' + a.v + ', ' + b.v + ', ' + d.v);
    }
    return out;
  });
  line(got.diffLasted === want.diffLasted && diffs.checked >= 10 && !diffs.bad.length, 'the difference column is B minus A',
    'lasted ' + got.diffLasted + ' (want ' + want.diffLasted + '); ' + diffs.checked + ' measure rows agree within rounding' + (diffs.bad.length ? ' | off: ' + diffs.bad.join('; ') : ''));
  const sentences = await page.locator('[data-q="says"] p.say').allInnerTexts();
  const bothNamed = sentences.length >= 2 && sentences.every((t) => /(^|[^\w])A('s)?([^\w]|$)/.test(t) && /(^|[^\w])B('s)?([^\w]|$)/.test(t));
  const allWords = (await page.locator('.two').innerText()) + ' ' + (await page.evaluate(() => [...document.querySelectorAll('.two [title]')].map((e) => e.title).join(' ')));
  const touchWords = sentences.every((t) => !/\b(pad|bat|pitch|bounce|edge|contact|hit)s?\b/i.test(t));
  const noClaim = !/\b(definite|definitely|hit the (pad|bat)|touched the (pad|bat)|struck|edged|it was (pad|bat))\b/i.test(allWords);
  line(bothNamed && touchWords && noClaim, 'the sentences mention both clips with numbers only, and nothing in the view says what touched the ball', sentences.join(' '));
  const apartHere = await page.locator('[data-q="says"] p.tw-apart').allInnerTexts();
  const apartWant = await page.evaluate(() => { const B = window.BENCH, sa = B.list[B.state.a.di].speed, sb = B.list[B.state.b.di].speed; return 'these two were bowled ' + B.fmt.num(Math.abs(sb - sa), 1) + ' mph apart, so speed-linked measures will differ for that reason too.'; });
  line(apartHere.length === 1 && apartHere[0] === apartWant && apartNear === 0, 'a speed gap over 5 mph adds the "bowled ... apart" sentence beside the measures, and only then',
    '38 against 5: "' + (apartHere[0] || 'none') + '"; 38 against its nearest in speed: ' + apartNear + ' such sentence');

  /* ================================================================ the loop */
  await blur();
  await page.mouse.move(5, 5);
  s = await sides();
  const loopOk = s.loop.s0 === -s.win.before && s.loop.s1 === s.win.after && s.win.before === 30 && s.win.after === 80 && s.playing;
  const pass1 = await timePass();
  await page.focus('.two .tw-stage .pace input');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const pace4 = (await sides()).pace;
  const pass4 = await timePass();
  const run = await watchSync(3200);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  const pace1 = (await sides()).pace;
  await blur();
  const ps = run.seen.map((o) => o.p), L4 = run.loop;
  const inside = ps.every((p) => p >= L4.s0 && p <= L4.s1), whole = ps.every((p, i) => Number.isInteger(p) && (i === 0 || p !== ps[i - 1]));
  const wraps = ps.filter((p, i) => i > 0 && p < ps[i - 1]).length, wrapToStart = ps.every((p, i) => i === 0 || p >= ps[i - 1] || p === L4.s0);
  const sync = run.seen.every((o) => o.np === o.p && o.ra === o.p && o.rb === o.p && o.ka && o.kb);
  line(loopOk && ps.length > 20 && inside && whole && wraps >= 1 && wrapToStart && sync,
    'both clips loop in sync: each needle sits at its own moment plus the same now, and the loop wraps inside the window',
    'loop ' + s.loop.s0 + ' to ' + s.loop.s1 + ' slots (window ' + s.win.before + ' before, ' + s.win.after + ' after); ' + ps.length + ' slots heard in 3.2 s at pace 4, all inside: ' + inside +
    '; ' + wraps + ' wraps, each back to the first slot: ' + wrapToStart + '; both needles at now from their moments, on the row under it, every time: ' + sync);
  const ok1 = pass1 && Math.abs(pass1.took - pass1.want) / pass1.want < 0.15, ok4 = pass4 && Math.abs(pass4.took - pass4.want) / pass4.want < 0.2;
  line(pace4 === 4 && pace1 === 1 && ok1 && ok4 && pass1.took / pass4.took > 3 && pass1.took / pass4.took < 5,
    'pace changes how long a pass takes', pass1 && pass4 ? 'the ' + (pass1.span * 5) + ' ms window: ' + pass1.took.toFixed(2) + ' s at pace 1 (rule ' + pass1.want.toFixed(2) + ' s), ' + pass4.took.toFixed(2) + ' s at pace 4 (rule ' + pass4.want.toFixed(2) + ' s); ratio ' + (pass1.took / pass4.took).toFixed(2) : 'no pass timed');

  /* the wheel changes the window, and with it the loop; a double-click resets both */
  const lanes0 = await lanesNow(), size0 = lanes0.find((r) => r.id === 'size'), step0 = lanes0.find((r) => r.id === 'step');
  const tb = await page.locator('.two .timep canvas').boundingBox();
  const sumW0 = await timelineSum();
  await page.mouse.move(tb.x + tb.width * 0.6, tb.y + size0.y + size0.h / 2);
  await page.mouse.wheel(0, -400);
  await settle(300);
  const w1 = await sides(), sumW1 = await timelineSum();
  await page.mouse.dblclick(tb.x + tb.width * 0.6, tb.y + size0.y + size0.h / 2);
  await settle(300);
  const w2 = await sides();
  await page.mouse.move(5, 5);
  line(w1.win.before + w1.win.after < 110 && w1.loop.s0 === -w1.win.before && w1.loop.s1 === w1.win.after && sumW1 !== sumW0 &&
    w2.win.before === 30 && w2.win.after === 80 && w2.loop.s0 === -30 && w2.loop.s1 === 80,
  'the wheel on the timeline changes the window and state.loop with it; a double-click resets them',
    'after the wheel: window ' + (-w1.win.before * 5) + ' to +' + (w1.win.after * 5) + ' ms, loop ' + w1.loop.s0 + ' to ' + w1.loop.s1 + ' slots, redrawn: ' + (sumW1 !== sumW0) + '; after a double-click: loop ' + w2.loop.s0 + ' to ' + w2.loop.s1);

  /* the timeline: A parts, B parts, size and step for both, tall */
  line(order(lanes0) === 'parts:A parts:B size:both step:both' && size0.h >= 60 && Math.abs(size0.h - step0.h) <= 1,
    'the timeline holds A parts, B parts, then size and step for both clips, tall', order(lanes0) + ' (size ' + size0.h + ' px, step ' + step0.h + ' px)');

  /* a click on a jump marker in A's parts lane moves A's moment to that jump */
  const mark = await page.evaluate(() => {
    const B = window.BENCH, tl = B.timelineTwo, r = tl.canvas.getBoundingClientRect(), now = B.state.a.i;
    const h = tl.hits().find((x) => x.ti === 0 && x.kind === 'jump' && x.marker && x.i !== now);
    return h ? { i: h.i, x: r.left + Math.min(h.x1 - 4, (h.x0 + h.x1) / 2), y: r.top + h.y0 + 7, was: now } : null;
  });
  if (mark) await page.mouse.click(mark.x, mark.y);
  await settle(300);
  const moved = await sides();
  line(!!mark && moved.a.i === mark.i && moved.a.id === 38 && moved.b.id === 5 && moved.b.no === 1, 'clicking a jump marker in A\'s parts lane moves A\'s moment to that jump',
    mark ? 'A was jump index ' + mark.was + ', clicked index ' + mark.i + ', now ' + moved.a.id + ' jump ' + moved.a.no + '; B still ' + moved.b.id + ' jump ' + moved.b.no : 'no other marker on A\'s lane');
  await put('a', 38, 2);
  await settle(200);

  /* each clip's own axes come with the setting (state.opts.twoAxes), from the settings drawer */
  await page.click('#settings-open');
  await page.click('#opt-two-axes');
  await settle(300);
  const lanes1 = await lanesNow(), opts1 = await page.evaluate(() => window.BENCH.state.opts.twoAxes);
  await page.click('#opt-two-axes');
  await settle(250);
  const lanes2 = await lanesNow();
  await page.click('#drawer-close');
  const ax1 = lanes1.find((r) => r.id === 'ax'), size1 = lanes1.find((r) => r.id === 'size');
  const want1 = 'parts:A parts:B size:both step:both ax:A ay:A az:A ax:B ay:B az:B';
  line(opts1 === true && order(lanes1) === want1 && lanes1.filter((r) => /^a[xyz]$/.test(r.id)).every((r) => r.h >= 10) && size1.h / ax1.h > 1.7 && size1.h / ax1.h < 2.3 && order(lanes2) === order(lanes0),
    'state.opts.twoAxes (settings, view options) adds A\'s and B\'s ax ay az lanes, and taking it off removes them',
    order(lanes1) + ' (size ' + size1.h + ' px, ax ' + ax1.h + ' px); off again: ' + order(lanes2));

  /* swap: the button, then x back */
  await page.click('.two [data-q="swap"]');
  await settle();
  const sw1 = await sides(), lastedAfter = await cellText('lasted', 'a'), whoAfter = await page.locator('.two [data-q="who-a"]').innerText();
  await page.keyboard.press('x');
  await settle();
  const sw2 = await sides();
  line(sw1.a.id === 5 && sw1.b.id === 38 && lastedAfter === want.lastedB && /^A · delivery 5 · jump 1$/.test(whoAfter) && sw2.a.id === 38 && sw2.b.id === 5, 'swap exchanges them (the button between the titles, then x back)',
    'after swap A ' + sw1.a.id + ' jump ' + sw1.a.no + ', B ' + sw1.b.id + ' jump ' + sw1.b.no + ', A\'s title "' + whoAfter + '", A lasted ' + lastedAfter + '; after x A ' + sw2.a.id + ', B ' + sw2.b.id);

  /* one box, B turned to match A: one canvas with both, the rotation lines B's reading before up with A's, and the
     switch's one line shows only while it is on */
  const sayOff0 = await page.evaluate(() => document.querySelector('.two [data-q="matchsay"]').hidden);
  await page.click('.two [data-q="match"]');
  await holdAt(3);
  const one = await page.evaluate(() => {
    const vis = (sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && e.offsetParent !== null; };
    const say = document.querySelector('.two [data-q="matchsay"]');
    return { one: vis('.two [data-q="host-one"]'), a: vis('.two [data-q="host-a"]'), b: vis('.two [data-q="host-b"]'), say: say.textContent, sayShown: !say.hidden && say.offsetParent !== null, sayH: say.getBoundingClientRect().height };
  });
  const oneA = await inkCount('.two [data-q="host-one"] canvas', '#e6ece8'), oneB = await inkCount('.two [data-q="host-one"] canvas', '#e24d8b');
  const geo = await page.evaluate(() => {
    const B = window.BENCH, R = B.views.two.turn(), J = (c) => B.list[c.di].read.jumps[c.i];
    const a = J(B.state.a), b = J(B.state.b);
    const mul = (v) => [0, 1, 2].map((i) => R[3 * i] * v[0] + R[3 * i + 1] * v[1] + R[3 * i + 2] * v[2]);
    const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], len = (p) => Math.sqrt(dot(p, p));
    // the angle as atan2(|p x q|, p . q): exact near zero, where acos loses its digits
    const rb = mul(b.before), cr = [a.before[1] * rb[2] - a.before[2] * rb[1], a.before[2] * rb[0] - a.before[0] * rb[2], a.before[0] * rb[1] - a.before[1] * rb[0]];
    const angle = Math.atan2(len(cr), dot(a.before, rb)) * 180 / Math.PI;
    const e1 = a.before.map((v) => v / len(a.before)), n = a.after.map((v, i) => v - dot(a.after, e1) * e1[i]);
    const side = dot(mul(b.after), n);
    const det = R[0] * (R[4] * R[8] - R[5] * R[7]) - R[1] * (R[3] * R[8] - R[5] * R[6]) + R[2] * (R[3] * R[7] - R[4] * R[6]);
    return { angle, side, det, lenKept: Math.abs(len(mul(b.before)) - len(b.before)) };
  });
  const fitOne = await fits();
  if (shots) { await page.mouse.move(5, 5); await page.screenshot({ path: path.join(shots, 'v2_two_turned.png') }); }
  await play();
  await page.click('.two [data-q="match"]');
  await settle();
  const sayOff1 = await page.evaluate(() => document.querySelector('.two [data-q="matchsay"]').hidden);
  line(one.one && !one.a && !one.b && oneA.near > 40 && oneB.near > 40 && geo.angle < 1 && geo.side > 0 && Math.abs(geo.det - 1) < 1e-9 && geo.lenKept < 1e-9,
    'the switch draws one box, and B\'s turned reading before lies along A\'s (under 1 degree)',
    'one box: ' + one.one + ' (' + oneA.near + ' px A ink, ' + oneB.near + ' px B ink); angle ' + geo.angle.toExponential(2) + '°; turned B after on A\'s side: ' + (geo.side > 0) + '; det ' + geo.det.toFixed(6));
  line(sayOff0 && one.sayShown && one.sayH < 20 && /turned as a whole by \d+°/.test(one.say) && sayOff1 && !fitOne.clash.length,
    'the switch\'s one-line explanation shows only while it is on, clear of the titles and readouts', '"' + one.say + '"' + (fitOne.clash.length ? ' | on top of each other: ' + fitOne.clash.join(', ') : ''));

  /* the pitch: both paths, and both positions in words, each with its swatch */
  await page.evaluate(() => window.BENCH.toggle(false));
  await settle(250);
  const where = await page.evaluate(() => {
    const B = window.BENCH, F = B.fmt, p = Math.floor(B.state.pos), out = { visible: !document.querySelector('.two [data-q="where"]').hidden, p };
    for (const side of ['a', 'b']) {
      const row = document.querySelector('.two [data-q="where"] .tw-wl[data-side="' + side + '"]'), c = B.state[side], d = B.list[c.di], J = d.read.jumps[c.i], k = B.nowOf(d, J.at + p).k;
      out[side] = { text: row ? row.textContent : '', swatch: !!(row && row.querySelector('.abs.' + side)), want: F.m(d.x[k], true) + ' from the stumps · ' + F.m(d.y[k], true) + ' up' };
    }
    return out;
  });
  const plA = await inkCount('.two .placep canvas', '#e6ece8'), plB = await inkCount('.two .placep canvas', '#e24d8b');
  await page.evaluate(() => window.BENCH.toggle(true));
  line(where.visible && ['a', 'b'].every((k) => where[k].swatch && where[k].text.includes(where[k].want)) && plA.near > 20 && plB.near > 20,
    'the pitch draws both paths and names both positions at now, each with its swatch', where.a.text + ' | ' + where.b.text + ' (' + plA.near + ' px A ink, ' + plB.near + ' px B ink)');

  /* the context rows: each side's "open in view one" and "watch in the explorer", which leave the stage */
  const ex = await page.evaluate(() => {
    const B = window.BENCH;
    return ['a', 'b'].map((side) => {
      const a = document.querySelector('.tw-table tr[data-m="explorer"] a[data-ex="' + side + '"]'), open = document.querySelector('.tw-table tr[data-m="open"] button[data-open="' + side + '"]');
      return { href: a && a.href, want: B.explorerUrl(B.list[B.state[side].di]), tip: !!a && a.title === B.EXPLORER_TIP, text: a && a.textContent, blank: !!a && a.target === '_blank', open: open && open.textContent,
        rows: [...document.querySelectorAll('.tw-table tbody.ctx tr')].map((tr) => tr.dataset.m).join(' '), onStage: !!document.querySelector('.two .tw-stage a, .two .tw-stage [data-open]') };
    });
  });
  line(ex.every((e) => e.href === e.want && e.tip && e.text === 'watch in the explorer' && e.blank && e.open === 'open in view one' && e.rows === 'session speed note tag open explorer' && !e.onStage),
    'the context rows keep session type, speed, coach note and tag, and add each side\'s "open in view one" and "watch in the explorer"', ex[0].rows + ' · ' + ex.map((e, i) => 'AB'[i] + ' ' + e.href).join(' · '));

  /* open in view one: mode one with A's jump isolated */
  const aNow = await sides();
  await page.click('.tw-table button[data-open="a"]');
  await settle(300);
  const o = await sides(), card = await page.locator('.card .title').innerText().catch(() => '');
  line(o.mode === 'one' && o.pick && o.pick.kind === 'jump' && o.pick.di === di38 && o.pick.i === aNow.a.i && /delivery 38 · jump 2/.test(card),
    '"open in view one" switches mode with the jump isolated', 'mode ' + o.mode + ', pick ' + JSON.stringify(o.pick) + ', card "' + card.replace(/\s+/g, ' ').trim() + '"');

  /* the tag control here writes the tag view one shows (its card, the parts row's swatch, the timeline's marker); then it is cleared */
  await page.keyboard.press('2');
  await settle(300);
  await page.selectOption('.tw-table tr[data-m="tag"] td[data-side="a"] select', 'bat:0');
  await settle();
  const tag = await page.evaluate(() => { const B = window.BENCH, c = B.state.a, d = B.list[c.di]; return B.tags.get(d, d.read.jumps[c.i]); });
  await page.click('.tw-table button[data-open="a"]');
  await settle(400);
  const inOne = await page.evaluate((i) => {
    const B = window.BENCH, row = document.querySelector('table.parts tr[data-kind="jump"][data-i="' + i + '"]'), sw = row && row.querySelector('.pname .swatch');
    const hit = B.timelineOne.hits().find((h) => h.kind === 'jump' && h.i === i && h.marker);
    return {
      card: document.querySelector('.card .tagc button[data-what="bat"]')?.getAttribute('aria-pressed'),
      unsure: document.querySelector('.card .tagc button[data-sure="false"]')?.getAttribute('aria-pressed'),
      swatch: sw ? sw.title : null, swatchUnsure: !!sw && sw.classList.contains('unsure'), rowSelect: !!(row && row.querySelector('select')), marker: hit ? hit.tag : null
    };
  }, aNow.a.i);
  await page.keyboard.press('2');
  await settle(300);
  await page.selectOption('.tw-table tr[data-m="tag"] td[data-side="a"] select', '');
  await settle();
  const after = await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('arc.bench.tags.v1') || '{"tags":{}}'); return { count: window.BENCH.tags.count(), stored: Object.keys(o.tags || {}).length }; });
  line(tag && tag.what === 'bat' && tag.sure === false && inOne.card === 'true' && inOne.unsure === 'true' && /^bat, unsure/.test(inOne.swatch || '') && inOne.swatchUnsure && !inOne.rowSelect && inOne.marker === 'bat' && after.count === 0 && after.stored === 0,
    'the tag control here writes the same tag view one shows (card, the parts row\'s swatch, the timeline marker), and it is cleared again',
    'set here: ' + (tag ? tag.what + (tag.sure ? ', sure' : ', unsure') : 'none') + '; view one card bat ' + inOne.card + ', unsure ' + inOne.unsure + ', parts row swatch "' + inOne.swatch + '" (outline: ' + inOne.swatchUnsure + ', a select in the row: ' + inOne.rowSelect + '), timeline marker ' + inOne.marker + '; after clearing ' + after.count + ' tags, ' + after.stored + ' stored');

  /* a clip's kind decides jump or not: 38's hold "after 1" starts on the slot where its one-row jump 1 starts */
  const kind = await page.evaluate(() => {
    const B = window.BENCH, di = B.list.findIndex((d) => d.id === 38), d = B.list[di];
    const H = d.read.holds.find((h) => h.name === 'after 1'), J1 = d.read.jumps.find((j) => j.no === 1);
    B.set({ a: B.clipOf(B.pickOf(di, 'hold', H.i)) }, 'a');
    const who = document.querySelector('.two [data-q="who-a"]').textContent;
    const lasted = document.querySelector('.tw-table tr[data-m="lasted"] td[data-side="a"]').textContent;
    const m = document.querySelector('.two [data-q="match"]'), match = { disabled: m.disabled, hidden: m.hidden, title: m.title };
    const sameSlot = B.clipOf(B.pickOf(di, 'hold', H.i)).at === J1.at;
    // a jump clip keeps its jump through a rule change (store.js re-points i)
    const J2 = d.read.jumps.find((j) => j.no === 2);
    B.set({ a: B.clipOf(B.pickOf(di, 'jump', J2.i)) }, 'a');
    B.setRule({ calm: 0.12 });
    const kept = document.querySelector('.two [data-q="who-a"]').textContent;
    B.setRule({ calm: 0.10 });
    return { who, lasted, matchOff: match.disabled && !match.hidden, why: match.title, sameSlot, kept };
  });
  line(kind.who === 'A · delivery 38 · after 1' && kind.lasted === '·' && kind.matchOff && kind.sameSlot && /jump 2$/.test(kind.kept),
    'a hold sent as A is read by its kind, not as the jump on the same slot; a jump clip survives a rule change',
    'hold and jump 1 share a slot: ' + kind.sameSlot + '; title "' + kind.who + '", lasted ' + kind.lasted + ', switch off ("' + kind.why + '"); at calm 0.12 A reads "' + kind.kept + '"');

  /* ================================================================ windows */
  /* a panel fills the view and comes back: the timeline from its title, then Escape; the stage from A's title row */
  const viewR = await rect('.view[data-mode="two"]'), time0 = await rect('.two .timep');
  await page.dblclick('.two [data-q="ttitle"]');
  await settle(300);
  const timeF = await rect('.two .timep'), timeFilled = await page.evaluate(() => document.querySelector('.two .timep').classList.contains('filled'));
  await page.keyboard.press('Escape');
  await settle();
  const time1 = await rect('.two .timep');
  const stage0 = await rect('.two .tw-stage');
  await page.dblclick('.two [data-q="chip-a"]');
  await settle(300);
  const stageF = await rect('.two .tw-stage');
  await page.dblclick('.two [data-q="chip-a"]');
  await settle();
  const stage1 = await rect('.two .tw-stage');
  const near = (p, q) => Math.abs(p.l - q.l) < 1.5 && Math.abs(p.t - q.t) < 1.5 && Math.abs(p.w - q.w) < 1.5 && Math.abs(p.h - q.h) < 1.5;
  line(timeFilled && near(timeF, viewR) && near(time1, time0) && near(stageF, viewR) && near(stage1, stage0),
    'a window fills the view from its title and comes back (Escape, or a second double-click)',
    'view ' + Math.round(viewR.w) + ' x ' + Math.round(viewR.h) + '; timeline filled ' + Math.round(timeF.w) + ' x ' + Math.round(timeF.h) + ', back ' + Math.round(time1.h) + ' px high; stage filled ' + Math.round(stageF.w) + ' x ' + Math.round(stageF.h) + ', back ' + Math.round(stage1.h) + ' px high');

  /* a divider drag changes the sizes, they survive a reload, and a double-click resets them */
  const g1 = '.two > .gutter >> nth=0';
  const rows0 = await sizesOf('two.rows'), st0 = await rect('.two .tw-stage');
  await dragBy(g1, 0, 50);
  const rows1 = await sizesOf('two.rows'), st1 = await rect('.two .tw-stage');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}')['two.rows'] || null);
  await page.reload();
  await ready();
  if ((await sides()).mode !== 'two') await page.keyboard.press('2');
  await settle(400);
  const st2 = await rect('.two .tw-stage'), rows2 = await sizesOf('two.rows'), hint2 = await page.evaluate(() => !!document.querySelector('.two .stage-hint'));
  line(hint0 === 'click a title to choose a delivery, then a jump · x swaps A and B' && !hint1 && !hint2, 'the one-time hint shows on first use, goes after the first click, and does not come back after a reload',
    '"' + hint0 + '"; after the first click: ' + (hint1 ? 'still there' : 'gone') + '; after the reload, view two\'s hint: ' + (hint2 ? 'back' : 'gone'));
  await page.dblclick(g1);
  await settle();
  const st3 = await rect('.two .tw-stage'), rows3 = await sizesOf('two.rows');
  const keptAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}')['two.rows'] || null);
  line(Math.abs(st1.h - st0.h - 50) <= 2 && rows1[0] > rows0[0] && !!kept && Math.abs(st2.h - st1.h) <= 1.5 && Math.abs(rows2[0] - rows1[0]) < 1e-6 && Math.abs(st3.h - st0.h) <= 1.5 && Math.abs(rows3[0] - rows0[0]) < 1e-6 && !keptAfter,
    'dragging a divider resizes the windows, the sizes survive a reload, and a double-click puts them back',
    'stage ' + Math.round(st0.h) + ' to ' + Math.round(st1.h) + ' px (stored ' + (kept ? kept.map((v) => v.toFixed(3)).join(' / ') : 'nothing') + '); after a reload ' + Math.round(st2.h) + ' px; after a double-click ' + Math.round(st3.h) + ' px, stored: ' + (keptAfter ? 'yes' : 'nothing'));

  /* ================================================================ the default picture, and both window sizes */
  await put('a', 38, 2);
  await put('b', 5, 1);
  await page.mouse.move(5, 5);
  await settle(300);
  await page.waitForFunction(() => { const p = window.BENCH.state.pos; return p >= 15 && p <= 35; }, null, { timeout: 12000 });
  if (shots) await page.screenshot({ path: path.join(shots, 'v2_two_default.png') });
  const big = await fits();
  line(fitOk(big), 'at 1680 x 960 nothing overflows, no windows overlap, and the stage\'s words and controls stay apart', fitSay(big));
  await page.setViewportSize({ width: 1366, height: 700 });
  await settle(500);
  const small = await fits(), seenSmall = await page.evaluate(controlsSeen);
  line(fitOk(small) && seenSmall.stage === 7, 'at 1366 x 700 nothing overflows, no windows overlap, the stage\'s words and controls stay apart, and it keeps its seven controls',
    fitSay(small) + '; stage controls ' + seenSmall.stage);
  if (shots) {
    await page.waitForFunction(() => { const p = window.BENCH.state.pos; return p >= 15 && p <= 35; }, null, { timeout: 12000 });
    await page.screenshot({ path: path.join(shots, 'v2_two_small_window.png') });
    line(null, 'pictures saved', shots);
  }

  const left = await page.evaluate(() => window.BENCH.tags.count());
  line(errors.length === 0 && left === 0, 'no script errors during the run, and no tags left behind', (errors.length ? errors.join(' | ') : 'none') + '; ' + left + ' tags');
  await browser.close();
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

// written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 11.12.26 (v2: 11.12.26). not Bobby's code.
// all ~ drive view three (every jump at once) from disk in a headless browser and print one line per check
// (PASS / FAIL / NOTE). it uses the real controls where it can (the title-line and axis-title menus, the settings
// drawer, the list's filter, the dividers), asks B.allView for point and strip positions, recounts the key numbers
// on its own from the readings, and leaves no tags behind (it sets none).
// run: node bench/tests/all.cjs [--shots <folder>]   (with --shots it also saves the four review pictures)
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

/* controls (buttons, inputs, selects) a person can see: on screen, not hidden, not scrolled out of a box that
   clips them. the same test as smoke.cjs uses for view one. runs in the page */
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
  const name = (e) => (e.tagName === 'INPUT' ? e.type + ' ' + (e.getAttribute('aria-label') || '') : (e.getAttribute('aria-label') || e.textContent.trim())).slice(0, 30);
  const stage = ctl(document.querySelector('.view[data-mode="all"] .all-stage'));
  return { stage: stage.length, stageNames: stage.map(name), view: ctl(document.querySelector('.view[data-mode="all"]')).length };
}

(async () => {
  let browser;
  try { browser = await chromium.launch(); } catch (e) { browser = await chromium.launch({ channel: 'msedge' }); }
  const context = await browser.newContext({ viewport: { width: 1680, height: 960 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const settle = (ms = 150) => page.waitForTimeout(ms);
  const ready = () => page.waitForFunction(() => window.BENCH && window.BENCH.ready, null, { timeout: 20000 });
  const counts = () => page.evaluate(() => window.BENCH.allView.counts());
  const view = () => page.evaluate(() => window.BENCH.allView.state());
  const st = () => page.evaluate(() => { const s = window.BENCH.state; return { mode: s.mode, di: s.di, pos: s.pos, pick: s.pick, loop: s.loop, playing: s.playing, pace: s.pace, a: s.a, opts: s.opts }; });
  const shown = () => page.evaluate(() => window.BENCH.allView.shown());
  const ctl = (name) => '.all [data-q="' + name + '"]';
  const legend = () => page.evaluate(() => [...document.querySelectorAll('.all-legend .all-litem')].map((el) => ({ label: el.children[1].textContent, n: +el.querySelector('.all-n').textContent })));
  const rect = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
  // a picker's menu: open it with its title, then click one item
  const pick = async (from, key) => { await page.click(ctl(from)); await settle(80); await page.click('.all-menu .all-mitem[data-key="' + key + '"]'); await settle(); };
  // "near the batter" from the settings drawer (view options), as a person sets it
  const setNear = async (n) => {
    await page.click('#settings-open');
    await page.fill('#opt-near', String(n)); await page.locator('#opt-near').dispatchEvent('change');
    await page.click('#drawer-close'); await settle();
  };
  // the slots the loop visits while it plays for `ms`, from the page's own 'pos' messages
  const watchLoop = (ms) => page.evaluate((ms) => new Promise((done) => {
    const B = window.BENCH, seen = [];
    const off = B.on((s, why) => { if (why === 'pos') seen.push(s.pos); });
    setTimeout(() => { off(); done({ seen, loop: B.state.loop }); }, ms);
  }), ms);
  const loopOk = (run) => {
    const ps = run.seen, L = run.loop;
    const inside = ps.every((p) => p >= L.s0 && p <= L.s1), whole = ps.every((p, i) => Number.isInteger(p) && (i === 0 || p !== ps[i - 1]));
    const wraps = ps.filter((p, i) => i > 0 && p < ps[i - 1]).length, toStart = ps.every((p, i) => i === 0 || p >= ps[i - 1] || p === L.s0);
    return { ok: ps.length > 15 && inside && whole && wraps >= 2 && toStart, text: ps.length + ' slots heard, all within ' + L.s0 + ' to ' + L.s1 + ': ' + inside + '; ' + wraps + ' wraps, each back to the first slot: ' + toStart };
  };
  // seconds from now reaching the loop's first slot (after a wrap) to reaching its last
  const timePass = () => page.evaluate(() => new Promise((done) => {
    const B = window.BENCH, L = B.state.loop;
    let t0 = null;
    const off = B.on((s, why) => {
      if (why !== 'pos') return;
      if (s.pos === L.s0) t0 = performance.now();
      else if (s.pos === L.s1 && t0 !== null) { off(); done({ took: (performance.now() - t0) / 1000, want: B.passSeconds(), span: L.s1 - L.s0 }); }
    });
    setTimeout(() => { off(); done(null); }, 9000);
  }));
  const dragBy = async (sel, dx, dy, steps = 8) => {
    const g = await page.locator(sel).boundingBox();
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps }); await page.mouse.up();
    await settle();
  };
  const sizesOf = (key) => page.evaluate((k) => window.BENCH.splitOf(k).sizes(), key);
  const defaultsOf = (key) => page.evaluate((k) => window.BENCH.splitOf(k).defaults(), key);
  // the jump a "near the batter" choice gives for delivery `id`, and where it sits on the plot
  const nearOf = (id) => page.evaluate((id) => {
    const B = window.BENCH, di = B.list.findIndex((d) => d.id === id), c = B.allView.choose('near').find((x) => x.di === di);
    return c ? { di, i: c.i, key: di + ':' + c.i, no: B.list[di].read.jumps[c.i].no, at: B.allView.screenOf(di, c.i), loop: B.allView.loopOf(di, c.i) } : null;
  }, id);

  /* ================================================================ as it opens */
  await page.goto(url);
  await ready();
  await settle(200);
  await page.keyboard.press('3');
  await settle(400);
  const shownView = await page.evaluate(() => {
    const el = document.querySelector('.view[data-mode="all"]');
    return { mode: window.BENCH.state.mode, shown: !el.hidden, built: !!el.querySelector('.all .all-plothost canvas'), registered: !!window.BENCH.views.all };
  });
  line(errors.length === 0 && shownView.mode === 'all' && shownView.shown && shownView.built && shownView.registered, 'the page loads with no script errors and key 3 shows view three',
    'mode ' + shownView.mode + ', section shown ' + shownView.shown + ', scatter built ' + shownView.built + (errors.length ? ' | errors: ' + errors.join(' | ') : ''));
  const seen0 = await page.evaluate(controlsSeen);
  line(null, 'controls visible before any interaction', 'on the stage ' + seen0.stage + ' (' + seen0.stageNames.join(', ') + '); in the whole view ' + seen0.view + ' (v1: 14 on top, 16 in the view)');
  const open0 = await page.evaluate(() => {
    const B = window.BENCH, A = B.allView, first = A.drawn()[0], hint = document.querySelector('.all .stage-hint');
    return { first, shown: A.shown(), loop: B.state.loop, want: A.loopOf(first.di, first.i), playing: B.state.playing, hint: hint ? hint.textContent : null, hintShown: !!hint && hint.offsetParent !== null, title: document.querySelector('.all-prevp .who').textContent };
  });
  line(open0.shown && open0.shown.di === open0.first.di && open0.shown.i === open0.first.i && open0.loop.s0 === open0.want.s0 && open0.loop.s1 === open0.want.s1 && open0.playing,
    'before any click the box loops the first plotted jump', '"' + open0.title + '", loop ' + open0.loop.s0 + ' to ' + open0.loop.s1 + ' (want ' + open0.want.s0 + ' to ' + open0.want.s1 + '), playing ' + open0.playing);
  line(open0.hintShown && open0.hint === 'click a point to loop it here', 'one quiet line says what to do', '"' + open0.hint + '"');
  // the controls that moved: near is in the drawer; across / up selects, log buttons and "follow" are gone
  const moved = await page.evaluate(() => {
    const v = document.querySelector('.view[data-mode="all"]');
    return { nearInDrawer: !!document.querySelector('#drawer #opt-near'), selects: v.querySelectorAll('select').length, numbers: v.querySelectorAll('input[type="number"]').length, checks: [...v.querySelectorAll('input[type="checkbox"]')].map((c) => c.closest('label').textContent.trim()), pickers: [...v.querySelectorAll('.all-pick, .all-axis')].map((b) => b.textContent.trim()) };
  });
  line(moved.nearInDrawer && moved.selects === 0 && moved.numbers === 0 && moved.checks.join() === 'sure only' && moved.pickers.length === 4,
    'the settings drawer holds "near the batter"; the view keeps only its pickers', 'near in the drawer ' + moved.nearInDrawer + '; selects ' + moved.selects + ', number boxes ' + moved.numbers + ', checkboxes: ' + moved.checks.join(', ') + '; pickers: ' + moved.pickers.join(' | '));
  if (shots) { await page.mouse.move(5, 5); await page.screenshot({ path: path.join(shots, 'v2_all_default.png') }); }

  /* ================================================================ the numbers */
  /* "the first jump near the batter": how many deliveries give a jump, and how often it is the tracker's contact jump.
     recounted here from the readings: the chosen jump is the first from jump 1 on with place.x <= N */
  const recount = (n) => page.evaluate((n) => {
    const B = window.BENCH, chosen = B.allView.choose('near', n);
    let marked = 0, agree = 0, wrong = 0;
    for (let di = 0; di < B.list.length; di++) {
      const d = B.list[di], R = d.read, c = chosen.find((x) => x.di === di);
      let mine = null;
      if (R.first >= 0) for (let i = R.first; i < R.jumps.length; i++) if (R.jumps[i].place.x <= n + 1e-9) { mine = i; break; }
      if ((c ? c.i : null) !== mine) wrong++;
      if (!B.others.tracker(d).some((m) => m.type === 'contact')) continue;
      marked++;
      if (mine != null && B.others.nameFor(d, R.jumps[mine]).includes('contact')) agree++;
    }
    return { gave: new Set(chosen.map((c) => c.di)).size, marked, agree, wrong, keys: chosen.map((c) => c.di + ':' + c.i).join() };
  }, n);
  const noteSays = () => page.evaluate(() => { const p = [...document.querySelectorAll('.all-say .all-note')].find((el) => /recorded position only/.test(el.textContent)); const m = p && p.textContent.match(/in (\d+) of the (\d+) deliveries/); return m ? { agree: +m[1], marked: +m[2], near: (p.textContent.match(/within ([\d.]+) m/) || [])[1] } : null; });
  const drawnKeys = () => page.evaluate(() => window.BENCH.allView.drawn().map((p) => p.di + ':' + p.i).join());
  const near = {};
  for (const n of [2.6, 2.2, 3.0]) {
    await setNear(n);
    const r = await recount(n), c = await counts(), said = await noteSays(), s = await st(), keys = await drawnKeys();
    near[n] = { r, keys };
    line(s.opts.near === n && r.wrong === 0 && c.gave === r.gave && said && said.agree === r.agree && said.marked === r.marked && said.near === n.toFixed(1),
      '"near the batter" at ' + n.toFixed(1) + ' m (set in the settings drawer)', r.gave + ' of 68 deliveries give a jump; it is the jump the tracker calls contact in ' + r.agree + ' of the ' + r.marked + ' deliveries with a contact mark (page says ' + (said ? said.agree + ' of ' + said.marked + ' within ' + said.near + ' m' : 'nothing') + ')');
  }
  const nearMoves = near[2.2].keys !== near[3.0].keys && near[2.2].r.keys !== near[3.0].r.keys;
  const changedDel = near[2.2].keys.split(',').filter((k) => !near[3.0].keys.split(',').includes(k)).length;
  line(nearMoves, 'state.opts.near changes which jumps are plotted', changedDel + ' of the points at 2.2 m are other jumps at 3.0 m');
  await setNear(2.6);

  /* points drawn = jumps selected minus those with no value (recounted from the readings) */
  const c0 = await counts();
  const expect = await page.evaluate(() => {
    const B = window.BENCH, chosen = B.allView.choose('near', 2.6), ok = (v) => typeof v === 'number' && Number.isFinite(v);
    return chosen.filter((c) => { const J = B.list[c.di].read.jumps[c.i]; return ok(J.ms) && ok(J.keptSpeed); }).length;
  });
  line(c0.painted === c0.drawn && c0.drawn === c0.selected - c0.notShown && c0.drawn === expect, 'points drawn = jumps selected minus those with no value',
    c0.selected + ' selected − ' + c0.notShown + ' with no value = ' + c0.drawn + '; painted ' + c0.painted + '; recounted ' + expect);
  const notShownLine = await page.locator('.all-say .all-miss').first().innerText().catch(() => '');
  line(new RegExp('^' + c0.notShown + ' not shown: no value for kept speed').test(notShownLine), 'the words under the plot count what is not shown', notShownLine);

  /* the legend counts add up */
  let lg = await legend();
  const sum = lg.reduce((a, b) => a + b.n, 0);
  line(sum === c0.painted && lg.length === 2, 'the legend counts add up', lg.map((g) => g.label + ' ' + g.n).join(', ') + ' = ' + sum + ' of ' + c0.painted + ' points');

  /* grouped by session type, a line gives each session's median recorded delivery speed (recounted here from the
     deliveries behind the drawn points, each once) */
  const speedLine = await page.locator('.all-say .all-speedline').innerText().catch(() => '');
  const speedWant = await page.evaluate(() => {
    const B = window.BENCH, med = (xs) => { const s = xs.slice().sort((a, b) => a - b), h = s.length >> 1; return s.length ? (s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2) : null; };
    const ds = [...new Set(B.allView.drawn().map((p) => B.list[p.di]))];
    const of = (sess) => med(ds.filter((d) => d.session === sess && d.speed != null).map((d) => d.speed));
    return { pad: of('pad').toFixed(1), batpad: of('batpad').toFixed(1) };
  });
  const sm = speedLine.match(/recorded delivery speed, median: pad sessions ([\d.]+) mph, batpad session ([\d.]+) mph\. set a speed band in the list's filter to compare like with like\./);
  line(!!sm && sm[1] === speedWant.pad && sm[2] === speedWant.batpad, 'grouped by session type, the caution gives each session\'s median delivery speed', speedLine.replace(/\s+/g, ' ').trim() + ' (recounted ' + speedWant.pad + ' and ' + speedWant.batpad + ')');

  /* the plot always follows the list's filter: a speed band set in the list's filter panel changes the plotted jumps */
  await page.click('#filter-open'); await settle(80);
  const band = async (lo, hi) => { await page.fill('#speed-lo', lo); await page.fill('#speed-hi', hi); await settle(); };
  await band('40', '50');
  const banded = await page.evaluate(() => {
    const B = window.BENCH, c = B.allView.counts(), drawn = B.allView.drawn();
    const inBand = B.list.filter((d) => d.speed != null && d.speed >= 40 && d.speed <= 50).length;
    return { c, inBand, allIn: drawn.every((p) => { const s = B.list[p.di].speed; return s >= 40 && s <= 50; }), filtered: /\(the list's filter\)/.test(document.querySelector('.all-count').textContent) };
  });
  await band('', '');
  await page.keyboard.press('Escape');
  const unbanded = await counts();
  line(banded.c.deliveries === banded.inBand && banded.allIn && banded.filtered && banded.c.drawn < c0.drawn && unbanded.deliveries === 68 && unbanded.drawn === c0.drawn,
    'a speed band in the list\'s filter changes the plotted jumps', '40 to 50 mph: ' + banded.c.deliveries + ' deliveries (' + banded.inBand + ' in the band), ' + banded.c.drawn + ' points, all inside it; band cleared: ' + unbanded.drawn + ' points again');

  /* which jumps = jump 1, from the title line's menu: one per delivery that has a jump 1 */
  await pick('which', 'j1');
  const j1 = await page.evaluate(() => {
    const B = window.BENCH, ch = B.allView.choose('j1');
    return { withFirst: B.list.filter((d) => d.read.first >= 0).length, chosen: ch.length, distinct: new Set(ch.map((c) => c.di)).size, allNo1: ch.every((c) => B.list[c.di].read.jumps[c.i].no === 1), title: document.querySelector('.all [data-q="which"]').textContent };
  });
  const c1 = await counts();
  line(c1.selected === j1.withFirst && j1.distinct === j1.chosen && j1.allNo1 && c1.drawn + c1.notShown === c1.selected && j1.withFirst === 68 && j1.title === 'jump 1',
    '"jump 1" (from the title\'s menu) gives one point per delivery that has a jump 1', c1.selected + ' jumps from ' + j1.distinct + ' deliveries (' + j1.withFirst + ' have a jump 1); ' + c1.drawn + ' drawn, ' + c1.notShown + ' with no value; title "' + j1.title + '"');

  /* each axis title is its measure picker; "log scale" sits at the foot of its menu where the measure has one */
  const t0 = await page.evaluate(() => window.BENCH.allView.titles());
  await page.click(ctl('xtitle')); await settle(100);
  const xMenu = await page.evaluate(() => window.BENCH.allView.menu());
  await page.click('.all-menu .all-mitem[data-key="inside"]'); await settle();
  const t1 = await page.evaluate(() => ({ titles: window.BENCH.allView.titles(), aria: document.querySelector('.all-plothost canvas').getAttribute('aria-label'), across: window.BENCH.allView.state().across, button: document.querySelector('.all [data-q="xtitle"]').textContent, menu: window.BENCH.allView.menu() }));
  line(xMenu && xMenu.from === 'xtitle' && xMenu.items.filter((i) => i.key !== '#log').length === 17 && xMenu.items.find((i) => i.on).key === 'lasted' && xMenu.items[xMenu.items.length - 1].key === '#log' &&
    t1.titles.x === 'rows inside (rows)' && t1.button === 'rows inside (rows)' && t1.aria.includes('rows inside (rows)') && t1.across === 'inside' && !t1.menu,
    'the "across" title\'s menu changes the measure', xMenu ? xMenu.items.length + ' items, the last "' + xMenu.items[xMenu.items.length - 1].label + '"; "' + t0.x + '" to "' + t1.titles.x + '", menu closed after the pick' : 'no menu');
  await pick('xtitle', 'lasted');
  // the log choice for kept speed (up), and none for swing
  await pick('ytitle', '#log');
  const logged = await page.evaluate(() => ({ titles: window.BENCH.allView.titles(), counts: window.BENCH.allView.counts(), button: document.querySelector('.all [data-q="ytitle"]').textContent }));
  if (shots) {
    // the "up" menu open, its log choice ticked
    await page.click(ctl('ytitle')); await settle(150);
    await page.screenshot({ path: path.join(shots, 'v2_all_axis_menu.png') });
    await page.keyboard.press('Escape'); await settle();
  }
  await pick('ytitle', '#log');
  const unlogged = await page.evaluate(() => window.BENCH.allView.titles());
  await pick('ytitle', 'swing');
  await page.click(ctl('ytitle')); await settle(80);
  const swingMenu = await page.evaluate(() => window.BENCH.allView.menu());
  await page.keyboard.press('Escape'); await settle();
  const escClosed = await page.evaluate(() => !window.BENCH.allView.menu() && document.activeElement === document.querySelector('.all [data-q="ytitle"]'));
  await pick('ytitle', 'kv');
  line(logged.titles.y === 'kept speed (percent, log scale)' && logged.button === logged.titles.y && logged.counts.painted === logged.counts.drawn && logged.counts.drawn + logged.counts.notShown === logged.counts.selected &&
    unlogged.y === 'kept speed (percent)' && swingMenu && !swingMenu.items.some((i) => i.key === '#log') && escClosed,
    'the "up" title\'s menu gives a log scale where the measure has one', '"' + logged.titles.y + '", ' + logged.counts.painted + ' points; then "' + unlogged.y + '"; no log choice for swing: ' + (swingMenu && !swingMenu.items.some((i) => i.key === '#log')) + '; Escape closes the menu: ' + escClosed);

  /* grouping by what the tracker calls it lists contact, bounce and other */
  await pick('group', 'tracker');
  lg = await legend();
  const ct = await counts();
  const trackerNote = await page.locator('.all-say').innerText();
  line(lg.map((g) => g.label).join('|') === 'contact|bounce|other or no mark' && lg.reduce((a, b) => a + b.n, 0) === ct.painted && /at most one contact per delivery/.test(trackerNote),
    'grouping by the tracker\'s names lists contact, bounce and other', lg.map((g) => g.label + ' ' + g.n).join(', ') + ' (jump 1 of each delivery)');

  /* grouping by your tags with no tags shows the add-tags note, and "sure only" shows only then */
  const tagsBefore = await page.evaluate(() => window.BENCH.tags.count());
  const sureBefore = await page.locator(ctl('surewrap')).isVisible();
  await pick('group', 'tags');
  const addTags = await page.locator('.all-say .all-addtags').innerText().catch(() => '');
  const sureNow = await page.locator(ctl('surewrap')).isVisible();
  lg = await legend();
  line(tagsBefore === 0 && /no jumps are tagged so far/.test(addTags) && /add tags/.test(addTags) && lg.length === 5 && lg[4].label === 'untagged' && !sureBefore && sureNow,
    'grouping by tags with no tags shows the "add tags" note, and "sure only" appears', tagsBefore + ' tags; "' + addTags.replace(/\s+/g, ' ').trim() + '"; legend ' + lg.map((g) => g.label + ' ' + g.n).join(', ') + '; sure only shown before ' + sureBefore + ', now ' + sureNow);
  await pick('which', 'near');
  await pick('group', 'session');

  /* ================================================================ select, loop, peek, open */
  /* a click on a point selects it: a ring, its row, the box loops it, and the loop wraps inside that jump's stretch */
  const t38 = await nearOf(38);
  await page.mouse.move(t38.at.x, t38.at.y); await settle(80);
  const tipText = await page.locator('.all-tip').innerText().catch(() => '');
  await page.mouse.click(t38.at.x, t38.at.y); await settle(200);
  const sel = await page.evaluate(() => {
    const B = window.BENCH, A = B.allView, row = document.querySelector('.all-table tbody tr.sel');
    return { mode: B.state.mode, v: A.state(), shown: A.shown(), loop: B.state.loop, row: row ? row.dataset.key : null, title: document.querySelector('.all-prevp .who').textContent, note: document.querySelector('.all-prevp .all-pv-note').textContent, chip: document.querySelector('.all-prevp .chip').textContent, hint: !!document.querySelector('.all .stage-hint') };
  });
  line(sel.mode === 'all' && sel.v.sel === t38.key && sel.shown.key === t38.key && sel.row === t38.key && sel.loop.s0 === t38.loop.s0 && sel.loop.s1 === t38.loop.s1 && sel.title === 'delivery 38 · jump ' + t38.no && sel.chip === 'batpad' && /bat then pad/.test(sel.note),
    'clicking a point selects it and the box loops that jump', '"' + sel.title + '" ' + sel.chip + ' ' + sel.note + '; still in view ' + sel.mode + '; table row ' + sel.row + '; loop ' + sel.loop.s0 + ' to ' + sel.loop.s1 + ' (view one\'s stretch: ' + t38.loop.s0 + ' to ' + t38.loop.s1 + ')');
  line(!sel.hint, 'the quiet line goes after the first click');
  line(/delivery 38/.test(tipText) && /coach note/.test(tipText) && /kept speed/.test(tipText) && /click: loop it in the box · double-click: open in view one/.test(tipText), 'hovering a point shows its readout', tipText.replace(/\s+/g, ' ').trim());
  if (shots) { await page.mouse.move(5, 5); await settle(1300); await page.screenshot({ path: path.join(shots, 'v2_all_point_selected.png') }); }
  await page.evaluate(() => window.BENCH.setPace(4));
  const run38 = loopOk(await watchLoop(3200));
  line(run38.ok, 'the box\'s loop runs and wraps inside the selected jump\'s stretch', run38.text + ' (pace 4)');
  const pass4 = await timePass();
  await page.evaluate(() => window.BENCH.setPace(2));
  const pass2 = await timePass();
  await page.evaluate(() => window.BENCH.setPace(1));
  line(pass4 && pass2 && Math.abs(pass4.took - pass4.want) / pass4.want < 0.25 && Math.abs(pass2.took - pass2.want) / pass2.want < 0.2 && pass2.took / pass4.took > 1.6 && pass2.took / pass4.took < 2.5,
    'pace changes how long a pass takes', pass4 && pass2 ? 'a ' + (pass2.span * 5) + ' ms stretch: ' + pass2.took.toFixed(2) + ' s at pace 2 (rule ' + pass2.want.toFixed(2) + '), ' + pass4.took.toFixed(2) + ' s at pace 4 (rule ' + pass4.want.toFixed(2) + ')' : 'no pass timed');

  /* resting the pointer on another point for 200 ms shows it in the box; leaving brings the selection back */
  const t40 = await nearOf(40);
  const empty = await page.evaluate(() => {
    // a spot inside the plot at least 30 px from every point
    const A = window.BENCH.allView, cv = document.querySelector('.all-plothost canvas').getBoundingClientRect(), pts = A.drawn().map((p) => A.screenOf(p.di, p.i));
    for (let y = cv.top + 30; y < cv.bottom - 60; y += 12) for (let x = cv.left + 80; x < cv.right - 30; x += 12) if (pts.every((p) => Math.hypot(p.x - x, p.y - y) > 30)) return { x, y };
    return null;
  });
  await page.mouse.move(t40.at.x, t40.at.y); await settle(220);
  const peek = await page.evaluate(() => ({ shown: window.BENCH.allView.shown(), loop: window.BENCH.state.loop, v: window.BENCH.allView.state() }));
  await page.mouse.move(empty.x, empty.y); await settle(260);
  const back = await page.evaluate(() => ({ shown: window.BENCH.allView.shown(), loop: window.BENCH.state.loop }));
  await page.mouse.move(t40.at.x, t40.at.y); await settle(220);
  const peek2 = await shown();
  await page.mouse.move(5, 300); await settle(60);                  // out of the plot altogether: straight back
  const back2 = await shown();
  line(peek.shown.key === t40.key && peek.v.sel === t38.key && peek.loop.s0 === t40.loop.s0 && peek.loop.s1 === t40.loop.s1 && back.shown.key === t38.key && back.loop.s0 === t38.loop.s0 && back.loop.s1 === t38.loop.s1 && peek2.key === t40.key && back2.key === t38.key,
    'resting on another point for 200 ms shows it in the box; leaving brings the selection back', 'rest on ' + peek.shown.label + ' (loop ' + peek.loop.s0 + ' to ' + peek.loop.s1 + '), off the points: ' + back.shown.label + ' (loop ' + back.loop.s0 + ' to ' + back.loop.s1 + '); out of the plot: ' + back2.label);

  /* the box's links: set as A, and watch in the explorer */
  await page.click('.all-pv-links [data-act="a"]'); await settle();
  const sentA = await page.evaluate(() => ({ a: window.BENCH.state.a, pressed: document.querySelector('.all-pv-links [data-act="a"]').getAttribute('aria-pressed') }));
  const watch = await page.evaluate((di) => {
    const a = document.querySelector('.all-pv-links a[data-act="explorer"]');
    return a ? { href: a.href, want: window.BENCH.explorerUrl(window.BENCH.list[di]), title: a.title, target: a.target, text: a.textContent } : null;
  }, t38.di);
  line(!!sentA.a && sentA.a.di === t38.di && sentA.a.kind === 'jump' && sentA.a.i === t38.i && sentA.pressed === 'true', '"set as A" sets B.state.a to the jump in the box', JSON.stringify(sentA.a) + ', link pressed ' + sentA.pressed);
  line(!!watch && watch.href === watch.want && watch.target === '_blank' && watch.text === 'watch in the explorer' && watch.title === 'opens the project\'s explorer for this delivery. needs the network. clip clocks are unverified.',
    '"watch in the explorer" opens the explorer on the delivery in the box', watch ? watch.href : 'no link');
  await page.evaluate(() => window.BENCH.set({ a: null }, 'a'));

  /* a double-click on a point opens view one with that jump isolated, looping view one's stretch for it */
  const at38 = (await nearOf(38)).at;
  await page.mouse.dblclick(at38.x, at38.y); await settle(300);
  const opened = await page.evaluate(() => { const s = window.BENCH.state, d = window.BENCH.list[s.di]; return { mode: s.mode, di: s.di, pick: s.pick, loop: s.loop, want: s.pick ? { s0: d.slot[s.pick.k0] - 12, s1: d.slot[s.pick.k1] + 24 } : null, title: (document.querySelector('.one .stagep .who') || {}).textContent || '' }; });
  line(opened.mode === 'one' && opened.di === t38.di && opened.pick && opened.pick.kind === 'jump' && opened.pick.i === t38.i && opened.loop.s0 === opened.want.s0 && opened.loop.s1 === opened.want.s1 && opened.loop.s0 === t38.loop.s0,
    'a double-click on a point opens view one with that jump isolated', 'mode ' + opened.mode + ', "' + opened.title + '", loop ' + opened.loop.s0 + ' to ' + opened.loop.s1);
  await page.keyboard.press('3'); await settle(300);
  const backIn = await page.evaluate(() => ({ shown: window.BENCH.allView.shown(), loop: window.BENCH.state.loop }));
  line(backIn.shown.key === t38.key && backIn.loop.s0 === t38.loop.s0 && backIn.loop.s1 === t38.loop.s1, 'back in view three the selection loops again', backIn.shown.label + ', loop ' + backIn.loop.s0 + ' to ' + backIn.loop.s1);

  /* a table row: click selects (like a point); Enter opens in view one; "open in view one" does too */
  const row2 = page.locator('.all-table tbody tr').nth(2);
  const row2Key = await row2.getAttribute('data-key');
  await row2.locator('td').nth(1).click(); await settle(150);
  const rowSel = await page.evaluate(() => ({ mode: window.BENCH.state.mode, v: window.BENCH.allView.state(), shown: window.BENCH.allView.shown(), focus: document.activeElement.dataset.key }));
  await page.keyboard.press('Enter'); await settle(250);
  const rowOpen = await st();
  await page.keyboard.press('3'); await settle(250);
  await page.click('.all-pv-links [data-act="open"]'); await settle(250);
  const linkOpen = await st();
  await page.keyboard.press('3'); await settle(250);
  const [rdi, ri] = row2Key.split(':').map(Number);
  line(rowSel.mode === 'all' && rowSel.v.sel === row2Key && rowSel.shown.key === row2Key && rowSel.focus === row2Key && rowOpen.mode === 'one' && rowOpen.di === rdi && rowOpen.pick.i === ri && linkOpen.mode === 'one' && linkOpen.pick.i === ri,
    'a table row: click selects, Enter or "open in view one" opens it in view one', 'row ' + row2Key + ' selected (' + rowSel.shown.label + '); Enter: view ' + rowOpen.mode + ', pick ' + rowOpen.pick.i + '; link: view ' + linkOpen.mode);
  // Escape lets go: the box goes back to the first plotted jump
  await page.mouse.move(5, 300);
  await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
  await page.keyboard.press('Escape'); await settle();
  const letGo = await page.evaluate(() => ({ v: window.BENCH.allView.state(), shown: window.BENCH.allView.shown(), first: window.BENCH.allView.drawn()[0] }));
  line(letGo.v.sel === null && letGo.shown.di === letGo.first.di && letGo.shown.i === letGo.first.i, 'Escape lets go of the selection', 'the box shows ' + letGo.shown.label + ' again');

  /* the hint texts say a click selects, never that a click opens */
  const words = await page.evaluate(() => {
    const v = document.querySelector('.view[data-mode="all"]'), out = [];
    const walk = (n) => { if (n.nodeType === 3) out.push(n.textContent); else if (n.nodeType === 1) { if (n.title) out.push(n.title); n.childNodes.forEach(walk); } };
    walk(v);
    return out.filter((t) => /(^|[^-\w])click[^·.;:]*\bopen/i.test(t));
  });
  line(words.length === 0, 'no hint says a click opens (a click selects; a double-click or Enter opens)', words.length ? words.join(' | ') : 'none found');

  /* sorting the table by a column reorders its rows */
  const rowIds = () => page.evaluate(() => [...document.querySelectorAll('.all-table tbody tr')].map((tr) => tr.dataset.key));
  const lastedCol = () => page.evaluate(() => { const B = window.BENCH; return [...document.querySelectorAll('.all-table tbody tr')].map((tr) => { const [di, i] = tr.dataset.key.split(':').map(Number); return B.list[di].read.jumps[i].ms; }); });
  const r0 = await rowIds();
  await page.click('.all-table th[data-key="lasted"]'); await settle();
  const r1 = await rowIds(), up = await lastedCol();
  await page.click('.all-table th[data-key="lasted"]'); await settle();
  const down = await lastedCol();
  const ascending = up.every((v, i) => i === 0 || v >= up[i - 1]), descending = down.every((v, i) => i === 0 || v <= down[i - 1]);
  line(r1.join() !== r0.join() && r1.length === r0.length && ascending && descending, 'sorting the table by a column reorders its rows',
    r0.length + ' rows; by lasted: ' + up.slice(0, 5).join(' ') + ' ... then reversed: ' + down.slice(0, 5).join(' ') + ' ...');
  await page.click('.all-table th[data-key="id"]'); await settle();

  /* clicking a strip puts that measure across */
  const strip = await page.evaluate(() => window.BENCH.allView.stripCenter('swing'));
  await page.mouse.click(strip.x, strip.y); await settle();
  const afterStrip = await view(), tAfter = await page.evaluate(() => window.BENCH.allView.titles());
  line(afterStrip.across === 'swing' && tAfter.x === 'swing (degrees)', 'clicking a strip sets "across"', 'across = ' + afterStrip.across + ', axis title "' + tAfter.x + '"');
  await pick('xtitle', 'lasted');

  /* "most different first", for the jump the tracker calls contact grouped by session type. the score of the top strip
     is recomputed here: |median pad - median batpad| / pooled interquartile range (linear quartiles) */
  await pick('which', 'tcontact');
  await page.click(ctl('order')); await settle();
  const ord = await page.evaluate(() => {
    const B = window.BENCH, A = B.allView, order = A.stripOrder(), top = order[0];
    const m = A.MEASURES.find((x) => x.key === top.key), ok = (v) => typeof v === 'number' && Number.isFinite(v);
    const vals = { pad: [], batpad: [] };
    for (const c of A.choose('tcontact')) {
      const d = B.list[c.di], v = m.get(d.read.jumps[c.i], d);
      if (ok(v) && (!m.log || v > 0)) vals[d.session].push(v);
    }
    const sorted = (xs) => xs.slice().sort((a, b) => a - b);
    const q = (s, f) => { const at = (s.length - 1) * f, lo = Math.floor(at), hi = Math.ceil(at); return s[lo] + (s[hi] - s[lo]) * (at - lo); };
    const pooled = sorted(vals.pad.concat(vals.batpad));
    const mine = Math.abs(q(sorted(vals.pad), 0.5) - q(sorted(vals.batpad), 0.5)) / (q(pooled, 0.75) - q(pooled, 0.25));
    const btn = document.querySelector('.all [data-q="order"]');
    return { order, mine, pressed: btn.getAttribute('aria-pressed'), tip: btn.title, stamp: (document.querySelector('.all [data-q="orderstamp"]') || {}).textContent };
  });
  const sc = ord.order.map((o) => o.score);
  const firstNull = sc.findIndex((v) => v == null);
  const byScore = sc.every((v, i) => i === 0 || v == null || (sc[i - 1] != null && v <= sc[i - 1]));
  const nullsLast = firstNull < 0 || sc.slice(firstNull).every((v) => v == null);
  line(ord.pressed === 'true' && byScore && nullsLast && Math.abs(ord.mine - sc[0]) < 1e-9 && /interquartile range/.test(ord.tip) && ord.stamp === 'derived',
    '"most different first" orders the strips by score', 'contact jumps by session, first five: ' + ord.order.slice(0, 5).map((o) => o.label + ' ' + (o.score == null ? 'none' : o.score.toFixed(2))).join(', ') + ' (top recomputed ' + ord.mine.toFixed(2) + ')');
  await page.click(ctl('order'));
  await pick('which', 'near');

  /* ================================================================ windows */
  /* dragging a divider resizes, the sizes are stored and survive a reload, a double-click resets them */
  const stage0 = await rect('.all-stage'), rows0 = await sizesOf('all.rows'), prev0 = await rect('.all-prevp');
  await dragBy('.all > .gutter', 0, -70);
  await dragBy('.all-stage > .gutter', 60, 0);
  const stage1 = await rect('.all-stage'), rows1 = await sizesOf('all.rows'), prev1 = await rect('.all-prevp'), stageSizes1 = await sizesOf('all.stage');
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}'));
  line(Math.abs(stage0.h - stage1.h - 70) <= 2 && rows1[0] < rows0[0] && Math.abs(prev1.w - prev0.w - 60) <= 2 && !!kept['all.rows'] && !!kept['all.stage'],
    'dragging a divider resizes the windows and the sizes are stored', 'stage ' + Math.round(stage0.h) + ' to ' + Math.round(stage1.h) + ' px high; box ' + Math.round(prev0.w) + ' to ' + Math.round(prev1.w) + ' px wide; stored keys: ' + Object.keys(kept).join(', '));
  await page.reload(); await ready(); await settle(400);
  const afterR = await page.evaluate(() => ({ mode: window.BENCH.state.mode, rows: window.BENCH.splitOf('all.rows').sizes(), stage: window.BENCH.splitOf('all.stage').sizes(), hint: !!document.querySelector('.all .stage-hint') }));
  line(afterR.mode === 'all' && afterR.rows.every((v, i) => Math.abs(v - rows1[i]) < 1e-6) && afterR.stage.every((v, i) => Math.abs(v - stageSizes1[i]) < 1e-6) && !afterR.hint,
    'divider sizes survive a reload (and the quiet line does not come back)', 'stage / lower ' + afterR.rows.map((v) => v.toFixed(3)).join(' / ') + ', box / plot ' + afterR.stage.map((v) => v.toFixed(3)).join(' / '));
  await page.dblclick('.all > .gutter'); await settle();
  await page.dblclick('.all-stage > .gutter'); await settle();
  const rowsReset = await sizesOf('all.rows'), rowsDef = await defaultsOf('all.rows'), stageReset = await sizesOf('all.stage'), stageDef = await defaultsOf('all.stage');
  const keptAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('arc.bench.layout.v1') || '{}'));
  line(rowsReset.every((v, i) => Math.abs(v - rowsDef[i]) < 1e-9) && stageReset.every((v, i) => Math.abs(v - stageDef[i]) < 1e-9) && !keptAfter['all.rows'] && !keptAfter['all.stage'],
    'a double-click on a divider puts its split back to the defaults', 'stage / lower ' + rowsReset.map((v) => v.toFixed(2)).join(' / ') + ', box / plot ' + stageReset.map((v) => v.toFixed(2)).join(' / '));

  /* a window fills the view (double-click its title) and Escape puts it back; the box's title twice */
  const viewR = await rect('.view[data-mode="all"]'), plotR0 = await rect('.all-plotp'), boxR0 = await rect('.all-prevp');
  await page.dblclick('.all-ptitle .all-by'); await settle(300);
  const filled = await rect('.all-plotp'), fillState = await page.evaluate(() => ({ cls: document.querySelector('.all-plotp').classList.contains('filled'), menu: !!window.BENCH.allView.menu(), painted: window.BENCH.allView.counts().painted }));
  await page.keyboard.press('Escape'); await settle(200);
  const unfilled = await rect('.all-plotp');
  await page.dblclick('.all-prevp .who'); await settle(250);
  const boxFilled = await rect('.all-prevp');
  await page.dblclick('.all-prevp .who'); await settle(250);
  const boxBack = await rect('.all-prevp');
  line(fillState.cls && !fillState.menu && Math.abs(filled.w - viewR.w) < 2 && Math.abs(filled.h - viewR.h) < 2 && fillState.painted > 0 && Math.abs(unfilled.w - plotR0.w) < 2 && Math.abs(unfilled.h - plotR0.h) < 2 &&
    Math.abs(boxFilled.w - viewR.w) < 2 && Math.abs(boxBack.w - boxR0.w) < 2 && Math.abs(boxBack.h - boxR0.h) < 2,
    'a window fills the view and comes back', 'plot ' + Math.round(plotR0.w) + ' x ' + Math.round(plotR0.h) + ', filled ' + Math.round(filled.w) + ' x ' + Math.round(filled.h) + ' (view ' + Math.round(viewR.w) + ' x ' + Math.round(viewR.h) + '), Escape: ' + Math.round(unfilled.w) + ' x ' + Math.round(unfilled.h) + '; box filled ' + Math.round(boxFilled.w) + ' px wide, back to ' + Math.round(boxBack.w));

  /* ================================================================ a small window: at 1366 x 700 nothing overflows */
  await page.setViewportSize({ width: 1366, height: 700 });
  await page.mouse.move(5, 5);
  await settle(400);
  const seenSmall = await page.evaluate(controlsSeen);
  // the longest readout the box can show: delivery 38's jump selected, paused on a row with an axis on a wall
  const t38s = await nearOf(38);
  await page.mouse.click(t38s.at.x, t38s.at.y); await page.mouse.move(5, 5); await settle(150);
  const wallAt = await page.evaluate(() => {
    const B = window.BENCH, it = B.allView.shown(), d = B.list[it.di], L = B.state.loop;
    B.toggle(false);
    for (let k = 0; k < d.n; k++) if (d.slot[k] >= L.s0 && d.slot[k] <= L.s1 && d.wall[k]) { B.set({ pos: d.slot[k] }, 'pos'); return { slot: d.slot[k], read: document.querySelector('.all-pv-read').textContent }; }
    return null;
  });
  await settle(150);
  const fit = await page.evaluate(() => {
    const sels = ['.top', '.side', '.all-prevp', '.all-plotp', '.all-stripp', '.all-tablep'];
    const boxes = sels.map((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { sel, l: r.left, t: r.top, r: r.right, b: r.bottom }; });
    const outside = boxes.filter((b) => b.l < 0 || b.t < 0 || b.r > innerWidth + 0.5 || b.b > innerHeight + 0.5).map((b) => b.sel);
    const overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) overlaps.push(a.sel + ' / ' + b.sel);
    }
    const wide = ['.all-pv-head', '.all-pv-foot', '.all-ptitle', '.all-lrow', '.all-say', '.all-stripp .phead', '.all-tablep .phead'].filter((sel) => { const e = document.querySelector(sel); return e.scrollWidth > e.clientWidth + 1; });
    // and no word on the box's window runs past its right edge (the window clips, so scrollWidth alone misses it)
    const pv = document.querySelector('.all-prevp').getBoundingClientRect();
    const past = [...document.querySelectorAll('.all-prevp .all-pv-head *, .all-prevp .all-pv-foot *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > pv.right + 0.5; });
    if (past.length) wide.push('.all-prevp words (' + past.map((e) => e.className || e.tagName).join(', ') + ')');
    const plot = document.querySelector('.all-plothost').getBoundingClientRect(), box = document.querySelector('.all-prevp .boxhost').getBoundingClientRect();
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, sh: document.documentElement.scrollHeight, ih: innerHeight, outside, overlaps, wide, plotH: Math.round(plot.height), plotW: Math.round(plot.width), boxW: Math.round(box.width), boxH: Math.round(box.height) };
  });
  const cs = await counts();
  line(fit.sw <= fit.iw && fit.sh <= fit.ih && !fit.outside.length && !fit.overlaps.length && !fit.wide.length && fit.plotH >= 150 && fit.boxH >= 150 && cs.painted === cs.drawn && seenSmall.stage === seen0.stage && !!wallAt && /at least/.test(wallAt.read),
    'at 1366 x 700 nothing overflows, no windows overlap, and the stage keeps its controls', 'page ' + fit.sw + ' x ' + fit.sh + ' in ' + fit.iw + ' x ' + fit.ih + '; box ' + fit.boxW + ' x ' + fit.boxH + ', plot ' + fit.plotW + ' x ' + fit.plotH + ', ' + cs.painted + ' points; stage controls ' + seenSmall.stage +
    '; readout on a wall row: "' + (wallAt ? wallAt.read.replace(/\s+/g, ' ').trim() : 'none') + '"' +
    (fit.outside.length ? ' | outside: ' + fit.outside.join(', ') : '') + (fit.overlaps.length ? ' | overlap: ' + fit.overlaps.join(', ') : '') + (fit.wide.length ? ' | wider than its box: ' + fit.wide.join(', ') : ''));
  await page.evaluate(() => window.BENCH.toggle(true));
  if (shots) {
    await settle(900);
    await page.screenshot({ path: path.join(shots, 'v2_all_small_window.png') });
    line(null, 'pictures saved', shots);
  }
  await page.setViewportSize({ width: 1680, height: 960 });

  const leftTags = await page.evaluate(() => window.BENCH.tags.count());
  line(leftTags === 0, 'no tags left behind', leftTags + ' tags');
  line(errors.length === 0, 'no script errors during the run', errors.length ? errors.join(' | ') : 'none');
  await browser.close();
  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });

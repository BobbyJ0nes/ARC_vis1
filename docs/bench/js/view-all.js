/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 11.12.26 (v2: 11.12.26). not Bobby's code. */
/* view three ~ every jump at once. the stage on top is two windows side by side: a small box looping one jump (the one
   last clicked, or for a moment the one the pointer rests on) and a scatter of one chosen jump per delivery (or every
   jump in the second, or the ones you tagged) on any two measures, grouped by session type, by what the tracker calls
   it, or by your tags. below, one dot strip per measure split by the same groups, and the plotted jumps as a table.
   a click on a point or a row selects it and loops it in the box; a double-click (or Enter) opens it in view one.
   the frame runs the loop (store.js); this view only says which stretch to loop. nothing here says what touched the ball.

   for tests and other views: B.allView
     .state()                 a copy of this view's own settings (which, group, sure, across, up, logX, logY, order,
                              sort, sel, peek, hover) plus near (from state.opts.near)
     .counts()                { deliveries, gave, selected, drawn, notShown, painted, legend: [{ key, label, n }] }
     .titles()                { x, y } the axis titles last drawn
     .screenOf(di, i)         client { x, y } of jump i of delivery di on the scatter, or null
     .stripCenter(key)        client { x, y } of a measure's strip (scrolled into view), or null
     .choose(which, near)     [{ di, i }] the jumps a "which jumps" choice gives, over every delivery
     .drawn()                 [{ di, i }] the points on the scatter now
     .shown()                 { key, di, i, label } the jump in the box, or null
     .loopOf(di, i)           { s0, s1 } the stretch the box loops for that jump (view one's, for an isolated jump)
     .stripOrder()            [{ key, label, score, gap, spread }] the strips in the order drawn
     .agreement(near)         { marked, agree }: deliveries with a tracker contact, and how many of them have the
                              "near the batter" jump within 2 rows of it
     .menu()                  { from, items: [{ key, label, on }] } for the menu open now, or null
     .MEASURES                the registry below */
(function () {
  const B = window.BENCH, N = window.NEEDLE, F = B.fmt, INK = B.INK;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const stamp = (word, title) => { const s = make('i', 'stamp', word); if (title) s.title = title; return s; };
  const whole = (unit) => (v, u) => (F.ok(v) ? F.num(v, 0) + (u ? ' ' + unit : '') : F.NIL);
  const median = (xs) => {
    if (!xs.length) return null;
    const s = xs.slice().sort((a, b) => a - b), h = s.length >> 1;
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  };
  const BEFORE = 12, AFTER = 24;     // slots looped either side of a jump's rows: the stretch view one loops for it
  const REST_MS = 150;               // how long the pointer rests on a point before the box shows that one

  /* ---------------------------------------------------------------- the measures
     each declared once. get(J, d) returns the value in the units its B.fmt format takes; k turns that into the
     unit the axes show (g from sensor steps, mph from m/s, percent from a ratio). log: a log scale is offered.
     whole: the values are counts, so equal points are spread a few pixels apart on the scatter. */
  const MEASURES = [
    { key: 'lasted', label: 'lasted', unit: 'ms', abbr: 'ms', get: (J) => J.ms, fmt: F.ms, log: true,
      tip: 'ms from the last calm row before the jump to its last row' },
    { key: 'inside', label: 'rows inside', unit: 'rows', abbr: 'rows', get: (J) => J.inside, fmt: whole('rows'), whole: true,
      tip: 'recorded rows strictly inside the jump. 0 = a clean step from one held reading to the next' },
    { key: 'swing', label: 'swing', unit: 'degrees', abbr: '°', get: (J) => J.turn, fmt: F.deg,
      tip: 'degrees between the held reading just before the jump and just after it. rotation-free, so it compares across deliveries' },
    { key: 'sizeBefore', label: 'size before', unit: 'g', abbr: 'g', k: 1 / N.G, get: (J) => J.sizeBefore, fmt: F.g,
      tip: 'size of the held reading just before the jump (median of up to 5 rows), in g' },
    { key: 'sizeAfter', label: 'size after', unit: 'g', abbr: 'g', k: 1 / N.G, get: (J) => J.sizeAfter, fmt: F.g,
      tip: 'size of the held reading just after the jump (median of up to 5 rows), in g' },
    { key: 'kept', label: 'kept', unit: 'percent', abbr: '%', k: 100, get: (J) => J.kept, fmt: F.pct, log: true,
      tip: 'size after as a share of size before' },
    { key: 'top', label: 'top reading', unit: 'g', abbr: 'g', k: 1 / N.G, get: (J) => J.top, fmt: F.g, log: true,
      tip: 'the largest size inside the jump. when an axis touched a wall it is a floor: the true peak was at least this' },
    { key: 'walls', label: 'walls', unit: 'axes', abbr: 'axes', get: (J) => J.wallAxes, fmt: whole('axes'), whole: true,
      tip: 'how many of the three axes touched a wall during the jump (0 to 3)' },
    { key: 'x', label: 'from the stumps', unit: 'm', abbr: 'm', get: (J) => J.place.x, fmt: F.m,
      tip: 'tracked position as the jump began: metres from the stumps along the pitch (noisy, tens of cm)' },
    { key: 'y', label: 'height', unit: 'm', abbr: 'm', get: (J) => J.place.y, fmt: F.m,
      tip: 'tracked height as the jump began, in m (reads about 0.2 to 0.4 m at a bounce)' },
    { key: 'vb', label: 'speed before', unit: 'mph', abbr: 'mph', k: B.MPH, get: (J) => J.speedBefore, fmt: F.mph,
      tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold before the jump (needs 6)' },
    { key: 'va', label: 'speed after', unit: 'mph', abbr: 'mph', k: B.MPH, get: (J) => J.speedAfter, fmt: F.mph,
      tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold after the jump (needs 6)' },
    { key: 'kv', label: 'kept speed', unit: 'percent', abbr: '%', k: 100, get: (J) => J.keptSpeed, fmt: F.pct, log: true,
      tip: 'speed after as a share of speed before' },
    { key: 'deflect', label: 'deflect', unit: 'degrees', abbr: '°', get: (J) => J.deflect, fmt: F.deg,
      tip: 'degrees between the fitted direction of travel before the jump and after it' },
    { key: 'gap', label: 'gap to next', unit: 'ms', abbr: 'ms', get: (J) => J.gapNext, fmt: F.ms, log: true,
      tip: 'ms from the end of this jump to the start of the next one' },
    { key: 'when', label: 'when', unit: 'ms from jump 1', abbr: 'ms', get: (J) => J.when, fmt: (v, u) => F.ms(v, u, true),
      tip: 'ms from the start of jump 1 to the start of this jump. negative = earlier' },
    { key: 'speed', label: 'recorded speed of the delivery', short: 'delivery speed', unit: 'mph', abbr: 'mph', get: (J, d) => d.speed,
      fmt: (v, u) => (F.ok(v) ? F.num(v, 1) + (u ? ' mph' : '') : F.NIL),
      tip: 'the release speed recorded for the delivery: one value per delivery, the same for each of its jumps' }
  ];
  const byKey = {};
  MEASURES.forEach((m) => { byKey[m.key] = m; });
  const rawOf = (m, p) => { const v = m.get(p.J, p.d); return F.ok(v) ? v : null; };
  const axisOf = (m, p) => { const v = rawOf(m, p); return v == null ? null : v * (m.k || 1); };
  const titleOf = (m, log) => m.label + ' (' + m.unit + (log ? ', log scale' : '') + ')';

  /* ---------------------------------------------------------------- the groups (colours: brief, section 7) */
  const GROUPINGS = {
    session: {
      label: 'session type', stamp: null,
      tip: 'pad or batpad session. context, not a label of what touched the ball, and confounded with the session itself',
      groups: [
        { key: 'pad', label: 'pad session', short: 'pad', say: 'from pad sessions', ink: INK.pad },
        { key: 'batpad', label: 'batpad session', short: 'batpad', say: 'from the batpad session', ink: INK.bat }
      ],
      of: (p) => p.d.session
    },
    tracker: {
      label: 'tracker calls it', stamp: 'tracker',
      tip: 'the supplied tracker\'s marks within 2 rows of the jump. another program\'s reading, not a label. a jump near both a contact and a bounce mark counts as contact',
      groups: [
        { key: 'contact', label: 'contact', short: 'contact', say: 'that the tracker calls contact', ink: INK.bat },
        { key: 'bounce', label: 'bounce', short: 'bounce', say: 'that the tracker calls bounce', ink: INK.pitch },
        { key: 'other', label: 'other or no mark', short: 'other or none', say: 'with another mark or none', ink: INK.other }
      ],
      of: (p) => (p.names.includes('contact') ? 'contact' : p.names.includes('bounce') ? 'bounce' : 'other')
    },
    tags: {
      label: 'your tag', stamp: 'yours',
      tip: 'what you tagged the jump as, in view one. nothing is filled in for you',
      groups: [
        { key: 'pitch', label: 'pitch', short: 'pitch', say: 'tagged pitch', ink: INK.pitch },
        { key: 'pad', label: 'pad', short: 'pad', say: 'tagged pad', ink: INK.pad },
        { key: 'bat', label: 'bat', short: 'bat', say: 'tagged bat', ink: INK.bat },
        { key: 'other', label: 'other', short: 'other', say: 'tagged other', ink: INK.other },
        { key: 'none', label: 'untagged', short: 'untagged', say: 'untagged', ink: INK.other, faded: true }
      ],
      of: (p) => (p.tag ? p.tag.what : 'none')
    }
  };

  /* ---------------------------------------------------------------- which jumps */
  const nearOf = () => (B.state.opts && F.ok(B.state.opts.near) ? B.state.opts.near : 2.6);
  const nearTip = () => 'from jump 1 on, the first jump that starts within ' + F.m(nearOf(), true, false, 1) + ' of the stumps. it uses the ball\'s recorded position only (noisy, tens of cm). the distance is set in settings, view options';
  const WHICH = [
    { key: 'near', label: 'the first jump near the batter' },
    { key: 'j1', label: 'jump 1', tip: 'the first jump at or after the end of the ball\'s flight' },
    { key: 'j2', label: 'jump 2', tip: 'the next jump after jump 1' },
    { key: 'j3', label: 'jump 3', tip: 'the next jump after jump 2' },
    { key: 'second', label: 'every jump in the second', tip: 'every jump that starts from 250 ms before jump 1 to 750 ms after it' },
    { key: 'tcontact', label: 'the jump the tracker calls contact', stamp: 'tracker', tip: 'the jump within 2 rows of the supplied tracker\'s contact mark (the nearest, if two are). another program\'s reading, not a label' },
    { key: 'tbounce', label: 'the jump the tracker calls bounce', stamp: 'tracker', tip: 'the jump within 2 rows of the supplied tracker\'s bounce mark (the nearest, if two are). another program\'s reading, not a label' },
    { key: 'tagged', label: 'jumps you have tagged', stamp: 'yours', tip: 'every jump you tagged, in any delivery' }
  ];
  const whichOf = (key) => WHICH.find((w) => w.key === key) || WHICH[0];
  const whichTip = (w) => (w.key === 'near' ? nearTip() : w.tip);

  /* ---------------------------------------------------------------- this view's settings and what they give */
  const V = {
    which: 'near', group: 'session', sure: false,
    across: 'lasted', up: 'kv', logX: false, logY: false,
    order: 'listed',   // the strips: 'listed' (the registry's order) or 'diff' (most different first)
    sort: { key: 'id', dir: 1 },
    sel: null,         // the jump last clicked (a point or a row), 'di:i'
    selAt: null,       // its first moved slot, to find it again after a rule change
    peek: null,        // the point the pointer has rested on: the box shows it meanwhile
    hover: null        // the point under the pointer now (or under a table row)
  };
  let C = null;                          // computed: see compute()
  let root = null, q = null, plotCv = null, bv = null;
  let geo = null;                        // the scatter as last drawn: margins
  let last = { painted: 0, x: '', y: '' };
  let S = null;                          // the strips as last drawn, for the pointer
  let hoverStrip = -1;
  let looping = null;                    // key of the jump whose stretch state.loop holds, while this view is on show
  let restTimer = 0, restFor;            // the pointer resting on a point (or on nothing): the box follows after REST_MS
  let hinted = false;
  let menu = null;                       // the picker menu open now: { el, from }

  /* ---------------------------------------------------------------- choosing jumps */
  function nearJump(d, n) {
    const R = d.read;
    if (R.first < 0) return null;
    for (let i = R.first; i < R.jumps.length; i++) {
      const x = R.jumps[i].place.x;
      if (F.ok(x) && x <= n + 1e-9) return R.jumps[i];
    }
    return null;
  }
  /* the jump the tracker names `type` (within 2 rows of its mark); when two are, the one nearest the mark */
  function trackerJump(d, type) {
    if (!B.others) return null;
    const marks = B.others.tracker(d).filter((m) => m.type === type);
    let best = null, bestGap = Infinity;
    for (const J of d.read.jumps) {
      if (!marks.length || !B.others.nameFor(d, J).includes(type)) continue;
      for (const m of marks) {
        const gap = m.k <= J.k0 ? J.k0 + 1 - m.k : m.k > J.k1 ? m.k - J.k1 : 0;
        if (gap < bestGap) { bestGap = gap; best = J; }
      }
    }
    return best;
  }
  function choose(which, near, dis) {
    const out = [];
    for (const di of dis) {
      const d = B.list[di], R = d.read;
      const put = (J) => { if (J) out.push({ di, d, J }); };
      if (which === 'near') put(nearJump(d, near));
      else if (/^j[123]$/.test(which)) put(R.first >= 0 ? R.jumps[R.first + +which[1] - 1] || null : null);
      else if (which === 'second') for (const J of R.jumps) { if (J.when != null && J.when >= -250 && J.when <= 750) put(J); }
      else if (which === 'tcontact') put(trackerJump(d, 'contact'));
      else if (which === 'tbounce') put(trackerJump(d, 'bounce'));
      else if (which === 'tagged') for (const t of B.tags.forDelivery(d)) put(t.jump);
    }
    return out;
  }
  /* how often the position-only choice lands on the jump the tracker calls contact, over every delivery */
  function agreement(near) {
    let marked = 0, agree = 0;
    if (!B.others || !B.others.loaded()) return { marked, agree };
    for (const d of B.list) {
      if (!B.others.tracker(d).some((m) => m.type === 'contact')) continue;
      marked++;
      const J = nearJump(d, near);
      if (J && B.others.nameFor(d, J).includes('contact')) agree++;
    }
    return { marked, agree };
  }
  /* the plot always follows the list's filter. the list's own test (session, coach note, tagged, speed band) is
     asked directly, so it never depends on which listener runs first */
  function deliveriesIn() {
    const all = B.list.map((d, i) => i);
    return B.listPasses ? all.filter((di) => B.listPasses(B.list[di])) : all;
  }
  const taggedCount = () => B.tags.all().filter((r) => B.tags.find(r)).length;

  /* everything the pictures, words and table need, from the settings */
  function compute() {
    const dis = deliveriesIn(), picked = choose(V.which, nearOf(), dis);
    const grouping = GROUPINGS[V.group], mx = byKey[V.across], my = byKey[V.up];
    const lx = V.logX && !!mx.log, ly = V.logY && !!my.log;
    const points = [], drawn = [], why = new Map();
    const miss = (reason) => why.set(reason, (why.get(reason) || 0) + 1);
    let unsure = 0;
    for (const it of picked) {
      const p = { key: it.di + ':' + it.J.i, di: it.di, d: it.d, J: it.J, tag: B.tags.get(it.d, it.J), names: B.others ? B.others.nameFor(it.d, it.J) : [] };
      if (V.group === 'tags' && V.sure && p.tag && !p.tag.sure) { unsure++; continue; }
      p.g = grouping.of(p);
      p.x = axisOf(mx, p); p.y = axisOf(my, p);
      points.push(p);
      const noX = p.x == null, noY = p.y == null;
      if (noX && noY) miss(mx === my ? 'no value for ' + mx.label : 'no value for either measure');
      else if (noX) miss('no value for ' + mx.label);
      else if (noY) miss('no value for ' + my.label);
      else if ((lx && p.x <= 0) || (ly && p.y <= 0)) miss('0 or less, on a log scale');
      else drawn.push(p);
    }
    if (unsure) why.set('your tag is unsure (sure only is on)', unsure);
    const keyed = new Map(points.map((p) => [p.key, p]));
    C = { dis, picked, points, drawn, why, keyed, grouping, mx, my, lx, ly, gave: new Set(picked.map((p) => p.di)).size };
    C.strips = stripData();
  }

  /* ---------------------------------------------------------------- the strips' numbers, and "most different first"
     score = (largest gap between two groups' medians) / (interquartile range of those groups' values pooled
     together), in the measure's own units, quartiles by linear interpolation. groups with fewer than MIN_N values
     sit out; with fewer than two groups left, or no spread, a measure has no score and goes last. */
  const MIN_N = 3;
  const ORDER_TIP = 'most different first: each strip is scored as the largest gap between two groups\' medians, divided by the interquartile range of those groups\' values pooled together (quartiles by linear interpolation), in the measure\'s own units. a group with fewer than ' + MIN_N + ' values sits out. a measure with fewer than two groups of ' + MIN_N + ' or more, or with no spread, has no score and goes last. it ranks the numbers on show; it is not a test.';
  function quantile(sorted, f) {
    const at = (sorted.length - 1) * f, lo = Math.floor(at), hi = Math.ceil(at);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
  }
  function scoreOf(sets, meds) {
    const ok = sets.map((s, i) => i).filter((i) => sets[i].length >= MIN_N);
    if (ok.length < 2) return { score: null, gap: null, spread: null, why: 'needs two groups with ' + MIN_N + ' or more values' };
    const ms = ok.map((i) => meds[i]), gap = Math.max(...ms) - Math.min(...ms);
    const pooled = [].concat(...ok.map((i) => sets[i].map((o) => o.raw))).sort((a, b) => a - b);
    const spread = quantile(pooled, 0.75) - quantile(pooled, 0.25);
    if (!(spread > 0)) return { score: null, gap, spread, why: 'no spread: the middle half of the values are all equal' };
    return { score: gap / spread, gap, spread, why: '' };
  }
  function stripData() {
    const groups = C.grouping.groups.filter((g) => C.points.some((p) => p.g === g.key));
    const out = MEASURES.map((m, at) => {
      const log = !!m.log;
      const sets = groups.map((g) => C.points.filter((p) => p.g === g.key).map((p) => ({ p, v: axisOf(m, p), raw: rawOf(m, p) })).filter((o) => o.v != null && (!log || o.v > 0)));
      const meds = sets.map((s) => median(s.map((o) => o.raw)));
      return Object.assign({ m, at, groups, sets, meds }, scoreOf(sets, meds));
    });
    if (V.order === 'diff') {
      out.sort((a, b) => {
        if (a.score == null || b.score == null) return a.score == null && b.score == null ? a.at - b.at : a.score == null ? 1 : -1;
        return b.score - a.score || a.at - b.at;
      });
    }
    return out;
  }
  const groupOf = (key) => C.grouping.groups.find((g) => g.key === key) || C.grouping.groups[C.grouping.groups.length - 1];
  const notShown = () => [...C.why.values()].reduce((a, b) => a + b, 0);

  /* ---------------------------------------------------------------- how to read each window (the "?" buttons) */
  const HELP = {
    box: ['the box', [
      'the jump you clicked on the plot, looping: from 60 ms before it to 120 ms after, the stretch view one loops for it. bright is the jump, dim is either side.',
      'rest the pointer on another point a moment and the box shows that one; it comes back when the pointer leaves.',
      'a disc is one distinct reading; a bigger disc means more samples landed there. a square frame is a reading on a wall: the true value is beyond it.',
      'a dotted line crosses samples that were lost. the ring at the centre is 1 g: a ball at rest sits on it.',
      'drag turns the box, the wheel goes closer, double-click goes home; t turns it slowly. space plays and pauses; left and right step one sample.'
    ]],
    plot: ['the plot', [
      'one dot per jump: the measure across against the measure up. its colour is its group; the legend counts the dots in each.',
      'click a dot: it keeps a ring and loops in the box on the left. double-click it, or press Enter, to open it in view one with that jump isolated.',
      'click an axis title to choose its measure; "log scale" sits at the foot of that menu when the measure has one.',
      'which jumps and the grouping are the title. the plot follows the list\'s filter; how near counts as "near the batter" is in settings, view options.',
      'a number beside a dot is one of the four deliveries with a coach note. every measure is derived: found by the rule in settings, how it reads.'
    ]],
    strips: ['one measure at a time', [
      'one strip per measure, one row per group: each dot is a jump, the white tick is the group\'s median, and the medians are written at the right.',
      'the same jumps as the plot. a measure with a log scale uses it here; values of 0 or less are left off.',
      'click a strip to put its measure across.',
      '"most different first" ranks the strips by the gap between group medians over their pooled interquartile range, and writes the score under each name. it ranks what is on show; it is not a test.'
    ]]
  };

  /* ---------------------------------------------------------------- building */
  function mount(el) {
    root = el;
    el.innerHTML = `
<div class="all" data-q="all">
  <div class="all-stage" data-q="stage">
    <section class="panel all-prevp" aria-label="the jump, looping" data-q="prevp">
      <div class="all-pv-head">
        <div class="all-pv-line"><h2 class="who" data-q="who"></h2><span class="chip" data-q="chip" title="session type: context, not a label of what touched the ball"></span><span data-q="help-box"></span></div>
        <p class="all-pv-note" data-q="note" title="coach note"></p>
        <div class="all-pv-links" data-q="links">
          <button type="button" class="link" data-act="open" title="open this delivery in view one with this jump isolated. double-clicking its point, or Enter, does the same">open in view one</button>
          <button type="button" class="link" data-act="a" aria-pressed="false">set as A</button>
          <button type="button" class="link" data-act="b" aria-pressed="false">set as B</button>
          <a class="link" data-act="explorer" target="_blank" rel="noopener noreferrer">watch in the explorer</a>
        </div>
      </div>
      <div class="boxhost" data-q="boxhost"></div>
      <div class="all-pv-foot"><div class="all-pv-read" data-q="readout"></div><div class="all-pv-play" data-q="playhost"></div></div>
    </section>
    <section class="panel all-plotp" aria-label="every jump at once" data-q="plotp">
      <header class="all-ptitle" data-q="ptitle">
        <button type="button" class="all-pick" data-q="which" aria-haspopup="menu" aria-expanded="false"></button>
        <span class="all-by">grouped by</span>
        <button type="button" class="all-pick" data-q="group" aria-haspopup="menu" aria-expanded="false"></button>
        <label class="all-check" data-q="surewrap" title="only tags you marked sure make a group. jumps with an unsure tag are left off and counted under the plot"><input type="checkbox" data-q="sure"><span>sure only</span></label>
        <span class="spacer"></span><span data-q="help-plot"></span>
      </header>
      <div class="all-lrow" data-q="lrow">
        <button type="button" class="all-axis all-axis-y" data-q="ytitle" aria-haspopup="menu" aria-expanded="false"></button>
        <div class="all-legend" data-q="legend"></div>
      </div>
      <div class="all-plothost" data-q="plothost">
        <button type="button" class="all-axis all-axis-x" data-q="xtitle" aria-haspopup="menu" aria-expanded="false"></button>
      </div>
      <div class="all-say" data-q="say" aria-live="polite"></div>
    </section>
  </div>
  <div class="all-lower" data-q="lower">
    <section class="panel all-stripp" aria-label="one measure at a time" data-q="stripp">
      <header class="phead"><h2 data-q="striptitle">one measure at a time</h2><span data-q="help-strips"></span><i class="stamp" data-q="orderstamp">derived</i><span class="spacer"></span><button type="button" class="tog" data-q="order" aria-pressed="false">most different first</button></header>
      <div class="all-striphost" data-q="striphost"><canvas data-q="strips" role="img"></canvas></div>
    </section>
    <section class="panel all-tablep" aria-label="the jumps plotted, as a table" data-q="tablep">
      <header class="phead"><h2 data-q="tabletitle">the jumps plotted</h2><span class="sub" data-q="tsub"></span><span class="spacer"></span><span class="hint">click a row to loop it · double-click or Enter: open in view one · click a header to sort</span></header>
      <div class="table-wrap" data-q="wrap"><table class="parts all-table" data-q="table"><thead></thead><tbody></tbody></table></div>
    </section>
  </div>
</div>
<div class="all-tip" data-q="tip" role="tooltip" hidden></div>`;
    q = {};
    el.querySelectorAll('[data-q]').forEach((n) => { q[n.dataset.q] = n; });
    plotCv = make('canvas');
    plotCv.setAttribute('role', 'img');
    plotCv.tabIndex = 0;
    q.plothost.prepend(plotCv);
    B.fillHost(q.plothost, plotCv);

    // the windows: the stage against the lower row, the box against the plot, the strips against the table
    B.split(q.all, { dir: 'col', key: 'all.rows', sizes: [0.62, 0.38], min: [300, 150] });
    B.split(q.stage, { dir: 'row', key: 'all.stage', sizes: [0.24, 0.76], min: [250, 380] });
    B.split(q.lower, { dir: 'row', key: 'all.lower', sizes: [0.38, 0.62], min: [300, 320] });
    B.fillable(q.prevp, q.who);
    B.fillable(q.plotp, q.ptitle);
    B.fillable(q.stripp, q.striptitle);
    B.fillable(q.tablep, q.tabletitle);

    // the box: one jump looping on the frame's loop, with play / pause and pace and the loop's progress line
    bv = B.BoxView(q.boxhost);
    q.playhost.append(B.playControl());
    B.loopBar(q.prevp);
    q.links.querySelector('[data-act="explorer"]').title = B.EXPLORER_TIP;
    q['help-box'].append(B.helpButton(...HELP.box));
    q['help-plot'].append(B.helpButton(...HELP.plot));
    q['help-strips'].append(B.helpButton(...HELP.strips));
    q.order.title = ORDER_TIP;
    q.orderstamp.title = ORDER_TIP;

    wire();
    B.on(listen);
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => { if (visible()) { B.schedule('all-plot', drawPlot); B.schedule('all-strips', drawStrips); } });
      ro.observe(q.plothost); ro.observe(q.striphost);
    }
  }

  function wire() {
    // the pickers: the plot's title line and the two axis titles. a double-click on the title line fills the window,
    // so the second click of a double-click leaves the menu as it is
    const picker = (btn, sections, pick) => btn.addEventListener('click', (e) => { if (e.detail > 1) return; openMenu(btn, sections(), pick); });
    picker(q.which, whichMenu, (k) => { if (k !== V.which) { V.which = k; V.hover = V.peek = null; refresh(true); } });
    picker(q.group, groupMenu, (k) => { if (k !== V.group) { V.group = k; refresh(true); } });
    picker(q.xtitle, () => axisMenu('x'), (k) => axisPick('x', k));
    picker(q.ytitle, () => axisMenu('y'), (k) => axisPick('y', k));
    q.sure.addEventListener('change', () => { V.sure = q.sure.checked; refresh(true); });
    q.order.addEventListener('click', () => {
      V.order = V.order === 'diff' ? 'listed' : 'diff';
      q.striphost.scrollTop = 0;
      refresh();
    });
    document.addEventListener('pointerdown', (e) => { if (menu && !menu.el.contains(e.target) && !menu.from.contains(e.target)) closeMenu(); }, true);

    // the box's four links act on the jump in the box
    q.links.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'), it = shown();
      if (!b || !it) return;
      if (b.dataset.act === 'open') openInOne(it);
      else sendTo(b.dataset.act, it);
    });

    // the scatter: hover reads, a rest of REST_MS shows the point in the box, click selects, double-click opens
    plotCv.addEventListener('pointermove', (e) => {
      const p = pointAt(e);
      plotCv.style.cursor = p ? 'pointer' : 'default';
      if (p) showPointTip(p, e.clientX, e.clientY); else hideTip();
      setHover(p ? p.key : null);
      rest(p ? p.key : null);
    });
    plotCv.addEventListener('pointerleave', () => { hideTip(); setHover(null); unpeek(); });
    plotCv.addEventListener('click', (e) => { const p = pointAt(e); if (p && p.key !== V.sel) select(p.key, false); });
    plotCv.addEventListener('dblclick', (e) => { const p = pointAt(e); if (p) openInOne(p); });

    q.strips.addEventListener('pointermove', stripMove);
    q.strips.addEventListener('pointerleave', () => { hideTip(); if (hoverStrip !== -1) { hoverStrip = -1; B.schedule('all-strips', drawStrips); } });
    q.strips.addEventListener('click', (e) => { const at = stripAt(e); if (at) setAcross(at.m.key); });

    // the table: a row selects like a point; double-click or Enter opens; up / down move between rows
    const tbody = q.table.tBodies[0];
    tbody.addEventListener('click', (e) => { const p = rowPoint(e.target); if (p && p.key !== V.sel) select(p.key, true); });
    tbody.addEventListener('focusin', (e) => { const p = rowPoint(e.target); if (p && p.key !== V.sel) select(p.key, true); });
    tbody.addEventListener('dblclick', (e) => { const p = rowPoint(e.target); if (p) openInOne(p); });
    tbody.addEventListener('keydown', (e) => {
      const tr = e.target.closest && e.target.closest('tr[data-key]');
      if (!tr || e.target !== tr) return;
      if (e.key === 'Enter') { const p = rowPoint(tr); if (p) openInOne(p); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const next = e.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling;
        if (next) { next.focus({ preventScroll: true }); scrollRow(next); }
      } else return;
      e.preventDefault(); e.stopPropagation();       // up / down stay in the table, never move the list
    });
    tbody.addEventListener('mouseover', (e) => { const p = rowPoint(e.target); if (p && p.key !== V.hover) setHover(p.key); });
    q.table.addEventListener('mouseleave', () => setHover(null));
    q.table.tHead.addEventListener('click', (e) => {
      const th = e.target.closest('th[data-key]');
      if (!th) return;
      const key = th.dataset.key;
      V.sort = { key, dir: V.sort.key === key ? -V.sort.dir : 1 };
      renderTable();
    });
  }
  const rowPoint = (target) => { const tr = target.closest && target.closest('tr[data-key]'); return tr && C ? C.keyed.get(tr.dataset.key) || null : null; };

  /* across = key; when that measure is already up, the two swap so the plot never shows one measure twice by surprise */
  function setAcross(key) {
    if (key === V.across) return;
    if (key === V.up) { V.up = V.across; const l = V.logY; V.logY = V.logX; V.logX = l; }
    V.across = key;
    refresh(true);
  }
  function setUp(key) {
    if (key === V.up) return;
    if (key === V.across) { V.across = V.up; const l = V.logX; V.logX = V.logY; V.logY = l; }
    V.up = key;
    refresh(true);
  }
  function axisPick(axis, key) {
    if (key === '#log') { if (axis === 'x') V.logX = !V.logX; else V.logY = !V.logY; refresh(true); return; }
    if (axis === 'x') setAcross(key); else setUp(key);
  }

  /* the point under the pointer (or a table row's): a light ring on the plot, its row lit */
  function setHover(key) {
    if (key === V.hover) return;
    V.hover = key;
    markRows(false);
    B.schedule('all-plot', drawPlot);
  }

  /* ---------------------------------------------------------------- the box: which jump, and its loop */
  function jumpOfKey(key) {
    if (!key) return null;
    const [di, i] = key.split(':').map(Number), d = B.list[di], J = d && d.read.jumps[i];
    return J ? { key, di, d, J } : null;
  }
  /* the jump in the box: the one the pointer rests on, else the one last clicked, else the first plotted */
  const shownKey = () => V.peek || V.sel || (C && C.drawn.length ? C.drawn[0].key : null);
  const shown = () => jumpOfKey(shownKey());
  function loopOf(it) {
    const d = it.d, lo = d.slot[0], hi = d.slot[d.n - 1];
    return { s0: clamp(d.slot[it.J.k0] - BEFORE, lo, hi), s1: clamp(d.slot[it.J.k1] + AFTER, lo, hi) };
  }
  /* loop the jump in the box, on its delivery's clock, unless it loops already. force: start again from its first slot */
  function syncLoop(force) {
    const it = shown();
    if (!it) return;
    const w = loopOf(it), L = B.state.loop;
    if (!force && looping === it.key && L && L.s0 === w.s0 && L.s1 === Math.max(w.s0 + 1, w.s1)) return;
    looping = it.key;
    B.setLoop(w.s0, w.s1);
  }
  function select(key, fromTable) {
    clearTimeout(restTimer); restTimer = 0; restFor = undefined;
    const it = jumpOfKey(key);
    V.sel = it ? it.key : null;
    V.selAt = it ? it.J.at : null;
    V.peek = null;
    markRows(!fromTable);
    renderPreview();
    B.schedule('all-plot', drawPlot);
  }
  /* the pointer is on point `key` (or on nothing). after it rests REST_MS the box shows that point; resting on nothing,
     or on the selected point, brings the selection back */
  function rest(key) {
    const want = key && key !== V.sel ? key : null;
    if (want === V.peek) { clearTimeout(restTimer); restTimer = 0; restFor = undefined; return; }
    if (restTimer && restFor === want) return;          // already waiting on this one
    clearTimeout(restTimer);
    restFor = want;
    restTimer = setTimeout(() => { restTimer = 0; restFor = undefined; V.peek = want; renderPreview(); }, REST_MS);
  }
  function unpeek() {
    clearTimeout(restTimer); restTimer = 0; restFor = undefined;
    if (V.peek) { V.peek = null; renderPreview(); }
  }
  /* after a rule change a jump's index can change: find the selection again by its first moved slot */
  function refind() {
    V.peek = V.hover = null;
    if (!V.sel) return;
    const di = +V.sel.split(':')[0], d = B.list[di], at = B.partAt(d, N.rowAt(d, V.selAt));
    if (at.kind === 'jump') { V.sel = di + ':' + at.i; V.selAt = d.read.jumps[at.i].at; }
    else V.sel = V.selAt = null;
  }

  function renderPreview() {
    if (!q) return;
    const it = shown();
    sayPreview(it);
    if (!visible()) return;
    syncLoop(false);
    drawBox(); readout();
  }
  function sayPreview(it) {
    q.who.textContent = it ? B.jumpLabel(it.d, it.J) : 'no jump plotted';
    q.chip.textContent = it ? it.d.session : '';
    q.chip.hidden = !it;
    q.note.textContent = it && it.d.note ? '“' + it.d.note + '”' : '';
    q.note.hidden = !(it && it.d.note);
    q.links.querySelectorAll('button').forEach((b) => { b.disabled = !it; });
    const ex = q.links.querySelector('[data-act="explorer"]');
    if (it) { ex.href = B.explorerUrl(it.d); ex.removeAttribute('aria-disabled'); }
    else { ex.removeAttribute('href'); ex.setAttribute('aria-disabled', 'true'); }
    sayAB(it);
  }
  /* "set as A" reads as pressed while that jump is A */
  function sayAB(it) {
    if (it === undefined) it = shown();
    for (const ab of ['a', 'b']) {
      const b = q.links.querySelector('[data-act="' + ab + '"]'), c = B.state[ab], AB = ab.toUpperCase();
      const on = !!(it && c && c.di === it.di && c.kind === 'jump' && c.i === it.J.i);
      b.setAttribute('aria-pressed', String(on));
      b.title = on ? 'this jump is ' + AB + ' in view two' : 'compare it in view two, as ' + AB + (c ? ' (' + AB + ' is now ' + c.label + ')' : '');
    }
  }
  function drawBox() {
    const it = shown();
    if (!it) { bv.set({ items: [] }); return; }
    const d = it.d, mine = looping === it.key, L = mine ? B.state.loop : loopOf(it);
    const r0 = N.rowFrom(d, L.s0), r1 = N.rowAt(d, L.s1);
    bv.set({ items: [{ d, k0: r0, k1: Math.max(r0, r1), now: mine ? B.nowOf(d, B.state.pos) : null, focus: [it.J.k0, it.J.k1], ink: 'recorded' }] });
  }
  /* now, as numbers: time from jump 1 and size in g, the three axes small under it ("at least" on a wall) */
  function readout() {
    const it = shown();
    if (!it || looping !== it.key) { q.readout.replaceChildren(); return; }
    const d = it.d, now = B.nowOf(d, B.state.pos), k = now.k, rel = (Math.floor(B.state.pos) - d.zero) * 5;
    // two parts that keep together, so a narrow box wraps the line between them, never inside one
    const big = make('div', 'rd-main'), when = make('span', 'rd-part'), size = make('span', 'rd-part');
    when.append(make('b', null, rel === 0 ? 'at jump 1' : F.ms(rel, true, true)), document.createTextNode(rel === 0 ? '' : ' from jump 1'), make('span', 'rd-sep', '·'));
    size.append(document.createTextNode('size '), make('b', null, (d.wall[k] ? 'at least ' : '') + F.g(d.size[k], true)));
    big.append(when, size);
    const small = make('div', 'rd-axes');
    if (now.missing) small.append(make('span', 'rd-gone', 'lost slot; the last sample:'));
    const axis = (name, bit, v) => { const s = make('span', 'rd-ax'); s.append(make('i', null, name), document.createTextNode(' ' + (d.wall[k] & bit ? 'at least ' : '') + F.g(v, false, true))); return s; };
    small.append(axis('ax', 1, d.ax[k]), axis('ay', 2, d.ay[k]), axis('az', 4, d.az[k]), make('span', 'rd-unit', 'g'));
    q.readout.replaceChildren(big, small);
  }

  /* ---------------------------------------------------------------- opening and sending */
  function openInOne(p) {
    hideTip(); closeMenu();
    const d = p.d, J = p.J, sec = B.second(d), a = d.slot[J.k0], b = d.slot[J.k1];
    let view = sec;
    if (a < sec.s0 || b > sec.s1) { const half = (sec.s1 - sec.s0) / 2, c = (a + b) / 2; view = { s0: c - half, s1: c + half }; }
    B.set({ mode: 'one', di: p.di, pick: B.pickOf(p.di, 'jump', J.i), pos: J.at, view }, 'mode');
  }
  function sendTo(ab, p) { B.set({ [ab]: B.clipOf(B.pickOf(p.di, 'jump', p.J.i)) }, ab); }

  /* ---------------------------------------------------------------- the picker menus
     one menu at a time, under its button (above it when there is no room below). arrows move, Enter or a click
     picks, Escape or a press elsewhere closes. a second click on the same button closes it too. */
  function whichMenu() {
    const loaded = !!(B.others && B.others.loaded());
    const item = (k) => {
      const w = whichOf(k), off = !loaded && w.stamp === 'tracker';
      return { key: k, label: w.label, stamp: w.stamp, on: V.which === k, disabled: off,
        tip: off ? 'data/others.js is missing, so there are no tracker marks' : whichTip(w), aside: k === 'near' ? 'within ' + F.m(nearOf(), true, false, 1) : '' };
    };
    return [
      { head: 'by place or number', items: ['near', 'j1', 'j2', 'j3', 'second'].map(item) },
      { head: 'by the tracker\'s marks', items: ['tcontact', 'tbounce'].map(item) },
      { head: 'by your tags', items: ['tagged'].map(item) }
    ];
  }
  function groupMenu() {
    return [{ head: 'grouped by', items: Object.entries(GROUPINGS).map(([k, g]) => ({ key: k, label: g.label, stamp: g.stamp, tip: g.tip, on: V.group === k })) }];
  }
  function axisMenu(axis) {
    const cur = axis === 'x' ? V.across : V.up, other = axis === 'x' ? V.up : V.across, m = byKey[cur];
    const otherName = axis === 'x' ? 'up' : 'across';
    return [
      { head: axis === 'x' ? 'measure across' : 'measure up', items: MEASURES.map((mm) => ({
        key: mm.key, label: titleOf(mm, false), on: mm.key === cur, aside: mm.key === other ? otherName : '',
        tip: mm.tip + (mm.key === other ? '. it is ' + otherName + ' now: choosing it swaps the two axes' : '') })) },
      { check: true, items: m.log ? [{ key: '#log', label: 'log scale', on: axis === 'x' ? V.logX : V.logY, tip: 'a log scale for ' + m.label + '. values of 0 or less are left off and counted under the plot' }] : [] }
    ];
  }
  function openMenu(from, sections, pick) {
    const again = menu && menu.from === from;
    closeMenu();
    if (again) return;
    hideTip();
    const el = make('div', 'all-menu');
    el.setAttribute('role', 'menu');
    el.setAttribute('aria-label', from.getAttribute('aria-label') || from.textContent);
    for (const sec of sections) {
      if (!sec.items.length) continue;
      const box = make('div', 'all-msec' + (sec.check ? ' foot' : ''));
      box.setAttribute('role', 'group');
      if (sec.head) { box.setAttribute('aria-label', sec.head); box.append(make('div', 'all-mhead', sec.head)); }
      for (const it of sec.items) {
        const b = make('button', 'all-mitem' + (sec.check ? ' check' : ''));
        b.type = 'button';
        b.setAttribute('role', sec.check ? 'menuitemcheckbox' : 'menuitemradio');
        b.setAttribute('aria-checked', String(!!it.on));
        b.dataset.key = it.key;
        b.disabled = !!it.disabled;
        if (it.tip) b.title = it.tip;
        b.append(make('span', 'all-mlabel', it.label));
        if (it.stamp) b.append(stamp(it.stamp));
        if (it.aside) b.append(make('span', 'all-maside', it.aside));
        b.addEventListener('click', () => { closeMenu(true); pick(it.key); });
        box.append(b);
      }
      el.append(box);
    }
    el.addEventListener('keydown', menuKeys);
    root.append(el);
    menu = { el, from };
    from.setAttribute('aria-expanded', 'true');
    const r = from.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let top = r.bottom + 4;
    if (top + h > innerHeight - 8) top = r.top - 4 - h >= 8 ? r.top - 4 - h : Math.max(8, innerHeight - 8 - h);
    el.style.left = clamp(r.left, 8, Math.max(8, innerWidth - w - 8)) + 'px';
    el.style.top = top + 'px';
    const first = el.querySelector('.all-mitem[aria-checked="true"]:not(:disabled)') || el.querySelector('.all-mitem:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
  }
  function closeMenu(refocus) {
    if (!menu) return false;
    const m = menu;
    menu = null;
    m.el.remove();
    m.from.setAttribute('aria-expanded', 'false');
    if (refocus) m.from.focus({ preventScroll: true });
    return true;
  }
  function menuKeys(e) {
    if (!menu) return;
    const items = [...menu.el.querySelectorAll('.all-mitem:not(:disabled)')], n = items.length, at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown';
      items[at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : -1) + n) % n].focus();
    } else if (e.key === 'Home') items[0].focus();
    else if (e.key === 'End') items[n - 1].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu(true);
    else if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); return; }     // the item's own click picks it
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  /* ---------------------------------------------------------------- words and controls */
  const visible = () => !!root && !root.hidden && B.state.mode === 'all';

  /* fromControl: a setting of this view changed, so the table starts again from its top */
  function refresh(fromControl) {
    if (!root) return;
    compute();
    syncControls(); renderLegend(); renderSay(); renderTable();
    if (fromControl === true) q.wrap.scrollTop = 0;
    renderPreview();
    if (visible()) { drawPlot(); drawStrips(); }
  }

  function syncControls() {
    const w = whichOf(V.which), g = GROUPINGS[V.group];
    q.which.replaceChildren(make('span', null, w.label), ...(w.stamp ? [' ', stamp(w.stamp)] : []));
    q.which.title = 'which jumps: ' + whichTip(w) + '. click to choose';
    q.which.setAttribute('aria-label', 'which jumps: ' + w.label);
    q.group.replaceChildren(make('span', null, g.label), ...(g.stamp ? [' ', stamp(g.stamp)] : []));
    q.group.title = 'grouped by ' + g.label + ': ' + g.tip + '. click to choose';
    q.group.setAttribute('aria-label', 'grouped by: ' + g.label);
    q.sure.checked = V.sure;
    q.surewrap.hidden = V.group !== 'tags';
    q.order.setAttribute('aria-pressed', String(V.order === 'diff'));
    sayAxes();
  }
  function sayAxes() {
    for (const [btn, m, log, name] of [[q.xtitle, C.mx, C.lx, 'across'], [q.ytitle, C.my, C.ly, 'up']]) {
      btn.textContent = titleOf(m, log);
      btn.title = m.tip + '. click to choose the measure ' + name + (m.log ? ', or a log scale' : '');
      btn.setAttribute('aria-label', name + ': ' + titleOf(m, log) + '. choose the measure ' + name);
    }
  }

  function swatchOf(g, unsure) {
    const s = make('span', 'all-sw' + (g.faded ? ' faded' : '') + (unsure ? ' unsure' : ''));
    s.style.color = g.ink;
    return s;
  }
  function legendCounts() {
    return C.grouping.groups.map((g) => ({ key: g.key, label: g.label, n: C.drawn.filter((p) => p.g === g.key).length }));
  }
  function renderLegend() {
    const el = q.legend, gr = C.grouping;
    el.replaceChildren();
    const head = make('span', 'all-lhead', gr.label);
    head.title = gr.tip;
    el.append(head);
    if (gr.stamp) el.append(stamp(gr.stamp));
    legendCounts().forEach((c, i) => {
      const g = gr.groups[i], item = make('span', 'all-litem');
      item.dataset.group = g.key;
      item.append(swatchOf(g), make('span', null, c.label), make('span', 'num all-n', String(c.n)));
      el.append(item);
    });
    if (V.group === 'tags') el.append(make('span', 'all-lnote', 'filled: sure · ring: unsure'));
    el.append(stamp('derived', 'every measure here is found by the rule in settings, how it reads'));
  }

  /* the compact block under the plot: what is drawn and what is not, the sentence, and the cautions */
  function renderSay() {
    const out = [];
    const count = make('p', 'all-count', C.drawn.length + ' of ' + C.picked.length + (C.picked.length === 1 ? ' jump' : ' jumps') + ' drawn, from ' + C.gave + ' of ' + C.dis.length + ' deliveries' + (C.dis.length < B.list.length ? ' (the list\'s filter)' : ''));
    const total = notShown();
    if (total) {
      const parts = [...C.why.entries()];
      count.append(make('span', 'rd-sep', '·'), make('span', 'all-miss', total + ' not shown: ' + (parts.length === 1 ? parts[0][0] : parts.map(([r, n]) => r + ' (' + n + ')').join(', '))));
    }
    out.push(count);
    if (!C.picked.length) out.push(make('p', 'all-empty', emptyText()));
    out.push(make('p', 'all-sentence', sentence()));
    const caution = make('p', 'all-note');
    caution.append(stamp('notes'), ' pad and batpad were different sessions. a difference between them may be the bowler or the day, not the surface.');
    out.push(caution);
    if (V.group === 'session') {
      // the recorded release speed of the deliveries behind the points, each delivery once
      const speedOf = (session) => median([...new Set(C.drawn.filter((p) => p.d.session === session).map((p) => p.d))].map((d) => d.speed).filter(F.ok));
      const p = make('p', 'all-note all-speedline'), sp = byKey.speed;
      p.append(stamp('recorded', 'the release speed recorded for each delivery'), ' recorded delivery speed, median: pad sessions ' + sp.fmt(speedOf('pad'), true) + ', batpad session ' + sp.fmt(speedOf('batpad'), true) + '. set a speed band in the list\'s filter to compare like with like.');
      out.push(p);
    }
    if (V.group === 'tracker' || V.which === 'tcontact') {
      const p = make('p', 'all-note');
      p.append(stamp('tracker'), ' the tracker marks at most one contact per delivery.');
      out.push(p);
    }
    if (V.group === 'tags') {
      const n = taggedCount();
      if (n < 5) {
        const p = make('p', 'all-note all-addtags');
        p.append(stamp('yours'), ' ' + (n === 0 ? 'no jumps are' : n === 1 ? '1 jump is' : n + ' jumps are') + ' tagged so far. grouping by your tags only becomes useful as you add tags (view one: the card).');
        out.push(p);
      }
    }
    if (V.which === 'near') {
      const ag = agreement(nearOf());
      if (ag.marked) {
        const p = make('p', 'all-note');
        p.append(stamp('tracker', 'another program\'s reading, not a label'), ' near the batter: within ' + F.m(nearOf(), true, false, 1) + ' of the stumps (settings), by recorded position only. it is the jump the tracker calls contact in ' + ag.agree + ' of the ' + ag.marked + ' deliveries with a contact mark.');
        out.push(p);
      }
    }
    if ((C.mx.whole && !C.lx) || (C.my.whole && !C.ly)) out.push(make('p', 'all-quiet', 'whole-number measures: points are spread up to 6 px sideways so equal values stay visible. the table holds the exact values.'));
    q.say.replaceChildren(...out);
  }
  function emptyText() {
    if (V.which === 'tagged') return 'no jumps tagged yet. tag jumps in view one (the card) and they appear here.';
    if (!C.dis.length) return 'no delivery passes the list\'s filter.';
    return 'no delivery gives a jump for this choice.';
  }
  /* counts per group, and each group's median on the two measures */
  function sentence() {
    const groups = C.grouping.groups, sets = groups.map((g) => C.drawn.filter((p) => p.g === g.key));
    const n = C.drawn.length;
    let s = n + (n === 1 ? ' jump' : ' jumps') + ' plotted: ' + groups.map((g, i) => sets[i].length + ' ' + g.say).join(', ') + '.';
    if (!n) return s;
    // medians only for groups that have points; an empty group already said 0 above
    const med = (m) => 'median ' + m.label + ': ' + groups.map((g, i) => (sets[i].length ? g.short + ' ' + m.fmt(median(sets[i].map((p) => rawOf(m, p))), true) : null)).filter(Boolean).join(', ');
    return s + ' ' + med(C.mx) + (C.my !== C.mx ? '; ' + med(C.my) : '') + '.';
  }

  /* ---------------------------------------------------------------- the table */
  function measureCol(m) {
    const role = m.key === V.across ? 'across' : m.key === V.up ? 'up' : '';
    return {
      key: m.key, head: m.label, unit: m.abbr + (role ? ' · ' + role : ''), tip: m.tip, chosen: !!role,
      get: (p) => rawOf(m, p), text: (p) => m.fmt(m.get(p.J, p.d), false)
    };
  }
  function tableCols() {
    const cols = [
      { key: 'id', head: 'delivery', tip: 'delivery number. a coach note, if any, shows on hover', get: (p) => p.d.id, text: (p) => String(p.d.id), name: true },
      { key: 'session', head: 'session', tip: 'session type: context, not a label of what touched the ball', get: (p) => p.d.session, text: (p) => p.d.session, name: true },
      { key: 'no', head: 'jump', tip: 'jump number: 1 is the first jump at or after the end of the ball\'s flight', get: (p) => p.J.no, text: (p) => B.jumpNo(p.J.no) }
    ];
    const first = ['when', V.across, V.up].filter((k, i, a) => a.indexOf(k) === i);
    for (const k of first) cols.push(measureCol(byKey[k]));
    for (const m of MEASURES) if (!first.includes(m.key)) cols.push(measureCol(m));
    cols.push({ key: 'tracker', head: 'tracker calls it', stamp: 'tracker', tip: 'the supplied tracker\'s marks within 2 rows of the jump. another program\'s reading, not a label', get: (p) => p.names.join(', ') || null, text: (p) => p.names.join(', ') || F.NIL, name: true });
    cols.push({ key: 'tag', head: 'your tag', stamp: 'yours', tip: 'what you tagged this jump as, in view one', get: (p) => (p.tag ? p.tag.what + (p.tag.sure ? '' : ' unsure') : null), tag: true });
    return cols;
  }
  const tie = (a, b) => a.d.id - b.d.id || a.J.i - b.J.i;
  function sortRows(rows, cols) {
    const col = cols.find((c) => c.key === V.sort.key) || cols[0], dir = V.sort.dir;
    return rows.slice().sort((a, b) => {
      const va = col.get(a), vb = col.get(b);
      if (va == null || vb == null) return va == null && vb == null ? tie(a, b) : va == null ? 1 : -1;   // missing last, either way
      const c = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      return c * dir || tie(a, b);
    });
  }
  function renderTable() {
    const cols = tableCols();
    if (!cols.some((c) => c.key === V.sort.key)) V.sort = { key: 'id', dir: 1 };
    const tr = make('tr');
    for (const c of cols) {
      const th = make('th');
      th.scope = 'col'; th.title = c.tip + '. click to sort'; th.dataset.key = c.key;
      if (c.chosen) th.classList.add('chosen');
      if (c.name) th.classList.add('word');
      if (c.tag) th.classList.add('tagh');
      if (V.sort.key === c.key) th.setAttribute('aria-sort', V.sort.dir > 0 ? 'ascending' : 'descending');
      th.append(document.createTextNode(c.head));
      if (c.stamp) th.append(' ', stamp(c.stamp));
      th.append(make('span', 'u', c.unit || ' '));
      tr.append(th);
    }
    q.table.tHead.replaceChildren(tr);
    const rows = sortRows(C.drawn, cols);
    const body = rows.map((p) => {
      const r = make('tr');
      r.dataset.key = p.key; r.tabIndex = 0;
      if (p.key === V.hover) r.classList.add('lit');
      if (p.key === V.sel) r.classList.add('sel');
      for (const c of cols) {
        if (c.tag) {
          const td = make('td', 'tagcell');
          if (p.tag) { td.append(B.swatch(p.tag), ' ' + p.tag.what + (p.tag.sure ? '' : ', unsure')); td.title = (p.tag.note || '') + ' (yours)'; }
          else { td.textContent = F.NIL; td.classList.add('nil'); }
          r.append(td);
          continue;
        }
        const text = c.text(p), td = make('td', text === F.NIL ? 'nil' : c.name ? 'pname word' : null, text);
        if (c.chosen) td.classList.add('chosen');
        if (c.key === 'id' && p.d.note) td.title = 'coach note: ' + p.d.note;
        r.append(td);
      }
      return r;
    });
    q.table.tBodies[0].replaceChildren(...body);
    q.tsub.textContent = rows.length + (rows.length === 1 ? ' row' : ' rows') + ', the same jumps as the points';
  }
  /* the selected row (accent bar) and the row under the pointer (lit); scroll: bring the selected one into view */
  function markRows(scroll) {
    const body = q.table.tBodies[0];
    body.querySelectorAll('tr.sel, tr.lit').forEach((r) => r.classList.remove('sel', 'lit'));
    const row = (key) => (key ? body.querySelector('tr[data-key="' + key + '"]') : null);
    const lit = row(V.hover), sel = row(V.sel);
    if (lit) lit.classList.add('lit');
    if (sel) { sel.classList.add('sel'); if (scroll) scrollRow(sel); }
  }
  /* bring a row into the table's own view, clear of its sticky header (never scrolls the page) */
  function scrollRow(r) {
    const wrap = q.wrap, wr = wrap.getBoundingClientRect(), rr = r.getBoundingClientRect(), head = q.table.tHead.getBoundingClientRect().height;
    if (rr.top < wr.top + head) wrap.scrollTop -= wr.top + head - rr.top;
    else if (rr.bottom > wr.top + wrap.clientHeight) wrap.scrollTop += rr.bottom - (wr.top + wrap.clientHeight);
  }

  /* ---------------------------------------------------------------- scales: clean round ticks */
  function niceStep(span, want) {
    const raw = span / Math.max(1, want), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function decimals(step) { let dp = 0; while (dp < 6 && Math.abs(Math.round(step * Math.pow(10, dp)) - step * Math.pow(10, dp)) > 1e-6) dp++; return dp; }
  function tickText(v, dp) {
    const t = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    return (v < 0 && +Math.abs(v).toFixed(dp) !== 0 ? '−' : '') + t;
  }
  function linScale(vals, want) {
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (!(hi > lo)) { const pad = Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; }
    const step = niceStep(hi - lo, want), dp = decimals(step);
    lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step;
    const ticks = [];
    for (let i = 0; lo + i * step <= hi + step * 1e-6; i++) ticks.push(+(lo + i * step).toPrecision(12));
    return { lo, hi, ticks, log: false, pos: (v) => (v - lo) / (hi - lo), text: (v) => tickText(v, dp) };
  }
  function logScale(vals, want) {
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (!(hi > lo)) { lo /= 2; hi *= 2; }
    const cand = [];
    for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) cand.push(+(m * Math.pow(10, e)).toPrecision(6));
    const a = cand.filter((c) => c <= lo * (1 + 1e-9)).pop(), b = cand.find((c) => c >= hi * (1 - 1e-9));
    let ticks = cand.filter((c) => c >= a && c <= b);
    const tens = ticks.filter((c) => Math.abs(Math.log10(c) - Math.round(Math.log10(c))) < 1e-9);
    if (ticks.length > want + 2 && tens.length >= 2) ticks = tens;
    const L0 = Math.log10(a), L1 = Math.log10(b);
    return { lo: a, hi: b, ticks, log: true, pos: (v) => (Math.log10(v) - L0) / (L1 - L0), text: (v) => tickText(v, Math.max(0, -Math.floor(Math.log10(v) + 1e-9))) };
  }
  /* a stable spread in -1..1 for each jump, so whole-number points do not pile up exactly */
  function spread(p, salt) {
    let h = (p.d.id * 2654435761 + p.J.i * 40503 + salt * 977) >>> 0;
    h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
    return (h % 2001) / 1000 - 1;
  }

  /* ---------------------------------------------------------------- the scatter */
  const R0 = 4.5;            // dot radius: 9 px across, with a 2 px ring in the surface colour
  function drawOrder(pts) {
    const rank = new Map(C.grouping.groups.map((g, i) => [g.key, (g.faded ? -100 : 0) + i]));
    return pts.slice().sort((a, b) => rank.get(a.g) - rank.get(b.g));
  }
  /* the two axis titles are buttons: y in the row above the plot, over its axis (read level, never turned); x over
     the canvas, under its ticks, centred on the plot */
  function placeAxisTitles(L, pw, w) {
    const xw = q.xtitle.offsetWidth;
    q.xtitle.style.left = Math.round(clamp(L + pw / 2 - xw / 2, 4, Math.max(4, w - xw - 4))) + 'px';
    q.xtitle.style.bottom = '3px';
  }
  function drawPlot() {
    if (!visible() || !C) return;
    const { ctx, w, h } = B.fit(plotCv);
    ctx.fillStyle = INK.surface; ctx.fillRect(0, 0, w, h);
    const mx = C.mx, my = C.my, pts = C.drawn;
    const xTitle = titleOf(mx, C.lx), yTitle = titleOf(my, C.ly);
    last = { painted: 0, x: xTitle, y: yTitle };
    plotCv.setAttribute('aria-label', 'scatter of ' + yTitle + ' against ' + xTitle + ', ' + pts.length + ' points. the table below lists them. Enter opens the jump in the box in view one.');
    geo = null;
    const T = 10, R = 16, BOT = 44;
    if (!pts.length) {
      placeAxisTitles(40, w - 56, w);
      ctx.font = '12.5px ' + B.FONT_D; ctx.fillStyle = INK.faint; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(C.picked.length ? 'no jump has a value on both measures.' : emptyText(), w / 2, h / 2);
      return;
    }
    const sx = (C.lx ? logScale : linScale)(pts.map((p) => p.x), clamp(Math.round(w / 110), 3, 10));
    const sy = (C.ly ? logScale : linScale)(pts.map((p) => p.y), clamp(Math.round(h / 60), 3, 8));
    ctx.font = '10.5px ' + B.FONT;
    const yTexts = sy.ticks.map(sy.text);
    const tw = Math.max(...yTexts.map((t) => ctx.measureText(t).width));
    const L = Math.ceil(tw) + 16;
    const pw = Math.max(40, w - L - R), ph = Math.max(40, h - T - BOT), IN = 10;
    const X = (v) => L + IN + sx.pos(v) * (pw - 2 * IN);
    const Y = (v) => T + ph - IN - sy.pos(v) * (ph - 2 * IN);
    placeAxisTitles(L, pw, w);

    // gridlines: hairline, solid, recessive. a zero line one step stronger when a linear axis spans 0
    ctx.lineWidth = 1; ctx.strokeStyle = INK.hair; ctx.beginPath();
    for (const t of sx.ticks) { const x = Math.round(X(t)) + 0.5; ctx.moveTo(x, T); ctx.lineTo(x, T + ph); }
    for (const t of sy.ticks) { const y = Math.round(Y(t)) + 0.5; ctx.moveTo(L, y); ctx.lineTo(L + pw, y); }
    ctx.stroke();
    ctx.strokeStyle = INK.hair2; ctx.beginPath();
    if (!sx.log && sx.lo < 0 && sx.hi > 0) { const x = Math.round(X(0)) + 0.5; ctx.moveTo(x, T); ctx.lineTo(x, T + ph); }
    if (!sy.log && sy.lo < 0 && sy.hi > 0) { const y = Math.round(Y(0)) + 0.5; ctx.moveTo(L, y); ctx.lineTo(L + pw, y); }
    ctx.moveTo(L + 0.5, T); ctx.lineTo(L + 0.5, T + ph + 0.5); ctx.lineTo(L + pw, T + ph + 0.5);
    ctx.stroke();

    // tick labels; along x, a label that would touch its neighbour is skipped
    ctx.fillStyle = INK.text2; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    sy.ticks.forEach((t, i) => ctx.fillText(yTexts[i], L - 6, Y(t)));
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    let right = -Infinity;
    for (const t of sx.ticks) {
      const s = sx.text(t), x = X(t), half = ctx.measureText(s).width / 2;
      if (x - half < right + 8) continue;
      ctx.fillText(s, x, T + ph + 6); right = x + half;
    }

    // points
    const jx = mx.whole && !C.lx ? Math.min(6, 0.3 * (pw - 2 * IN) / (sx.hi - sx.lo)) : 0;
    const jy = my.whole && !C.ly ? Math.min(6, 0.3 * (ph - 2 * IN) / (sy.hi - sy.lo)) : 0;
    for (const p of pts) { p.sx = X(p.x) + jx * spread(p, 1); p.sy = Y(p.y) + jy * spread(p, 2); }
    for (const p of drawOrder(pts)) { dot(ctx, p, groupOf(p.g)); last.painted++; }

    // the four deliveries with a coach note carry their number; nothing else is labelled
    const many = V.which === 'second' || V.which === 'tagged';
    ctx.font = '10.5px ' + B.FONT; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round';
    const placed = [];
    const clear = (b) => b.x0 >= L && b.x1 <= L + pw && b.y0 >= T && b.y1 <= T + ph && !placed.some((o) => b.x0 < o.x1 && o.x0 < b.x1 && b.y0 < o.y1 && o.y0 < b.y1);
    for (const p of pts) {
      if (!p.d.note) continue;
      const s = String(p.d.id) + (many ? ' j' + B.jumpNo(p.J.no) : ''), tw2 = ctx.measureText(s).width;
      // above right, below right, above left, below left: the first that touches no other label
      const tries = [[10, -9], [10, 9], [-10 - tw2, -9], [-10 - tw2, 9]].map(([dx, dy]) => ({ x0: p.sx + dx, x1: p.sx + dx + tw2, y0: p.sy + dy - 6, y1: p.sy + dy + 6 }));
      const b = tries.find(clear) || tries[0];
      placed.push(b);
      ctx.lineWidth = 3; ctx.strokeStyle = INK.surface; ctx.strokeText(s, b.x0, b.y0 + 6);
      ctx.fillStyle = INK.text; ctx.fillText(s, b.x0, b.y0 + 6);
    }

    // the point under the pointer (a light ring) and the selected one (a strong ring)
    const ring = (key, ink, width) => {
      const p = key && C.keyed.get(key);
      if (!p || p.sx == null || !C.drawn.includes(p)) return;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, R0 + 4, 0, Math.PI * 2);
      ctx.lineWidth = width; ctx.strokeStyle = ink; ctx.stroke();
    };
    if (V.hover !== V.sel) ring(V.hover, INK.text2, 1.25);
    ring(V.sel, INK.text, 2);
    geo = { L, T, pw, ph };
  }
  function dot(ctx, p, g) {
    const unsure = V.group === 'tags' && p.tag && !p.tag.sure;
    ctx.beginPath(); ctx.arc(p.sx, p.sy, R0 + 2, 0, Math.PI * 2);
    ctx.fillStyle = INK.surface; ctx.fill();
    ctx.beginPath();
    if (unsure) { ctx.arc(p.sx, p.sy, R0 - 1, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = g.ink; ctx.stroke(); }
    else { ctx.arc(p.sx, p.sy, R0, 0, Math.PI * 2); ctx.fillStyle = g.faded ? B.rgba(g.ink, 0.5) : g.ink; ctx.fill(); }
  }
  /* nearest drawn point within 13 px of the pointer (a hit area well over 24 px across) */
  function pointAt(e) {
    if (!geo || !C) return null;
    const r = plotCv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 13 * 13;
    for (const p of C.drawn) {
      if (p.sx == null) continue;
      const dd = (p.sx - x) * (p.sx - x) + (p.sy - y) * (p.sy - y);
      if (dd <= bd) { bd = dd; best = p; }
    }
    return best;
  }

  /* ---------------------------------------------------------------- the tooltip (one, for both pictures) */
  function placeTip(cx, cy) {
    const tip = q.tip;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let x = cx + 14, y = cy + 14;
    if (x + r.width > innerWidth - 6) x = cx - 14 - r.width;
    if (y + r.height > innerHeight - 6) y = cy - 14 - r.height;
    tip.style.left = Math.max(6, x) + 'px'; tip.style.top = Math.max(6, y) + 'px';
  }
  function hideTip() { if (q && q.tip) q.tip.hidden = true; }
  const tipRow = (value, label) => { const r = make('div', 'all-trow'); r.append(make('b', null, value), make('span', null, label)); return r; };
  function showPointTip(p, cx, cy) {
    const tip = q.tip, g = groupOf(p.g);
    const head = make('div', 'all-thead');
    const key = make('span', 'all-tkey'); key.style.background = g.ink;
    head.append(key, make('b', null, B.jumpLabel(p.d, p.J)));
    const kids = [head, make('div', 'all-tsub', p.d.session + ' session')];
    kids.push(tipRow(C.mx.fmt(C.mx.get(p.J, p.d), true), C.mx.label));
    if (C.my !== C.mx) kids.push(tipRow(C.my.fmt(C.my.get(p.J, p.d), true), C.my.label));
    if (p.tag) {
      const t = make('div', 'all-tline');
      t.append(B.swatch(p.tag), ' your tag: ' + p.tag.what + (p.tag.sure ? ', sure' : ', unsure') + (p.tag.note ? ' · ' + p.tag.note : ''));
      kids.push(t);
    }
    if (V.group === 'tracker' || V.which === 'tcontact' || V.which === 'tbounce') kids.push(make('div', 'all-tline', 'the tracker calls it: ' + (p.names.length ? p.names.join(', ') : 'nothing')));
    if (p.d.note) kids.push(make('div', 'all-tline', 'coach note “' + p.d.note + '”'));
    kids.push(make('div', 'all-thint', p.key === V.sel ? 'looping in the box · double-click: open in view one' : 'click: loop it in the box · double-click: open in view one'));
    tip.replaceChildren(...kids);
    placeTip(cx, cy);
  }

  /* ---------------------------------------------------------------- one measure at a time: the dot strips */
  function stripScale(vals, log) {
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (log) {
      if (!(hi > lo)) { lo /= 1.5; hi *= 1.5; }
      const a = Math.log10(lo), b = Math.log10(hi), pad = (b - a) * 0.03;
      return (v) => (Math.log10(v) - a + pad) / (b - a + 2 * pad);
    }
    if (!(hi > lo)) { const pad = Math.abs(lo) * 0.1 || 1; lo -= pad; hi += pad; }
    const pad = (hi - lo) * 0.03;
    return (v) => (v - lo + pad) / (hi - lo + 2 * pad);
  }
  function drawStrips() {
    if (!visible() || !C) return;
    const host = q.striphost, cv = q.strips, strips = C.strips, scored = V.order === 'diff';
    const groups = strips.length ? strips[0].groups : [];
    const G = Math.max(1, groups.length), n = strips.length;
    // rows of at least 10 px, so each group's median stays readable; with many groups the column scrolls
    const per = Math.floor(host.clientHeight / n);
    const rowH = clamp(Math.floor((per - 6) / G), 10, 12);
    const stripH = Math.max(30, G * rowH + 6, Math.min(per, 64));
    cv.style.height = stripH * n + 'px';
    const { ctx, w } = B.fit(cv);
    ctx.fillStyle = INK.panel; ctx.fillRect(0, 0, w, stripH * n);
    const LW = 112, RW = 74, x0 = LW, x1 = w - RW - 10;
    S = { stripH, rowH, groups, x0, x1, rows: [] };
    cv.setAttribute('aria-label', 'one dot strip per measure, a row per group, a tick at each group\'s median. click a strip to put it across.');
    if (!groups.length) {
      ctx.font = '12px ' + B.FONT_D; ctx.fillStyle = INK.faint; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('no jumps to show.', w / 2, 40);
      return;
    }
    strips.forEach((sd, i) => {
      const m = sd.m, y0 = i * stripH, isX = m.key === V.across, isY = m.key === V.up;
      if (isX || hoverStrip === i) { ctx.fillStyle = isX ? '#122019' : '#111a15'; ctx.fillRect(0, y0, w, stripH); }
      if (isX || isY) { ctx.fillStyle = isX ? INK.accent : INK.text2; ctx.fillRect(0, y0 + 3, 2, stripH - 6); }
      // the measure's name, and its unit under it. most different first: the score sits at the right of that line
      // (across / up are then shown by the bar at the left alone)
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '11.5px ' + B.FONT_D; ctx.fillStyle = INK.text;
      ctx.fillText(fitText(ctx, m.short || m.label, LW - 16), 10, y0 + stripH / 2 - 1);
      ctx.font = '10px ' + B.FONT_D; ctx.fillStyle = isX || isY ? INK.text2 : INK.faint;
      ctx.fillText(m.abbr + (m.log ? ' · log' : '') + (scored ? '' : isX ? ' · across' : isY ? ' · up' : ''), 10, y0 + stripH / 2 + 11);
      if (scored) {
        ctx.font = '9.5px ' + B.FONT; ctx.fillStyle = INK.faint; ctx.textAlign = 'right';
        ctx.fillText(sd.score == null ? F.NIL : F.num(sd.score, 2), LW - 8, y0 + stripH / 2 + 11);
        ctx.textAlign = 'left';
      }
      // the dots, one row per group
      const log = !!m.log, sets = sd.sets;
      const all = [].concat(...sets.map((s) => s.map((o) => o.v)));
      const pos = all.length ? stripScale(all, log) : null;
      const X = (v) => x0 + pos(v) * (x1 - x0);
      const ry0 = y0 + (stripH - G * rowH) / 2;
      const rows = [];
      groups.forEach((g, gi) => {
        const cy = ry0 + gi * rowH + rowH / 2, set = sets[gi];
        ctx.fillStyle = INK.hair; ctx.fillRect(x0, Math.round(cy), x1 - x0, 1);
        const r = Math.min(2.6, rowH / 2 - 1);
        for (const o of set) {
          o.x = X(o.v);
          ctx.beginPath(); ctx.arc(o.x, cy, r, 0, Math.PI * 2);
          if (V.group === 'tags' && o.p.tag && !o.p.tag.sure) { ctx.lineWidth = 1.2; ctx.strokeStyle = g.ink; ctx.stroke(); }
          else { ctx.fillStyle = B.rgba(g.ink, g.faded ? 0.35 : 0.7); ctx.fill(); }
        }
        const med = sd.meds[gi];
        if (med != null) {
          const mxp = X(med * (m.k || 1));
          ctx.fillStyle = INK.text; ctx.fillRect(Math.round(mxp - 1), cy - rowH / 2 - 1, 2, rowH + 2);
        }
        ctx.font = '9.5px ' + B.FONT; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = med != null ? INK.text : INK.faint;
        ctx.fillText(m.fmt(med, true), w - 8, cy + 0.5);
        rows.push({ g, set, med, cy });
      });
      if (!all.length) { ctx.font = '10.5px ' + B.FONT_D; ctx.fillStyle = INK.faint; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('no values', x0 + 4, y0 + stripH / 2); }
      ctx.fillStyle = INK.hair; ctx.fillRect(0, y0 + stripH - 1, w, 1);
      S.rows.push({ m, sd, y0, rows, ry0 });
    });
  }
  function fitText(ctx, s, max) {
    if (ctx.measureText(s).width <= max) return s;
    while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
    return s + '…';
  }
  function stripAt(e) {
    if (!S) return null;
    const r = q.strips.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const i = Math.floor(y / S.stripH);
    const st = S.rows[i];
    if (!st) return null;
    const gi = Math.floor((y - st.ry0) / S.rowH), row = st.rows[gi] || null;
    let near = null, bd = 6;
    if (row) for (const o of row.set) { const dd = Math.abs(o.x - x); if (dd <= bd) { bd = dd; near = o; } }
    return { i, m: st.m, st, row, near };
  }
  function stripMove(e) {
    const at = stripAt(e);
    q.strips.style.cursor = at ? 'pointer' : 'default';
    const i = at ? at.i : -1;
    if (i !== hoverStrip) { hoverStrip = i; B.schedule('all-strips', drawStrips); }
    if (!at) { hideTip(); return; }
    const m = at.m, tip = q.tip;
    const kids = [make('div', 'all-thead', titleOf(m, false))];
    for (const r of at.st.rows) {
      const line = make('div', 'all-trow');
      const key = make('span', 'all-tkey'); key.style.background = r.g.ink;
      line.append(key, make('b', null, m.fmt(r.med, true)), make('span', null, 'median, ' + r.g.label + ' · ' + r.set.length + (r.set.length === 1 ? ' jump' : ' jumps')));
      kids.push(line);
    }
    if (at.near) kids.push(make('div', 'all-tline', B.jumpLabel(at.near.p.d, at.near.p.J) + ': ' + m.fmt(at.near.raw, true)));
    if (V.order === 'diff') {
      const sd = at.st.sd;
      kids.push(make('div', 'all-tline', sd.score == null ? 'no score: ' + sd.why : 'score ' + F.num(sd.score, 2) + ': medians ' + m.fmt(sd.gap, true) + ' apart, pooled interquartile range ' + m.fmt(sd.spread, true)));
    }
    kids.push(make('div', 'all-tsub', m.tip));
    kids.push(make('div', 'all-thint', m.key === V.across ? 'this measure is across' : 'click: put it across'));
    tip.replaceChildren(...kids);
    placeTip(e.clientX, e.clientY);
  }

  /* ---------------------------------------------------------------- keys (main.js passes them on) */
  /* left / right: one sample (shift: ten) inside the box's loop, and the loop pauses */
  function step(dir, far) {
    const it = shown();
    if (!it || looping !== it.key) return;
    const d = it.d, L = B.state.loop, now = B.nowOf(d, B.state.pos);
    B.toggle(false);
    const k = clamp(now.k + dir * (far ? 10 : 1), N.rowFrom(d, L.s0), N.rowAt(d, L.s1));
    B.set({ pos: d.slot[k] }, 'pos');
  }
  function key(e) {
    if (e.key === 'Escape') {
      if (closeMenu(true)) return true;
      if (V.sel) { select(null, true); return true; }          // let go: the box goes back to the first plotted jump
      return false;
    }
    if (e.key === 'Enter') {
      // a focused button, link or row does its own thing; otherwise Enter opens the jump in the box
      if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, tr')) return false;
      const it = shown();
      if (it) { openInOne(it); return true; }
      return false;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey); return true; }
    if (e.key === 't') { B.camera.setTurning(!B.camera.turning); return true; }
    return false;
  }

  /* ---------------------------------------------------------------- listening */
  function listen(s, why) {
    if (!root || why === 'mode') return;                  // show / hide take care of it
    if (why === 'rule') { refind(); looping = null; }     // even while hidden: the selection must follow its jump
    if (!visible()) return;                               // show() refreshes everything when the view comes back
    switch (why) {
      case 'pos': case 'loop': drawBox(); readout(); break;
      case 'rule': case 'tags': case 'filter': case 'opts': refresh(); break;
      case 'a': case 'b': sayAB(); break;
      case 'delivery': syncLoop(true); break;             // the list moved now onto another delivery's clock: loop ours again
      case 'fill': closeMenu(); break;
      default: break;
    }
  }

  B.allView = {
    MEASURES,
    state: () => Object.assign(JSON.parse(JSON.stringify(V)), { near: nearOf() }),
    counts: () => (C ? { deliveries: C.dis.length, gave: C.gave, selected: C.picked.length, drawn: C.drawn.length, notShown: notShown(), painted: last.painted, legend: legendCounts() } : null),
    titles: () => ({ x: last.x, y: last.y }),
    screenOf(di, i) {
      const p = C && C.keyed.get(di + ':' + i);
      if (!p || p.sx == null || !C.drawn.includes(p)) return null;
      const r = plotCv.getBoundingClientRect();
      return { x: r.left + p.sx, y: r.top + p.sy };
    },
    stripCenter(key) {
      const i = C ? C.strips.findIndex((sd) => sd.m.key === key) : -1;
      if (i < 0 || !S) return null;
      const host = q.striphost;
      host.scrollTop = clamp(i * S.stripH - host.clientHeight / 2 + S.stripH / 2, 0, host.scrollHeight);
      const r = q.strips.getBoundingClientRect();
      return { x: r.left + (S.x0 + S.x1) / 2, y: r.top + i * S.stripH + S.stripH / 2 };
    },
    choose: (which, near) => choose(which, near == null ? nearOf() : near, B.list.map((d, i) => i)).map((it) => ({ di: it.di, i: it.J.i })),
    drawn: () => (C ? C.drawn.map((p) => ({ di: p.di, i: p.J.i })) : []),
    shown() { const it = shown(); return it ? { key: it.key, di: it.di, i: it.J.i, label: B.jumpLabel(it.d, it.J) } : null; },
    loopOf(di, i) { const d = B.list[di], J = d && d.read.jumps[i]; return J ? loopOf({ d, J }) : null; },
    stripOrder: () => (C ? C.strips.map((sd) => ({ key: sd.m.key, label: sd.m.label, score: sd.score, gap: sd.gap, spread: sd.spread })) : []),
    agreement,
    menu: () => (menu ? { from: menu.from.dataset.q, items: [...menu.el.querySelectorAll('.all-mitem')].map((b) => ({ key: b.dataset.key, label: b.querySelector('.all-mlabel').textContent, on: b.getAttribute('aria-checked') === 'true' })) } : null)
  };

  B.registerView('all', {
    mount,
    show() {
      looping = null;                                     // another view may have looped its own stretch meanwhile
      refresh();
      // the one-time line, made on first show so it is never in the page before this view has been seen
      if (!hinted) { hinted = true; B.stageHint(q.boxhost, 'all', 'click a point to loop it here'); }
    },
    hide() {
      hideTip(); closeMenu();
      clearTimeout(restTimer); restTimer = 0; restFor = undefined;
      V.hover = V.peek = null; hoverStrip = -1; looping = null;
    },
    key
  });
})();

/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 11.12.26 (v2: 11.12.26). not Bobby's code. */
/* view two ~ two clips side by side, looping in sync. a clip (B.state.a, B.state.b) is a delivery and a moment, usually
   a jump. the view's clock is relative: zero is each clip's own moment, the loop is the window either side of it
   (state.win), and each needle sits at its own moment plus the shared now (state.pos), so both step together.
   four resizable windows: the stage (the two boxes, each title its own picker), the timeline, the pitch, and the
   analysis (the sentences beside the measures table). raw axis values do not compare across deliveries, so the
   analysis leads with what does; B can be drawn in one box with A, turned as a whole to match A's held readings. */
(function () {
  const B = window.BENCH, N = window.NEEDLE, F = B.fmt;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const NAME = { a: 'A', b: 'B' }, OTHER = { a: 'b', b: 'a' };

  const HOME = { before: 30, after: 80 };     // the window, in slots either side of each moment: −150 to +400 ms
  const MIN_SPAN = 12;                        // the narrowest window: 60 ms
  const TINY = 0.03;                          // as in read.js: a reading under this (0.24 g) has no direction worth an angle
  const NEAR = 5;                             // how many deliveries the "closest in speed" group lists

  const V = { match: false, axes: false, pos: null, loop: null, menu: null, drawn: null, hinted: false };
  let root = null, q = null, tl = null, pl = null, menu = null, skipNow = false;
  let cur = { a: null, b: null }, shown = [];         // the clips as last read, and those on show (A first)
  const boxes = {};

  /* ---------------------------------------------------------------- the measures
     one row each; `get` reads a jump, `show` formats one side, `diff` formats B minus A with its unit */
  const signedDeg = (v) => (F.ok(v) ? F.signed(v, Math.abs(v) < 10 ? 1 : 0) + '°' : F.NIL);
  const signedMph = (v) => (F.ok(v) ? F.signed(v * B.MPH, 1) + ' mph' : F.NIL);
  const points = (v) => (F.ok(v) ? F.signed(v * 100, 0) + ' pts' : F.NIL);
  const count = (unit) => (v) => (F.ok(v) ? F.num(v, 0, true) + ' ' + unit : F.NIL);
  const MEASURES = [
    { key: 'lasted', name: 'lasted', unit: 'ms', get: (J) => J.ms, show: (v) => F.ms(v), diff: (v) => F.ms(v, true, true), tip: 'ms from the last calm row before the jump to its last row' },
    { key: 'inside', name: 'rows inside', unit: '', get: (J) => J.inside, show: (v) => F.num(v, 0), diff: count('rows'), tip: 'recorded rows strictly inside the jump, between its last calm row and its last row (0 = a clean step)' },
    { key: 'swing', name: 'swing', unit: '°', get: (J) => J.turn, show: (v) => F.deg(v), diff: signedDeg, tip: 'degrees between the held reading just before the jump and just after it. rotation-free, so it compares across deliveries' },
    { key: 'sizeBefore', name: 'size before', unit: 'g', get: (J) => J.sizeBefore, show: (v) => F.g(v), diff: (v) => F.g(v, true, true), tip: 'size of the held reading just before the jump (median of up to 5 rows), in g' },
    { key: 'sizeAfter', name: 'size after', unit: 'g', get: (J) => J.sizeAfter, show: (v) => F.g(v), diff: (v) => F.g(v, true, true), tip: 'size of the held reading just after the jump (median of up to 5 rows), in g' },
    { key: 'kept', name: 'kept', unit: '%', get: (J) => J.kept, show: (v) => F.pct(v), diff: points, tip: 'size after as a share of size before. the difference is in percentage points (pts): B\'s percent minus A\'s' },
    { key: 'walls', name: 'walls', unit: 'axes', get: (J) => J.wallAxes, show: (v) => F.num(v, 0), diff: count('axes'), tip: 'how many of the three axes touched a wall during the jump. any: the true peak is beyond what the sensor can say' },
    { key: 'x', name: 'from the stumps', unit: 'm', get: (J) => J.place.x, show: (v) => F.m(v), diff: (v) => F.m(v, true, true), tip: 'tracked position as the jump began: metres from the stumps along the pitch (noisy, tens of cm)' },
    { key: 'y', name: 'height', unit: 'm', get: (J) => J.place.y, show: (v) => F.m(v), diff: (v) => F.m(v, true, true), tip: 'tracked height as the jump began, in m (reads about 0.2 to 0.4 m at a bounce)' },
    { key: 'speedBefore', name: 'speed before', unit: 'mph', get: (J) => J.speedBefore, show: (v) => F.mph(v), diff: signedMph, tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold before the jump (needs 6)' },
    { key: 'speedAfter', name: 'speed after', unit: 'mph', get: (J) => J.speedAfter, show: (v) => F.mph(v), diff: signedMph, tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold after the jump (needs 6)' },
    { key: 'keptSpeed', name: 'kept speed', unit: '%', get: (J) => J.keptSpeed, show: (v) => F.pct(v), diff: points, tip: 'speed after as a share of speed before. the difference is in percentage points (pts): B\'s percent minus A\'s' },
    { key: 'deflect', name: 'deflect', unit: '°', get: (J) => J.deflect, show: (v) => F.deg(v), diff: signedDeg, tip: 'degrees between the two fitted directions of travel, before and after the jump' },
    { key: 'gapNext', name: 'gap to next', unit: 'ms', get: (J) => J.gapNext, show: (v) => F.ms(v), diff: (v) => F.ms(v, true, true), tip: 'ms from the end of this jump to the start of the next one' }
  ];
  const MEASURE = Object.fromEntries(MEASURES.map((m) => [m.key, m]));

  /* the sentences: a difference is "large" when it reaches `mark` (in the measure's own units).
     tier 1 is the jump itself, 2 the ball's motion, 3 where and when. up to three, by tier then size */
  const LARGE = [
    { key: 'lasted', tier: 1, mark: 10, say: (a, b) => 'A\'s jump lasts ' + F.ms(a, true) + ', B\'s ' + F.ms(b, true) + '.' },
    { key: 'swing', tier: 1, mark: 20, say: (a, b) => 'A swings ' + F.deg(a) + ' degrees, B ' + F.deg(b) + '.' },
    { key: 'kept', tier: 1, mark: 0.2, say: (a, b) => 'A keeps ' + F.pct(a) + ' percent of its held size, B ' + F.pct(b) + '.' },
    { key: 'keptSpeed', tier: 1, mark: 0.2, say: (a, b) => 'A keeps ' + F.pct(a) + ' percent of its speed, B ' + F.pct(b) + '.' },
    { key: 'walls', tier: 1, mark: 2, say: (a, b) => 'A touches a wall on ' + a + ' of 3 axes, B on ' + b + '.' },
    { key: 'sizeAfter', tier: 1, mark: 0.25, say: (a, b) => 'A holds ' + F.g(a, true) + ' after its jump, B ' + F.g(b, true) + '.' },
    { key: 'sizeBefore', tier: 1, mark: 0.25, say: (a, b) => 'A holds ' + F.g(a, true) + ' before its jump, B ' + F.g(b, true) + '.' },
    { key: 'inside', tier: 1, mark: 3, say: (a, b) => 'A\'s jump has ' + a + ' rows inside, B\'s ' + b + '.' },
    { key: 'speedBefore', tier: 2, mark: 4, say: (a, b) => 'A moves at ' + F.mph(a, true) + ' before its jump, B at ' + F.mph(b, true) + '.' },
    { key: 'speedAfter', tier: 2, mark: 4, say: (a, b) => 'A moves at ' + F.mph(a, true) + ' after its jump, B at ' + F.mph(b, true) + '.' },
    { key: 'deflect', tier: 2, mark: 30, say: (a, b) => 'A\'s direction of travel changes by ' + F.deg(a) + ' degrees across its jump, B\'s by ' + F.deg(b) + '.' },
    { key: 'y', tier: 3, mark: 0.3, say: (a, b) => 'A\'s jump starts ' + F.m(a, true) + ' up, B\'s ' + F.m(b, true) + '.' },
    { key: 'x', tier: 3, mark: 1, say: (a, b) => 'A\'s jump starts ' + F.m(a, true) + ' from the stumps, B\'s ' + F.m(b, true) + '.' },
    { key: 'gapNext', tier: 3, mark: 100, say: (a, b) => 'the next jump starts ' + F.ms(a, true) + ' after A\'s ends, ' + F.ms(b, true) + ' after B\'s.' }
  ];

  /* ---------------------------------------------------------------- how to read each window (the "?" buttons) */
  const HELP_STAGE = [
    'A and B are two moments, each a delivery and usually a jump. both loop in sync: zero is each clip\'s own moment, and both needles step together.',
    'click a title to choose: a coach note, the closest in speed from the other session type, or any delivery, then one of its jumps. "swap" (or x) exchanges A and B.',
    'a disc is one distinct reading; a square frame is a reading on a wall, the true value beyond it; the ring at the centre is 1 g. bright is the clip\'s jump.',
    'each ball sits in its own turn, so the raw axes do not compare across deliveries. "one box, B turned to match A" turns all of B\'s readings by one rotation: its held reading before then points along A\'s, its reading after on the same side. nothing else changes.',
    'drag turns both boxes together, the wheel goes closer, double-click goes home; t turns them slowly. the readouts are each clip\'s sample at now, as recorded.'
  ];
  const HELP_TIME = [
    'zero is each clip\'s own moment: A\'s lanes and B\'s are shifted so their moments line up. the white line is now, the same time from both moments.',
    'A parts and B parts: holds as bars, jumps as numbered marks, your tag on a marker. click a jump\'s number: that clip\'s moment moves to it.',
    'size and step, both clips overlaid in their inks, compare across deliveries. size has a line at 1 g; step has the calm and break lines.',
    'each clip\'s own ax, ay, az are a choice in settings (view options): each is in its own turn, so they do not compare.',
    'the loop is the window: 150 ms before to 400 ms after each moment at first. wheel: shorter or longer about the pointer; shift + wheel or drag the time axis: slide it; drag across the lanes: loop that stretch; double-click: back to the start.',
    'click: now moves there and keeps playing. a line never crosses a lost slot: lost slots are shaded and left empty.'
  ];
  const HELP_PLACE = [
    'where each ball was, side on and to scale: a metre is the same length both ways. A in light ink, B in pink.',
    'each ring is now: that clip\'s own moment plus the shared time. the words name both positions.',
    'each number is a jump, drawn where the ball was when it began. click one: that clip\'s moment moves to it.',
    'tracking is noisy by tens of cm, and height reads about 0.2 to 0.4 m at a bounce. hover a dot for its place; click it to move now there.'
  ];

  /* ---------------------------------------------------------------- clips */
  /* a clip's jump, from its kind and index (store.js keeps i in step when the rule changes; null when no such jump is
     left). a hold or a stretch has no jump. a clip without a kind falls back to the jump starting at its slot */
  function jumpOf(d, c) {
    if (c.kind) return c.kind === 'jump' && c.i != null ? d.read.jumps[c.i] || null : null;
    return d.read.jumps.find((J) => J.at === c.at) || null;
  }
  /* what a side holds now: { side, di, d, J, c, at, label } or null */
  function clipNow(side) {
    const c = B.state[side];
    if (!c || !B.list[c.di]) return null;
    const d = B.list[c.di], J = jumpOf(d, c);
    return { side, di: c.di, d, J, c, at: J ? J.at : c.at, label: J ? B.jumpLabel(d, J) : c.label };
  }
  /* the rows drawn bright: the jump, else the hold or stretch the clip was sent as */
  function focusOf(r) {
    if (r.J) return [r.J.k0, r.J.k1];
    const H = r.c.kind === 'hold' && r.c.i != null ? r.d.read.holds[r.c.i] : null;
    if (H) return [H.k0, H.k1];
    return r.c.kind === 'range' && r.c.k0 != null ? [r.c.k0, r.c.k1] : null;
  }
  function load(side, di, J) {
    if (J) B.set({ [side]: B.clipOf(B.pickOf(di, 'jump', J.i)) }, side);
  }
  function swap() {
    const s = B.state;
    if (s.a || s.b) B.set({ a: s.b, b: s.a }, 'a');
  }

  /* ---------------------------------------------------------------- B turned to match A
     a frame from a jump's held readings: e1 along the reading before, e2 toward the reading after (its part square to
     e1), e3 = e1 x e2. R = sum of e_k(A) f_k(B)^T sends B's frame onto A's: B's reading before then points along A's,
     and B's reading after lies in the same half-plane as A's. one rotation for every reading of B. */
  const dot = (p, r) => p[0] * r[0] + p[1] * r[1] + p[2] * r[2];
  const len = (p) => Math.hypot(p[0], p[1], p[2]);
  const cross = (p, r) => [p[1] * r[2] - p[2] * r[1], p[2] * r[0] - p[0] * r[2], p[0] * r[1] - p[1] * r[0]];
  function frameOf(J) {
    const b = J.before, a = J.after, nb = len(b);
    if (!(nb >= TINY)) return { why: 'before' };
    const e1 = b.map((v) => v / nb), along = dot(a, e1);
    const p = [a[0] - along * e1[0], a[1] - along * e1[1], a[2] - along * e1[2]], np = len(p);
    if (!(np >= TINY)) return { why: 'after' };
    const e2 = p.map((v) => v / np);
    return { e: [e1, e2, cross(e1, e2)] };
  }
  const TINY_G = () => F.g(TINY, true, false, 2);
  function reasonFor(name, why) {
    return why === 'before'
      ? name + '\'s held reading before its jump is under ' + TINY_G() + ', too small to give a direction'
      : name + '\'s reading after its jump lies within ' + TINY_G() + ' of the line of its reading before, so it gives no half-plane to match';
  }
  /* { R: 9 numbers, row-major, degrees } or { why } */
  function matchTurn(ra, rb) {
    if (!ra || !rb) return { why: 'choose A and B first' };
    for (const r of [ra, rb]) if (!r.J) return { why: NAME[r.side] + '\'s moment is not a jump' };
    const fa = frameOf(ra.J), fb = frameOf(rb.J);
    if (fa.why) return { why: reasonFor('A', fa.why) };
    if (fb.why) return { why: reasonFor('B', fb.why) };
    const R = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) R[3 * i + j] += fa.e[k][i] * fb.e[k][j];
    const degrees = Math.acos(Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2))) * 180 / Math.PI;
    return { R, degrees };
  }
  let turnNow = { why: 'choose A and B first' };
  const matched = () => V.match && !!turnNow.R;

  /* ---------------------------------------------------------------- building */
  /* one half of the stage: the box, its title (the picker), its readout; B's half also holds the swap button (it
     straddles the divider), the one switch and the stage's "?". an empty half shows its picker and one line instead */
  function halfHtml(side) {
    const X = NAME[side], b = side === 'b';
    return `
      <div class="tw-half" data-side="${side}" data-q="half-${side}">
        <div class="tw-host" data-q="host-${side}"></div>
        <div class="tw-empty" data-q="empty-${side}" hidden><p class="tw-eline" data-q="eline-${side}"></p></div>
        <div class="ov ov-top tw-title" data-q="title-${side}">
          <button type="button" class="tw-pick" data-q="pick-${side}" aria-haspopup="menu" aria-expanded="false" aria-controls="tw-menu"><span class="abs ${side}"></span><span class="tw-who" data-q="who-${side}">${X}</span><span class="tw-caret" aria-hidden="true">▾</span></button>
          <span class="chip" data-q="chip-${side}" title="session type: context, not a label of what touched the ball" hidden></span>
          <span class="cnote" data-q="note-${side}" title="coach note" hidden></span>
          ${b ? '<span class="spacer"></span><button type="button" class="tog tw-match" data-q="match" aria-pressed="false" hidden>one box, B turned to match A</button><span class="ov-help" data-q="help-stage"></span>' : ''}
        </div>
        ${b ? '<button type="button" class="btn tw-swap" data-q="swap" title="swap A and B (x)" aria-label="swap A and B" hidden>swap</button><p class="ov tw-say" data-q="matchsay" hidden></p>' : ''}
        <div class="ov ov-read" data-q="read-${side}"></div>
      </div>`;
  }

  function mount(el) {
    root = el;
    el.innerHTML = `
<div class="two" data-q="two">
  <section class="panel stagep tw-stage" aria-label="A and B, looping in sync" data-q="stage">
    <div class="tw-boxes" data-q="boxes">${halfHtml('a')}${halfHtml('b')}</div>
    <div class="tw-one" data-q="host-one" hidden></div>
    <div class="ov ov-play" data-q="playhost"></div>
  </section>
  <section class="panel timep" aria-label="timeline" data-q="timep">
    <div class="tlhost" data-q="tlhost"></div>
    <p class="tw-blank" data-q="tlblank">choose A or B to see the lanes.</p>
    <div class="ov ov-top ov-small"><h2 data-q="ttitle">timeline</h2><span class="ov-help" data-q="help-time"></span><i class="stamp" title="the lanes hold recorded samples; parts and the step lines are derived">recorded</i><span class="tw-tsub">zero is each clip's own moment</span></div>
  </section>
  <section class="panel placep" aria-label="place" data-q="placep">
    <div class="placehost" data-q="placehost"></div>
    <p class="tw-blank" data-q="plblank">choose A or B to see where the ball was.</p>
    <div class="tw-where" data-q="where" hidden></div>
    <div class="ov ov-top ov-small"><h2 data-q="ptitle">place</h2><span class="ov-help" data-q="help-place"></span></div>
  </section>
  <div class="tw-lower" data-q="lower">
    <section class="panel tw-saysp" aria-label="A against B, in words" data-q="saysp">
      <header class="phead"><h2 data-q="saystitle">A against B</h2><i class="stamp" title="from the rule in settings, how it reads">derived</i></header>
      <div class="tw-says" data-q="says" aria-live="polite"></div>
    </section>
    <section class="panel tw-measp" aria-label="measures" data-q="measp">
      <header class="phead"><h2 data-q="meastitle">measures</h2><i class="stamp" title="found by the rule in settings, how it reads, for each clip's jump">derived</i><span class="sub">each clip's jump, and B minus A</span></header>
      <div class="table-wrap" data-q="wrap"><table class="tw-table" data-q="table"><thead></thead><tbody class="ctx"></tbody><tbody class="ms"></tbody></table></div>
    </section>
  </div>
</div>`;
    q = {};
    el.querySelectorAll('[data-q]').forEach((n) => { q[n.dataset.q] = n; });

    // the four windows, the two boxes, and the sentences against the table
    B.split(q.two, { dir: 'col', key: 'two.rows', sizes: [0.40, 0.28, 0.11, 0.21], min: [200, 130, 50, 92] });
    B.split(q.boxes, { dir: 'row', key: 'two.boxes', sizes: [0.5, 0.5], min: [230, 230] });
    B.split(q.lower, { dir: 'row', key: 'two.lower', sizes: [0.4, 0.6], min: [200, 420] });
    // the stage's titles are its pickers: a click opens the menu, a double-click fills the view
    B.fillable(q.stage, q['title-a']);
    B.fillable(q.stage, q['title-b']);
    B.fillable(q.timep, q.ttitle);
    B.fillable(q.placep, q.ptitle);
    B.fillable(q.saysp, q.saystitle);
    B.fillable(q.measp, q.meastitle);

    const helpStage = B.helpButton('the two boxes', HELP_STAGE);
    q['help-stage'].append(helpStage);
    q['help-time'].append(B.helpButton('the timeline', HELP_TIME));
    q['help-place'].append(B.helpButton('place', HELP_PLACE));
    // a double-click on the switch or its "?" is two presses, not a wish to fill the view
    for (const b of [q.match, helpStage, q.swap]) b.addEventListener('dblclick', (e) => e.stopPropagation());

    for (const side of ['a', 'b', 'one']) boxes[side] = B.BoxView(q['host-' + side]);
    q.playhost.append(B.playControl());
    B.loopBar(q.stage);

    buildTimeline();
    pl = B.Place(q.placehost, {
      title: false,
      onRow: (ti, k) => { const r = shown[ti]; if (r) setPos(r.d.slot[k] - r.at); },
      onJump: (ti, i) => { const r = shown[ti]; if (r && r.d.read.jumps[i] !== r.J) load(r.side, r.di, r.d.read.jumps[i]); }
    });
    B.placeTwo = pl;             // for tests
    // over the pitch, its own readout says where the pointer is; elsewhere the words name both clips
    q.placehost.addEventListener('pointerenter', () => { q.where.hidden = true; });
    q.placehost.addEventListener('pointerleave', () => { q.where.hidden = !shown.length; });
    if (window.ResizeObserver) new ResizeObserver(() => placeWhere()).observe(q.placep);

    buildMenu();
    q.swap.addEventListener('click', swap);
    q.match.addEventListener('click', () => { V.match = !V.match; renderMatch(); drawPictures(); });
    B.on(listen);
  }

  /* the lanes that compare across deliveries get the height: size and step, both clips overlaid in their inks. above
     them each clip's parts (and the other readers' lanes when on); each clip's own axes only with the setting on,
     when size and step give up a third of their height to make room */
  const sizeLane = B.lane('size', { of: 'both', weight: 3 }), stepLane = B.lane('step', { of: 'both', weight: 3 });
  function buildTimeline() {
    const axes = (of) => ['ax', 'ay', 'az'].map((id) => B.lane(id, { of, show: () => V.axes }));
    tl = B.Timeline(q.tlhost, {
      lanes: [
        B.lane('parts', { of: 'a' }), B.lane('parts', { of: 'b' }),
        B.lane('tracker', { of: 'both' }), B.lane('sound', { of: 'both' }),
        sizeLane, stepLane,
        ...axes('a'), ...axes('b')
      ],
      zeroLabel: 'moment',
      top: 22,
      onNow: (t) => { if (skipNow) { skipNow = false; return; } setPos(t); },
      onBrush: (t0, t1) => setWin(-t0, t1),
      onView: (t0, t1) => setWin(-t0, t1),
      onReset: () => setWin(HOME.before, HOME.after),
      // a click on a jump in A's or B's parts lane moves that clip's moment there (and leaves now alone)
      onPart: (ti, kind, i) => {
        const r = shown[ti];
        if (kind !== 'jump' || !r) return;
        skipNow = true;
        if (r.d.read.jumps[i] !== r.J) load(r.side, r.di, r.d.read.jumps[i]);
      }
    });
    B.timelineTwo = tl;          // for tests
  }

  /* ---------------------------------------------------------------- the loop: the window, on the relative clock */
  /* the window either side of each moment, in whole slots; never narrower than MIN_SPAN */
  function setWin(before, after) {
    before = Math.round(before); after = Math.round(after);
    if (before + after < MIN_SPAN) {
      const mid = (after - before) / 2;
      before = Math.round(MIN_SPAN / 2 - mid); after = Math.round(mid + MIN_SPAN / 2);
    }
    const w = B.state.win;
    if (w.before !== before || w.after !== after) B.set({ win: { before, after } }, 'win');
  }
  /* the loop is the window. set it unless it is this view's already (another view may have looped its own stretch).
     `keep`: now stays where it is when it lies inside */
  function syncLoop(keep) {
    const w = B.state.win, s0 = -w.before, s1 = w.after, L = B.state.loop;
    if (L && L === V.loop && L.s0 === s0 && L.s1 === Math.max(s0 + 1, s1)) return false;
    B.setLoop(s0, s1, keep ? Math.floor(B.state.pos) : null);
    V.loop = B.state.loop;
    V.pos = B.state.pos;
    return true;
  }
  /* now, inside the loop: a click on the timeline or the pitch. the loop carries on from there */
  function setPos(t) {
    const L = B.state.loop;
    B.set({ pos: clamp(Math.round(t), L.s0, L.s1) }, 'pos');
  }
  /* left / right: one slot (shift: ten) for both needles, and the loop pauses */
  function step(dir, far) {
    const L = B.state.loop;
    B.toggle(false);
    B.set({ pos: clamp(Math.floor(B.state.pos) + dir * (far ? 10 : 1), L.s0, L.s1) }, 'pos');
  }
  const nowRel = () => Math.floor(B.state.pos);

  /* ---------------------------------------------------------------- the title menus
     one floating menu, opened from a title: coach notes, the closest in speed from the other session type (to the
     other side's delivery), then every delivery. choosing a delivery shows its jumps in the same menu */
  function buildMenu() {
    menu = make('div', 'pop tw-menu');
    menu.id = 'tw-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    document.body.append(menu);
    for (const side of ['a', 'b']) {
      q['pick-' + side].addEventListener('click', (e) => {
        e.stopPropagation();
        if (V.menu && V.menu.side === side) closeMenu(false); else openMenu(side);
      });
    }
    // a press anywhere but the menu or a title closes it
    document.addEventListener('pointerdown', (e) => { if (V.menu && !e.target.closest('.tw-menu, .tw-pick')) closeMenu(false); }, true);
    window.addEventListener('resize', () => { if (V.menu) placeMenu(); });
    // keys inside the menu stay inside it: up / down move, left or backspace go back, Escape closes
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll('[role="menuitem"]')], i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = items.length; if (n) items[i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { if (items.length) items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
      else if (e.key === 'Escape') closeMenu(true);
      else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && V.menu && V.menu.di != null) { V.menu.di = null; renderMenu(); focusMenu(); }
      else if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) items[i].click(); }
      else return;
      e.preventDefault(); e.stopPropagation();
    });
  }
  function openMenu(side) {
    closeMenu(false);
    V.menu = { side, di: null };
    q['pick-' + side].setAttribute('aria-expanded', 'true');
    renderMenu();
    menu.hidden = false;
    placeMenu();
    focusMenu();
  }
  function closeMenu(focusPick) {
    if (!V.menu) return false;
    const pick = q['pick-' + V.menu.side];
    V.menu = null;
    menu.hidden = true;
    pick.setAttribute('aria-expanded', 'false');
    if (focusPick) pick.focus({ preventScroll: true });
    return true;
  }
  /* under its title, inside the window */
  function placeMenu() {
    if (!V.menu) return;
    const r = q['pick-' + V.menu.side].getBoundingClientRect(), w = Math.min(430, innerWidth - 16);
    menu.style.width = w + 'px';
    menu.style.left = clamp(r.left, 8, innerWidth - w - 8) + 'px';
    menu.style.top = Math.round(r.bottom + 4) + 'px';
    menu.style.maxHeight = Math.max(180, innerHeight - r.bottom - 12) + 'px';
  }
  /* the item to start from. the deliveries open at their top, so the coach notes and the speed group are in sight;
     a delivery's jumps start on the one this side holds, else on jump 1 */
  function focusMenu() {
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    if (!V.menu || V.menu.di == null) {
      menu.scrollTop = 0;
      if (items[0]) items[0].focus({ preventScroll: true });
      return;
    }
    const at = menu.querySelector('[role="menuitem"].here') || menu.querySelector('[role="menuitem"][data-no="1"]') || items.find((b) => !b.classList.contains('tw-back')) || items[0];
    if (!at) return;
    at.focus({ preventScroll: true });
    if (at.scrollIntoView) at.scrollIntoView({ block: 'nearest' });
  }
  function renderMenu() {
    if (!V.menu) return;
    const { side, di } = V.menu;
    menu.setAttribute('aria-label', NAME[side] + ': ' + (di == null ? 'choose a delivery' : 'choose a jump of delivery ' + B.list[di].id));
    menu.replaceChildren(...(di == null ? deliveryPage(side) : jumpPage(side, di)));
  }
  function group(title, sub, rows, empty) {
    const g = make('div', 'tw-mgroup');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', title);
    g.append(make('p', 'tw-mtitle', title));
    if (sub) g.append(make('p', 'tw-msub', sub));
    if (rows.length) g.append(...rows); else if (empty) g.append(make('p', 'tw-mnone', empty));
    return g;
  }
  /* which sides hold delivery di (and, given a jump, that jump) */
  const holders = (di, J) => ['a', 'b'].filter((s) => cur[s] && cur[s].di === di && (!J || cur[s].J === J)).map((s) => NAME[s]).join(' ');
  function deliveryRow(side, di) {
    const d = B.list[di], b = make('button', 'tw-mi');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.dataset.di = di;
    const chip = make('span', 'chip', d.session);
    b.append(make('span', 'tw-mno', String(d.id)), chip, make('span', 'tw-msp', F.num(d.speed, 1) + ' mph'), make('span', 'tw-mnote', d.note ? '“' + d.note + '”' : ''), make('span', 'tw-min', holders(di)));
    b.title = 'delivery ' + d.id + ' (' + d.session + ' session, ' + F.num(d.speed, 1) + ' mph' + (d.note ? ', coach note “' + d.note + '”' : '') + '): show its jumps';
    if (cur[side] && cur[side].di === di) b.classList.add('here');
    b.addEventListener('click', () => { V.menu.di = di; renderMenu(); focusMenu(); });
    return b;
  }
  function deliveryPage(side) {
    const X = NAME[side], Y = NAME[OTHER[side]], head = make('div', 'tw-mhead');
    head.append(make('span', 'abs ' + side), make('b', null, X), make('span', null, 'choose a delivery, then one of its jumps'));
    const all = B.list.map((d, di) => di);
    const noted = group('coach notes', null, all.filter((di) => B.list[di].note).map((di) => deliveryRow(side, di)));
    // the closest in recorded speed to the other side's delivery, from the other session type
    const ro = cur[OTHER[side]];
    let near;
    if (!ro) near = group('closest in speed from the other session type', null, [], 'choose ' + Y + ' first: this lists the deliveries of the other session type closest to its speed.');
    else if (!F.ok(ro.d.speed)) near = group('closest in speed from the other session type', null, [], Y + '\'s delivery has no recorded speed.');
    else {
      const other = ro.d.session === 'pad' ? 'batpad' : 'pad';
      const rows = all.filter((di) => B.list[di].session === other && F.ok(B.list[di].speed))
        .sort((p, r) => Math.abs(B.list[p].speed - ro.d.speed) - Math.abs(B.list[r].speed - ro.d.speed) || B.list[p].id - B.list[r].id)
        .slice(0, NEAR).map((di) => deliveryRow(side, di));
      near = group('closest in speed from the other session type', 'to ' + Y + '\'s ' + F.num(ro.d.speed, 1) + ' mph (delivery ' + ro.d.id + ', ' + ro.d.session + '), from the ' + other + ' sessions', rows);
    }
    near.dataset.group = 'near';
    noted.dataset.group = 'noted';
    const every = group('every delivery', null, all.map((di) => deliveryRow(side, di)));
    every.dataset.group = 'every';
    const foot = make('p', 'tw-mfoot', 'session type is context, not a label of what touched the ball; the two session types were also different sessions.');
    return [head, noted, near, every, foot];
  }
  function jumpPage(side, di) {
    const d = B.list[di], head = make('div', 'tw-mhead');
    const back = make('button', 'link tw-back', 'every delivery');
    back.type = 'button';
    back.setAttribute('role', 'menuitem');
    back.title = 'back to the deliveries (left arrow)';
    back.addEventListener('click', () => { V.menu.di = null; renderMenu(); focusMenu(); });
    const chip = make('span', 'chip', d.session);
    head.append(back, make('b', null, 'delivery ' + d.id), chip, make('span', 'tw-msp', F.num(d.speed, 1) + ' mph'));
    if (d.note) head.append(make('span', 'tw-mnote', '“' + d.note + '”'));
    const rows = d.read.jumps.map((J) => {
      const b = make('button', 'tw-mi tw-mj');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.dataset.i = J.i; b.dataset.no = J.no;
      const tag = B.tags.get(d, J), mark = make('span', 'tw-mtag');
      if (tag) mark.append(B.swatch(tag));
      b.append(make('span', 'tw-mno', 'jump ' + B.jumpNo(J.no)), make('span', 'tw-mwhen', J.no === 1 ? '0 ms' : F.ms(J.when, true, true)),
        make('span', 'tw-mm', 'lasted ' + F.ms(J.ms, true)), make('span', 'tw-mm', 'swing ' + F.deg(J.turn, true)), mark, make('span', 'tw-min', holders(di, J)));
      b.title = 'load ' + B.jumpLabel(d, J) + ' into ' + NAME[side] + ' (ms from that delivery\'s jump 1)';
      if (cur[side] && cur[side].di === di && cur[side].J === J) b.classList.add('here');
      b.addEventListener('click', () => { load(side, di, J); closeMenu(true); });
      return b;
    });
    const g = group('its jumps', 'ms from jump 1, the first jump after the ball\'s flight', rows, 'no jumps under the current rule.');
    g.dataset.group = 'jumps';
    return [head, g];
  }

  /* ---------------------------------------------------------------- the stage's words */
  function renderTitle(side, r) {
    const X = NAME[side], pick = q['pick-' + side], half = q['half-' + side], empty = q['empty-' + side];
    q['chip-' + side].hidden = !r;
    q['note-' + side].hidden = !(r && r.d.note);
    half.classList.toggle('is-empty', !r);
    empty.hidden = !!r;
    if (!r) {
      // empty: the picker moves to the middle of the half, with one line on how to fill it
      q['who-' + side].textContent = X + ' · choose a delivery';
      pick.title = 'choose ' + X + ': a delivery, then one of its jumps';
      q['eline-' + side].textContent = 'choose a delivery and a jump here, or press ' + X + ' beside a delivery in the list.';
      if (pick.parentElement !== empty) empty.prepend(pick);
      return;
    }
    q['who-' + side].textContent = X + ' · ' + r.label;
    pick.title = X + ': ' + r.label + '. click to choose another delivery or jump';
    q['chip-' + side].textContent = r.d.session;
    q['note-' + side].textContent = r.d.note ? '“' + r.d.note + '”' : '';
    if (pick.parentElement !== q['title-' + side]) q['title-' + side].prepend(pick);
  }
  /* each clip's sample at now: time from its moment and size in g, the three axes small beside ("at least" on a wall).
     short, so B's fits beside play and pace in a narrow window; it wraps upward rather than run under them */
  function readout(side) {
    const r = cur[side], el = q['read-' + side];
    if (!r) { el.replaceChildren(); return; }
    const p = nowRel(), d = r.d, now = B.nowOf(d, r.at + p), k = now.k, rel = p * 5;
    const big = make('div', 'rd-main');
    big.append(make('span', 'abs ' + side), make('b', null, rel === 0 ? 'at its moment' : F.ms(rel, true, true)));
    big.append(make('span', 'rd-sep', '·'), document.createTextNode('size '), make('b', null, (d.wall[k] ? 'at least ' : '') + F.g(d.size[k], true)));
    const small = make('div', 'rd-axes');
    if (now.missing) small.append(make('span', 'rd-gone', 'no sample here; the one before:'));
    else if (side === 'b' && matched()) small.append(make('span', 'rd-gone', 'as recorded:'));
    const axis = (name, bit, v) => { const s = make('span', 'rd-ax'); s.append(make('i', null, name), document.createTextNode(' ' + (d.wall[k] & bit ? 'at least ' : '') + F.g(v, false, true))); return s; };
    small.append(axis('ax', 1, d.ax[k]), axis('ay', 2, d.ay[k]), axis('az', 4, d.az[k]), make('span', 'rd-unit', 'g'));
    el.replaceChildren(big, small);
  }
  function renderMatch() {
    turnNow = matchTurn(cur.a, cur.b);
    const can = !!turnNow.R;
    q.match.hidden = !(cur.a && cur.b);
    q.match.disabled = !can;
    q.match.setAttribute('aria-pressed', String(matched()));
    q.match.title = can
      ? 'draw A and B in one box, all of B\'s readings turned by one rotation so its held reading before points along A\'s and its reading after lies on the same side. nothing else changes'
      : 'not available: ' + turnNow.why;
    q.matchsay.textContent = can ? 'B turned as a whole by ' + F.deg(turnNow.degrees, true) + ' so its reading before lines up with A\'s; nothing else changes.' : '';
    q.matchsay.hidden = !matched();
    q.boxes.classList.toggle('is-one', matched());
  }

  /* ---------------------------------------------------------------- the pictures */
  function windowRows(r) {
    const w = B.state.win;
    return [N.rowFrom(r.d, r.at - w.before), N.rowAt(r.d, r.at + w.after)];
  }
  /* each needle at its own moment plus the shared now */
  function boxItem(r, extra) {
    const [k0, k1] = windowRows(r);
    return Object.assign({ d: r.d, k0, k1, now: B.nowOf(r.d, r.at + nowRel()), focus: focusOf(r), ink: r.side }, extra || {});
  }
  function drawBoxes() {
    const one = matched(), drawn = { pos: nowRel() };
    q['host-one'].hidden = !one;
    for (const side of ['a', 'b']) {
      const r = cur[side];
      q['host-' + side].hidden = !r || one;
      readout(side);
      if (!r) continue;
      const it = boxItem(r);
      drawn[side] = { at: r.at, slot: r.at + drawn.pos, k: it.now.k };
      if (!one) boxes[side].set({ items: [it] });
    }
    if (one) boxes.one.set({ items: [boxItem(cur.a), boxItem(cur.b, { turn: turnNow.R })] });
    V.drawn = drawn;
  }
  function drawTimeline() {
    const w = B.state.win, L = B.state.loop;
    q.tlblank.hidden = shown.length > 0;
    sizeLane.weight = stepLane.weight = V.axes ? 2 : 3;
    tl.set({
      tracks: shown.map((r) => ({ d: r.d, anchor: r.at, ink: r.side, label: NAME[r.side] })),
      t0: -w.before, t1: w.after, now: nowRel(), shade: null, pick: null,
      loop: L ? [L.s0, L.s1] : null
    });
  }
  function drawPlace() {
    q.plblank.hidden = shown.length > 0;
    pl.set({
      tracks: shown.map((r) => {
        const [k0, k1] = windowRows(r);
        return { d: r.d, k0, k1, now: B.nowOf(r.d, r.at + nowRel()), focus: focusOf(r), ink: r.side, label: NAME[r.side] };
      })
    });
    sayWhere();
  }
  /* where each clip's ball was at its needle, each with its swatch */
  function sayWhere() {
    const p = nowRel(), at = p === 0 ? 'at its moment' : F.ms(p * 5, true, true);
    q.where.replaceChildren(...shown.map((r) => {
      const k = B.nowOf(r.d, r.at + p).k, d = r.d, row = make('div', 'tw-wl');
      row.dataset.side = r.side; row.dataset.k = k;
      row.append(make('span', 'abs ' + r.side), make('span', null, NAME[r.side] + ' · ' + at + ' · ' + F.m(d.x[k], true) + ' from the stumps · ' + F.m(d.y[k], true) + ' up · ' + F.m(d.z[k], true, true) + ' across'));
      return row;
    }));
    if (!q.placehost.matches(':hover')) q.where.hidden = !shown.length;
    placeWhere();
  }
  /* the pitch's own readout sits at its far end when the strip is thin (under 100 px), else top right: cover it there */
  function placeWhere() {
    const thin = q.placehost.clientHeight < 100;
    q.where.classList.toggle('far', thin);
    q.where.classList.toggle('near', !thin);
  }
  function drawPictures() { drawBoxes(); drawTimeline(); drawPlace(); }

  /* ---------------------------------------------------------------- the measures table */
  function swatchHead(side, r) {
    const th = make('th', 'c' + side);
    th.scope = 'col';
    th.append(make('span', 'abs ' + side), NAME[side]);
    th.append(make('span', 'who', r ? r.d.id + (r.J ? ' · jump ' + B.jumpNo(r.J.no) : ' · not a jump') : 'empty'));
    th.title = r ? r.label : NAME[side] + ' is empty';
    return th;
  }
  function td(text, side, cls) {
    const c = make('td', (text === F.NIL ? 'nil ' : '') + (cls || ''), text);
    c.dataset.side = side;
    return c;
  }
  function rowHead(name, unit, tip, stamp) {
    const th = make('th', 'mname');
    th.scope = 'row';
    th.append(name);
    if (unit) th.append(make('span', 'u', unit));
    if (stamp) th.append(' ', make('i', 'stamp', stamp));
    if (tip) th.title = tip;
    return th;
  }
  function renderTable(ra, rb) {
    const head = make('tr'), corner = make('th', 'mname tw-corner');
    corner.scope = 'col';
    const dh = make('th', 'cd', 'B − A');
    dh.scope = 'col'; dh.title = 'B minus A, with units. for the two kept rows, in percentage points (pts)';
    head.append(corner, swatchHead('a', ra), swatchHead('b', rb), dh);
    q.table.tHead.replaceChildren(head);
    q.table.tBodies[0].replaceChildren(...contextRows(ra, rb));
    q.table.tBodies[1].replaceChildren(...MEASURES.map((m) => measureRow(m, ra, rb)));
  }
  /* what the clips are, not measures: session type, recorded speed, coach note, your tag, and the ways out */
  function contextRows(ra, rb) {
    const row = (key, th, ca, cb, cd) => { const tr = make('tr'); tr.dataset.m = key; tr.append(th, ca, cb, cd); return tr; };
    const chipCell = (r, side) => {
      const c = td(r ? '' : F.NIL, side, 'txt');
      if (r) { const chip = make('span', 'chip', r.d.session); chip.title = 'session type: context, not a label'; c.append(chip); }
      return c;
    };
    const speed = (r) => (r ? r.d.speed : null);
    const noteCell = (r, side) => td(r && r.d.note ? '“' + r.d.note + '”' : F.NIL, side, 'txt');
    const tagCell = (r, side) => {
      const c = td(r && r.J ? '' : F.NIL, side, 'tagcell');
      if (r && r.J) c.append(B.tagControl(r.d, r.J, { compact: true }));
      return c;
    };
    const openCell = (r, side) => {
      const c = td(r ? '' : F.NIL, side, 'lnk');
      if (!r) return c;
      const b = make('button', 'link', 'open in view one');
      b.type = 'button'; b.dataset.open = side;
      b.title = 'show ' + r.label + ' in view one' + (r.J ? ', its jump isolated and looping' : '');
      b.addEventListener('click', () => openInOne(side));
      c.append(b);
      return c;
    };
    const exCell = (r, side) => {
      const c = td(r ? '' : F.NIL, side, 'lnk');
      if (!r) return c;
      const a = make('a', 'explorer', 'watch in the explorer');
      a.href = B.explorerUrl(r.d); a.target = '_blank'; a.rel = 'noopener'; a.title = B.EXPLORER_TIP; a.dataset.ex = side;
      c.append(a);
      return c;
    };
    const sa = speed(ra), sb = speed(rb);
    return [
      row('session', rowHead('session type', '', 'pad or batpad. context, not a label of what touched the ball'), chipCell(ra, 'a'), chipCell(rb, 'b'), td('', 'd')),
      row('speed', rowHead('recorded speed', 'mph', 'the release speed recorded with the delivery'), td(F.num(sa, 1), 'a'), td(F.num(sb, 1), 'b'), td(F.ok(sa) && F.ok(sb) ? F.signed(sb - sa, 1) + ' mph' : F.NIL, 'd', 'd')),
      row('note', rowHead('coach note', '', 'what the coach wrote for this delivery, where there is a note'), noteCell(ra, 'a'), noteCell(rb, 'b'), td('', 'd')),
      row('tag', rowHead('your tag', '', 'what you say touched the ball at this jump. never filled in for you', 'yours'), tagCell(ra, 'a'), tagCell(rb, 'b'), td('', 'd')),
      row('open', rowHead('view one', '', 'this clip\'s delivery in view one, its jump isolated and looping'), openCell(ra, 'a'), openCell(rb, 'b'), td('', 'd')),
      row('explorer', rowHead('explorer', '', B.EXPLORER_TIP), exCell(ra, 'a'), exCell(rb, 'b'), td('', 'd'))
    ];
  }
  const valueOf = (m, r) => (r && r.J ? m.get(r.J) : null);
  function measureRow(m, ra, rb) {
    const tr = make('tr');
    tr.dataset.m = m.key;
    const va = valueOf(m, ra), vb = valueOf(m, rb);
    tr.append(rowHead(m.name, m.unit, m.tip), td(m.show(va), 'a'), td(m.show(vb), 'b'), td(F.ok(va) && F.ok(vb) ? m.diff(vb - va) : F.NIL, 'd', 'd'));
    return tr;
  }

  /* view one, on this clip's delivery, with its jump isolated and now on its start */
  function openInOne(side) {
    const r = cur[side];
    if (!r) return;
    const d = r.d, sec = B.second(d);
    const a = r.J ? d.slot[r.J.k0] : r.at, b = r.J ? d.slot[r.J.k1] : r.at;
    const view = a >= sec.s0 && b <= sec.s1 ? sec : { s0: r.at - 60, s1: r.at + 140 };
    B.set({ mode: 'one', di: r.di, pos: r.at, view, pick: r.J ? B.pickOf(r.di, 'jump', r.J.i) : null }, 'mode');
  }

  /* ---------------------------------------------------------------- the sentences: numbers only */
  function renderSays(ra, rb) {
    const out = says(ra, rb).map((s) => make('p', 'say', s));
    const apart = apartSentence(ra, rb);
    if (apart) out.push(make('p', 'tw-apart', apart));
    out.push(make('p', 'tw-what', 'every measure here is a time, a size, an angle between two held readings, a position or a speed, so it compares across deliveries. the raw axis values (ax, ay, az) do not: each ball sits in its own turn.'));
    out.push(make('p', 'tw-what', 'session type is context, not a label of what touched the ball. the two session types were also different sessions.'));
    q.says.replaceChildren(...out);
  }
  /* recorded speeds more than 5 mph apart: say so, since measures tied to speed differ for that reason too */
  function apartSentence(ra, rb) {
    if (!ra || !rb || !F.ok(ra.d.speed) || !F.ok(rb.d.speed)) return null;
    const gap = Math.abs(rb.d.speed - ra.d.speed);
    return gap > 5 ? 'these two were bowled ' + F.num(gap, 1) + ' mph apart, so speed-linked measures will differ for that reason too.' : null;
  }
  function says(ra, rb) {
    if (!ra || !rb) return ['choose ' + (!ra && !rb ? 'A and B' : !ra ? 'A' : 'B') + ' from the titles above to compare two jumps.'];
    if (!ra.J || !rb.J) return [(!ra.J && !rb.J ? 'neither moment is a jump' : (!ra.J ? 'A' : 'B') + '\'s moment is not a jump') + ', so there are no jump measures to compare. choose a jump from its title.'];
    const large = [];
    LARGE.forEach((s, order) => {
      const m = MEASURE[s.key], a = m.get(ra.J), b = m.get(rb.J);
      if (!F.ok(a) || !F.ok(b)) return;
      const score = Math.abs(b - a) / s.mark;
      if (score >= 1) large.push({ s, a, b, score, order });
    });
    if (!large.length) return ['A and B differ little on these measures: no gap reaches 10 ms in how long the jump lasts, 20 degrees in swing, or 20 points in what is kept.'];
    return large
      .sort((p, r) => p.s.tier - r.s.tier || r.score - p.score)
      .slice(0, 3)
      .sort((p, r) => p.order - r.order)
      .map((x) => x.s.say(x.a, x.b));
  }

  /* ---------------------------------------------------------------- listening */
  function readClips() {
    cur = { a: clipNow('a'), b: clipNow('b') };
    shown = [cur.a, cur.b].filter(Boolean);
  }
  function renderAll() {
    readClips();
    renderTitle('a', cur.a); renderTitle('b', cur.b);
    renderTable(cur.a, cur.b);
    renderSays(cur.a, cur.b);
    renderMatch();
    q.swap.hidden = !cur.a && !cur.b;
    if (V.menu) { renderMenu(); placeMenu(); }
    drawPictures();
  }
  function listen(s, why) {
    if (!root || s.mode !== 'two') return;          // show() catches up when the view comes back
    switch (why) {
      case 'pos': case 'loop': V.pos = s.pos; drawPictures(); break;
      case 'a': case 'b': case 'rule': renderAll(); break;
      case 'win': if (!syncLoop(true)) drawPictures(); break;
      case 'opts': V.axes = !!s.opts.twoAxes; drawTimeline(); break;
      case 'layers': drawTimeline(); break;
      case 'tags': drawTimeline(); if (V.menu && V.menu.di != null) renderMenu(); break;
      // the list (a click, or up / down) shows another delivery and puts now on that delivery's clock: this view's
      // clock is relative to the moments, so now goes back where it was
      case 'delivery': if (V.pos != null && s.pos !== V.pos) B.set({ pos: V.pos }, 'pos'); break;
      case 'fill': case 'layout': if (V.menu) placeMenu(); placeWhere(); break;
      default: break;
    }
  }
  function key(e) {
    if (e.key === 'Escape') return closeMenu(true);
    if (e.key === 'x' || e.key === 'X') { swap(); return true; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey); return true; }
    if (e.key === 't') { B.camera.setTurning(!B.camera.turning); return true; }
    return false;
  }

  B.registerView('two', {
    mount,
    // another view may have looped its own stretch meanwhile: loop the window again, from its start.
    // the one-time hint is made the first time the view is seen, so it never waits unseen in the page
    show() {
      if (!V.hinted) { V.hinted = true; B.stageHint(q.stage, 'two', 'click a title to choose a delivery, then a jump · x swaps A and B'); }
      V.axes = !!B.state.opts.twoAxes; readClips(); syncLoop(false); renderAll();
    },
    hide() { closeMenu(false); },
    key,
    /* for tests: the rotation used for "B turned to match A" (9 numbers, row-major), or null */
    turn: () => (turnNow.R ? turnNow.R.slice() : null),
    /* for tests: what the needles were last given. { pos, a: { at, slot, k }, b: { ... } } */
    needles: () => (V.drawn ? JSON.parse(JSON.stringify(V.drawn)) : null)
  });
})();

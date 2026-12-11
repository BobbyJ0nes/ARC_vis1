/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* view one ~ read one delivery. four windows, top to bottom, each resizable: the stage (the box, looping, with almost
   nothing else on it), the timeline, the pitch (thin), and the analysis (the card in words beside the parts table).
   whatever is isolated loops at once: a jump from 12 slots before it to 24 after, a hold or a dragged stretch over
   exactly its rows; with nothing isolated, the delivery's second loops. one `pos` (a slot) is now for all of them.
   the frame owns the loop (store.js); this view only says what to loop, whenever the delivery or the part changes. */
(function () {
  const B = window.BENCH, N = window.NEEDLE;
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const F = B.fmt;
  const BEFORE = 12, AFTER = 24;          // slots looped either side of an isolated jump's rows

  const V = { full: false, tableKey: '' };
  let root = null, q = null, bv = null, tl = null, pl = null, lastDi = -1;

  /* ---------------------------------------------------------------- the table's columns
     every header carries its one-line definition as a tooltip. `basic` columns show by default, `full` ones with
     "all measures", `both` always; layer columns appear only with their layer on. */
  const COLS = [
    { key: 'part', head: 'part', both: 1, tip: 'a jump (numbered from jump 1, the first jump after the ball\'s flight; earlier ones count 0, −1 ...) or a hold (a calm stretch). a coloured square is your tag' },
    { key: 'when', head: 'when', unit: 'ms', both: 1, tip: 'ms from the start of jump 1 to the start of this part. negative = earlier' },
    { key: 'rows', head: 'rows', full: 1, tip: 'recorded samples in the part (a jump: the rows its big steps reach)' },
    { key: 'lasted', head: 'lasted', unit: 'ms', both: 1, tip: 'ms the part lasted (a jump: from the last calm row before it to its last row)' },
    { key: 'swing', head: 'swing', unit: '°', both: 1, tip: 'degrees between the held reading just before the jump and just after it. rotation-free, so it compares across deliveries' },
    { key: 'size', head: 'size', unit: 'g, before to after', basic: 1, tip: 'size of the held reading just before the jump and just after it (medians of up to 5 rows), in g' },
    { key: 'sb', group: 'size, g', head: 'before', full: 1, tip: 'size of the held reading just before the jump (median of up to 5 rows), in g' },
    { key: 'sa', group: 'size, g', head: 'after', full: 1, tip: 'size of the held reading just after the jump (median of up to 5 rows), in g' },
    { key: 'kept', head: 'kept', unit: '%', full: 1, tip: 'size after as a share of size before' },
    { key: 'walls', head: 'walls', unit: 'axes', full: 1, tip: 'how many of the three axes touched a wall during the jump. any: the true peak is beyond what the sensor can say' },
    { key: 'x', group: 'where, m', head: 'from stumps', full: 1, tip: 'tracked position as the jump began: metres from the stumps along the pitch (noisy, tens of cm)' },
    { key: 'y', group: 'where, m', head: 'up', full: 1, tip: 'tracked height as the jump began, in m (reads about 0.2 to 0.4 m at a bounce)' },
    { key: 'vb', group: 'speed, mph', head: 'before', full: 1, tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold before the jump (needs 6)' },
    { key: 'va', group: 'speed, mph', head: 'after', full: 1, tip: 'speed from a straight-line fit to up to 20 tracked positions of the hold after the jump (needs 6)' },
    { key: 'kv', head: 'speed kept', unit: '%', both: 1, tip: 'speed after as a share of speed before (each from a straight-line fit to the tracked positions of the hold beside the jump)' },
    { key: 'gap', head: 'gap to next', unit: 'ms', full: 1, tip: 'ms from the end of this jump to the start of the next one' },
    { key: 'tracker', head: 'tracker calls it', layer: 'tracker', tip: 'the supplied tracker\'s marks within 2 rows of the jump. another program\'s reading, not a label' },
    { key: 'heard', head: 'heard', unit: 'ms', layer: 'sound', tip: 'the loudest clip sound within 15 ms of the jump: ms from the jump\'s start to the sound. clip clocks are unverified' }
  ];

  /* ---------------------------------------------------------------- how to read each window (the "?" buttons) */
  const HELP = [
    ['help-box', 'the box', [
      'a disc is one distinct reading; a bigger disc means more samples landed exactly there.',
      'a square frame is a reading on a wall: the true value is beyond it.',
      'a dotted line crosses samples that were lost.',
      'the ring at the centre is 1 g: a ball at rest sits on it.',
      'the faint line on the floor is the needle\'s shadow.',
      'bright is the isolated part, dim is the rest. drag turns the box, the wheel goes closer, double-click goes home; t turns it slowly.'
    ]],
    ['help-time', 'the timeline', [
      'parts: holds as bars, jumps as numbered marks. tags: a jump you tagged carries your tag on its marker, its colour and two letters (pa pad, ba bat, pi pitch, ot other), filled when sure, an outline when unsure.',
      'ax, ay, az: the three axes in g. each lane\'s top and bottom edges are the sensor\'s walls, about 16 g.',
      'size: all three axes together, in g, with a line at 1 g. step: how far each sample moved from the one before, with the calm and break lines.',
      'marks and sound, when turned on in settings, other readers: the tracker\'s events and the clip\'s sharp sounds.',
      'a line never crosses a lost slot: lost slots are shaded and left empty. the bracket on the time axis is the loop; the light label on it is now.',
      'click a numbered jump or a hold bar: it loops. click elsewhere: now moves. drag: that stretch loops. double-click: let go. wheel: zoom; shift + wheel or drag the time axis: pan.'
    ]],
    ['help-place', 'place', [
      'the ball\'s tracked position, side on and to scale: a metre is the same length both ways.',
      'the stumps are on the right; the ball travels toward them.',
      'each number is a jump, drawn where the ball was when it began. click a number: that jump loops.',
      'tracking is noisy by tens of cm, and height reads about 0.2 to 0.4 m at a bounce.',
      'bright dots are the isolated part. hover a dot for its place in metres; click it to move now there.'
    ]],
    ['help-parts', 'parts', [
      'a hold is a calm stretch: every sample-to-sample step stays under calm, so the reading stays put.',
      'a jump is a run of bigger steps with at least one over break: the reading moves to a new held value.',
      'the numbers come from the rule in settings, "how it reads". move its sliders and they change.',
      'jump 1 is the first jump after the ball\'s flight; earlier jumps count 0, −1 and so on.',
      'hover a column\'s name for its definition. a centred dot means the value cannot be measured there. "all measures" shows every column.',
      'the parts on the timeline are listed. click a row: it loops. tag a jump in the card beside; a coloured square marks it here.'
    ]]
  ];

  /* ---------------------------------------------------------------- building */
  function mount(el) {
    root = el;
    el.innerHTML = `
<div class="one" data-q="one">
  <section class="panel stagep" aria-label="the box, looping" data-q="stagep">
    <div class="boxhost" data-q="boxhost"></div>
    <div class="ov ov-top"><h2 class="who" data-q="who"></h2><span class="ov-help" data-q="help-box"></span><span class="chip" data-q="chip" title="session type: context, not a label of what touched the ball"></span><span class="cnote" data-q="note" title="coach note"></span><a class="explorer" data-q="explorer" target="_blank" rel="noopener">watch in the explorer</a></div>
    <div class="ov ov-read" data-q="readout"></div>
    <div class="ov ov-play" data-q="playhost"></div>
  </section>
  <section class="panel timep" aria-label="timeline" data-q="timep">
    <div class="tlhost" data-q="tlhost"></div>
    <div class="ov ov-top ov-small"><h2 data-q="ttitle">timeline</h2><span class="ov-help" data-q="help-time"></span><i class="stamp" title="the lanes hold recorded samples; parts and the step lines are derived">recorded</i></div>
    <button type="button" class="link ov ov-whole" data-q="whole" title="zoom right out: the whole recording on the timeline">whole recording</button>
  </section>
  <section class="panel placep" aria-label="place" data-q="placep">
    <div class="placehost" data-q="placehost"></div>
    <div class="ov ov-top ov-small"><h2 data-q="ptitle">place</h2><span class="ov-help" data-q="help-place"></span></div>
  </section>
  <div class="lower" data-q="lower">
    <section class="panel card cardp" aria-label="the isolated part in words" data-q="cardp">
      <header class="phead"><h2 class="title" data-q="ctitle"></h2><span class="spacer"></span><span class="acts" data-q="acts"></span></header>
      <div class="card-body" data-q="card" aria-live="polite"></div>
    </section>
    <section class="panel partsp" aria-label="parts" data-q="partsp">
      <header class="phead"><h2 data-q="partstitle">parts</h2><span data-q="help-parts"></span><i class="stamp" title="found by the rule in settings, how it reads">derived</i><span class="sub" data-q="psub"></span><span class="spacer"></span><button type="button" class="tog" data-q="cols" aria-pressed="false" title="show every measure, not just the six most used">all measures</button></header>
      <div class="table-wrap" data-q="wrap"><table class="parts" data-q="table"><thead></thead><tbody></tbody></table></div>
    </section>
  </div>
</div>`;
    q = {};
    el.querySelectorAll('[data-q]').forEach((n) => { q[n.dataset.q] = n; });
    q.explorer.title = B.EXPLORER_TIP;
    for (const [slot, title, lines] of HELP) q[slot].append(B.helpButton(title, lines));

    // the four windows, and the card against the table
    B.split(q.one, { dir: 'col', key: 'one.rows', sizes: [0.42, 0.24, 0.11, 0.23], min: [150, 104, 46, 92] });
    B.split(q.lower, { dir: 'row', key: 'one.lower', sizes: [0.42, 0.58], min: [250, 300] });
    B.fillable(q.stagep, q.who);
    B.fillable(q.timep, q.ttitle);
    B.fillable(q.placep, q.ptitle);
    B.fillable(q.cardp, q.ctitle);
    B.fillable(q.partsp, q.partstitle);

    // the stage: the box, play / pause and pace, the loop's progress line, and the one-time hint
    bv = B.BoxView(q.boxhost);
    q.playhost.append(B.playControl());
    B.loopBar(q.stagep);
    B.stageHint(q.stagep, 'one', 'click a numbered jump to loop it · drag to select a stretch');

    tl = B.Timeline(q.tlhost, {
      lanes: ['parts', 'ax', 'ay', 'az', 'size', 'step', 'tracker', 'sound'],
      zeroLabel: 'jump 1',
      top: 22,
      partOnly: true,
      onNow: (t) => B.set({ pos: B.sel().zero + t }, 'pos'),             // the loop carries on from there
      onBrush: (t0, t1) => {
        const d = B.sel(), k0 = N.rowFrom(d, d.zero + t0), k1 = N.rowAt(d, d.zero + t1);
        if (k1 >= k0) B.set({ pick: B.rangePick(B.state.di, k0, k1) }, 'pick');
      },
      onView: (t0, t1) => { const z = B.sel().zero; B.set({ view: { s0: z + t0, s1: z + t1 } }, 'view'); },
      onReset: () => { if (B.state.pick) B.set({ pick: null }, 'pick'); },
      onPart: (ti, kind, i) => isolate(kind, i)
    });
    B.timelineOne = tl;          // for tests
    pl = B.Place(q.placehost, {
      title: false,
      onRow: (ti, k) => B.set({ pos: B.sel().slot[k] }, 'pos'),
      onJump: (ti, i) => isolate('jump', i)
    });
    B.placeOne = pl;             // for tests

    wire();
    B.on(listen);
  }

  function wire() {
    const tbody = q.table.tBodies[0];
    tbody.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-kind]');
      if (tr) isolate(tr.dataset.kind, +tr.dataset.i);
    });
    tbody.addEventListener('keydown', (e) => {
      const tr = e.target.closest('tr[data-kind]');
      if (tr && (e.key === 'Enter' || e.key === ' ') && e.target === tr) { isolate(tr.dataset.kind, +tr.dataset.i); e.preventDefault(); e.stopPropagation(); }
    });
    q.cols.addEventListener('click', () => { V.full = !V.full; q.cols.setAttribute('aria-pressed', String(V.full)); renderTable(true); });
    q.whole.addEventListener('click', () => {
      const d = B.sel(), a = d.slot[0], b = d.slot[d.n - 1], pad = Math.max(10, (b - a) * 0.02);
      B.set({ view: { s0: a - pad, s1: b + pad } }, 'view');
    });
  }

  /* ---------------------------------------------------------------- what loops */
  const pickHere = () => (B.state.pick && B.state.pick.di === B.state.di ? B.state.pick : null);
  /* the stretch to loop, in slots of the delivery on show, inside its recording */
  function wantLoop() {
    const d = B.sel(), p = pickHere(), lo = d.slot[0], hi = d.slot[d.n - 1];
    let s0, s1;
    if (!p) { const sec = B.second(d); s0 = sec.s0; s1 = sec.s1; }
    else if (p.kind === 'jump') { s0 = d.slot[p.k0] - BEFORE; s1 = d.slot[p.k1] + AFTER; }
    else { s0 = d.slot[p.k0]; s1 = d.slot[p.k1]; }
    return { s0: clamp(s0, lo, hi), s1: clamp(s1, lo, hi) };
  }
  /* set the loop if it is not this view's already. `keep`: now stays where it is when it lies inside */
  function syncLoop(keep) {
    const w = wantLoop(), L = B.state.loop;
    if (L && L.s0 === w.s0 && Math.max(w.s0 + 1, w.s1) === L.s1) return false;
    B.setLoop(w.s0, w.s1, keep ? Math.floor(B.state.pos) : null);
    return true;
  }
  /* the timeline's view, moved just enough to hold slots a..b */
  function inView(a, b) {
    const v = B.state.view, w = v.s1 - v.s0;
    if (a >= v.s0 && b <= v.s1) return v;
    if (b - a > w * 0.8) return { s0: a - (b - a) * 0.3, s1: b + (b - a) * 0.3 };
    const c = (a + b) / 2;
    return { s0: c - w / 2, s1: c + w / 2 };
  }
  function showLoop() {
    const L = B.state.loop, v = inView(L.s0, L.s1);
    if (v !== B.state.view) B.set({ view: v }, 'view');
  }
  function isolate(kind, i) {
    const pick = B.pickOf(B.state.di, kind, i);
    if (pick) B.set({ pick }, 'pick');            // the listener loops it and keeps it in view
  }

  /* ---------------------------------------------------------------- drawing the three pictures */
  const loopRows = (d) => { const L = B.state.loop; return [N.rowFrom(d, L.s0), N.rowAt(d, L.s1)]; };
  function drawBox() {
    const d = B.sel(), [r0, r1] = loopRows(d), p = pickHere();
    bv.set({ items: [{ d, k0: r0, k1: Math.max(r0, r1), now: B.nowOf(d, B.state.pos), focus: p ? [p.k0, p.k1] : null, ink: 'recorded' }] });
  }
  function drawTimeline() {
    const d = B.sel(), s = B.state, p = pickHere(), z = d.zero;
    tl.set({
      tracks: [{ d, anchor: z, ink: 'recorded', label: 'delivery ' + d.id }],
      t0: s.view.s0 - z, t1: s.view.s1 - z, now: Math.floor(s.pos) - z,
      shade: p ? [s.loop.s0 - z, s.loop.s1 - z] : null,
      loop: [s.loop.s0 - z, s.loop.s1 - z],
      pick: p && p.kind !== 'range' ? { ti: 0, kind: p.kind, i: p.i } : null
    });
  }
  /* the pitch shows the delivery's second (or the loop, when it reaches further), so every jump there can be clicked */
  function drawPlace() {
    const d = B.sel(), p = pickHere(), [l0, l1] = loopRows(d);
    pl.set({ tracks: [{ d, k0: Math.min(d.k0, l0), k1: Math.max(d.k1, l1), now: B.nowOf(d, B.state.pos), focus: p ? [p.k0, p.k1] : null, ink: 'recorded', label: 'delivery ' + d.id }] });
  }

  /* ---------------------------------------------------------------- words on the stage */
  function header() {
    const d = B.sel(), p = pickHere();
    q.who.textContent = p ? B.partLabel(p) : 'delivery ' + d.id + ' · its second';
    q.chip.textContent = d.session;
    q.note.textContent = d.note ? '“' + d.note + '”' : '';
    q.note.hidden = !d.note;
    q.explorer.href = B.explorerUrl(d);
  }
  /* now, as numbers: time from jump 1 and size in g, the three axes small beside ("at least" on a wall) */
  function readout() {
    const d = B.sel(), now = B.nowOf(d, B.state.pos), k = now.k;
    const rel = (Math.floor(B.state.pos) - d.zero) * 5;
    const big = make('div', 'rd-main');
    big.append(make('b', null, rel === 0 ? 'at jump 1' : F.ms(rel, true, true)), document.createTextNode(rel === 0 ? '' : ' from jump 1'));
    big.append(make('span', 'rd-sep', '·'), document.createTextNode('size '), make('b', null, (d.wall[k] ? 'at least ' : '') + F.g(d.size[k], true)));
    const small = make('div', 'rd-axes');
    if (now.missing) small.append(make('span', 'rd-gone', 'no sample in this slot; the last one before it: '));
    const axis = (name, bit, v) => { const s = make('span', 'rd-ax'); s.append(make('i', null, name), document.createTextNode(' ' + (d.wall[k] & bit ? 'at least ' : '') + F.g(v, false, true))); return s; };
    small.append(axis('ax', 1, d.ax[k]), axis('ay', 2, d.ay[k]), axis('az', 4, d.az[k]), make('span', 'rd-unit', 'g'));
    q.readout.replaceChildren(big, small);
  }

  /* ---------------------------------------------------------------- the parts table: the parts on the timeline */
  function partsInView(d) {
    const v = B.state.view, a = N.rowFrom(d, v.s0), b = N.rowAt(d, v.s1), R = d.read, items = [];
    for (const J of R.jumps) if (J.k1 >= a && J.k0 + 1 <= b) items.push({ kind: 'jump', i: J.i, k0: J.k0 });
    for (const H of R.holds) if (H.k1 >= a && H.k0 <= b) items.push({ kind: 'hold', i: H.i, k0: H.k0 });
    return items.sort((p, r) => p.k0 - r.k0 || (p.kind === 'jump' ? -1 : 1));
  }
  const colsOn = () => COLS.filter((c) => (c.layer ? B.state.layers[c.layer] : c.both || (V.full ? c.full : c.basic)));

  function renderTable(force) {
    const d = B.sel(), cols = colsOn(), items = partsInView(d);
    const key = d.id + '|' + items.map((it) => it.kind[0] + it.i).join(',') + '|' + cols.map((c) => c.key).join(',');
    if (!force && key === V.tableKey) { markRows(); return; }
    V.tableKey = key;
    // two header rows: grouped columns share a name above their own; the rest span both rows
    const top = make('tr'), sub = make('tr');
    cols.forEach((c, n) => {
      const th = make('th');
      th.scope = 'col'; th.title = c.tip;
      if (c.group) {
        if (n === 0 || cols[n - 1].group !== c.group) {
          const g = make('th', 'grp', c.group);
          g.scope = 'colgroup';
          g.colSpan = cols.filter((o) => o.group === c.group).length;
          g.title = cols.filter((o) => o.group === c.group).map((o) => o.head + ': ' + o.tip).join('\n');
          top.append(g);
        }
        th.textContent = c.head;
        sub.append(th);
        return;
      }
      th.rowSpan = 2;
      th.append(document.createTextNode(c.head));
      if (c.layer) th.append(' ', make('i', 'stamp', c.layer === 'tracker' ? 'tracker' : 'clip'));
      th.append(make('span', 'u', c.unit || ' '));
      top.append(th);
    });
    q.table.tHead.replaceChildren(top, sub);
    q.table.tBodies[0].replaceChildren(...items.map((it) => (it.kind === 'jump' ? jumpRow(d, d.read.jumps[it.i], cols) : holdRow(d, d.read.holds[it.i], cols))));
    const nj = items.filter((it) => it.kind === 'jump').length, nh = items.length - nj;
    q.psub.textContent = 'on the timeline · ' + nj + (nj === 1 ? ' jump, ' : ' jumps, ') + nh + (nh === 1 ? ' hold' : ' holds');
    markRows();
  }

  function cell(text, title) {
    const td = make('td', text === F.NIL ? 'nil' : null, text);
    if (title) td.title = title;
    return td;
  }
  function jumpRow(d, J, cols) {
    const tr = make('tr');
    tr.dataset.kind = 'jump'; tr.dataset.i = J.i; tr.tabIndex = 0;
    for (const c of cols) {
      switch (c.key) {
        case 'part': {
          const td = make('td', 'pname'), tag = B.tags.get(d, J);
          td.append(make('span', null, 'jump ' + B.jumpNo(J.no)));
          if (tag) td.append(' ', B.swatch(tag));
          if (J.torn) td.append(make('span', 'torn', 'samples lost inside'));
          tr.append(td); break;
        }
        case 'when': tr.append(cell(F.ms(J.when, false, true))); break;
        case 'rows': tr.append(cell(String(J.k1 - J.k0))); break;
        case 'lasted': tr.append(cell(F.ms(J.ms))); break;
        case 'swing': tr.append(cell(F.deg(J.turn))); break;
        case 'size': tr.append(cell(J.sizeBefore == null && J.sizeAfter == null ? F.NIL : F.g(J.sizeBefore) + ' to ' + F.g(J.sizeAfter))); break;
        case 'sb': tr.append(cell(F.g(J.sizeBefore))); break;
        case 'sa': tr.append(cell(F.g(J.sizeAfter))); break;
        case 'kept': tr.append(cell(F.pct(J.kept))); break;
        case 'walls': tr.append(cell(String(J.wallAxes), J.wallAxes ? 'on a wall in ' + J.wallRows + ' rows: the peak was at least ' + F.g(J.top, true) : 'no axis touched a wall')); break;
        case 'x': tr.append(cell(F.m(J.place.x))); break;
        case 'y': tr.append(cell(F.m(J.place.y))); break;
        case 'vb': tr.append(cell(F.mph(J.speedBefore))); break;
        case 'va': tr.append(cell(F.mph(J.speedAfter))); break;
        case 'kv': tr.append(cell(F.pct(J.keptSpeed))); break;
        case 'gap': tr.append(cell(F.ms(J.gapNext))); break;
        case 'tracker': { const names = B.others ? B.others.nameFor(d, J) : []; const td = cell(names.length ? names.join(', ') : F.NIL); td.classList.add('pname'); tr.append(td); break; }
        case 'heard': {
          const h = B.others ? B.others.heard(d, J) : null;
          tr.append(cell(h ? F.ms(h.offset, false, true) : F.NIL, h ? 'level ' + F.num(h.level, 2) + ' · ' + F.num(h.hz, 0) + ' Hz · decay ' + F.num(h.decay, 0) + ' ms (clip clock unverified)' : null));
          break;
        }
      }
    }
    return tr;
  }
  function holdRow(d, H, cols) {
    const tr = make('tr', 'hold');
    tr.dataset.kind = 'hold'; tr.dataset.i = H.i; tr.tabIndex = 0;
    tr.append(make('td', 'pname', H.name), cell(F.ms((d.slot[H.k0] - d.zero) * 5, false, true)));
    if (cols.some((c) => c.key === 'rows')) tr.append(cell(String(H.rows)));
    tr.append(cell(F.ms(H.ms)));
    const td = make('td', 'held');
    td.colSpan = Math.max(1, cols.length - tr.children.length);
    const size = make('span', null, 'held at ' + F.g(H.size, true));
    size.title = 'size of the held reading (median over the hold), in g';
    const drift = make('span', null, 'drift ' + F.deg(H.drift, true));
    drift.title = 'degrees between the median of the hold\'s first 5 rows and of its last 5';
    td.append(size, drift);
    if (H.isFlight) td.append(make('span', null, 'the ball\'s flight'));
    tr.append(td);
    return tr;
  }
  /* which row is isolated, and which holds now */
  function markRows() {
    const d = B.sel(), p = pickHere(), at = B.partAt(d, B.nowOf(d, B.state.pos).k);
    q.table.tBodies[0].querySelectorAll('tr[data-kind]').forEach((tr) => {
      const kind = tr.dataset.kind, i = +tr.dataset.i;
      tr.classList.toggle('picked', !!p && p.kind === kind && p.i === i);
      tr.classList.toggle('here', at.kind === kind && at.i === i);
    });
  }

  /* ---------------------------------------------------------------- the card: the isolated part in words */
  function renderCard() {
    const p = pickHere(), card = q.card, d = B.sel();
    q.ctitle.replaceChildren(document.createTextNode(p ? B.partLabel(p) : 'delivery ' + d.id + ' · its second'), make('i', 'stamp', 'derived'));
    card.replaceChildren();
    q.acts.replaceChildren();
    card.classList.toggle('empty', !p);
    if (!p) {
      card.append(make('p', 'say', 'nothing isolated, so the delivery\'s second loops.'),
        make('p', 'say', 'click a numbered jump or a hold bar on the timeline, a row of the table, or a jump\'s number on the pitch, and it loops. drag across the timeline to loop a stretch. Escape or a double-click on the timeline lets it go.'));
      return;
    }
    // the tag first, so it is in sight even when the window is short; then the part in words; then what A and B hold
    const part = B.partOf(p);
    if (p.kind === 'jump') card.append(B.tagControl(d, part));
    const says = p.kind === 'jump' ? sayJump(d, part) : p.kind === 'hold' ? sayHold(d, part) : sayRange(d, p);
    for (const s of says) card.append(make('p', 'say', s));
    const sent = make('p', 'sent');
    sent.dataset.q = 'sent';
    card.append(sent);
    const btn = (label, title, fn) => { const b = make('button', 'btn', label); b.type = 'button'; b.title = title; b.addEventListener('click', fn); return b; };
    q.acts.replaceChildren(
      btn('set as A', 'compare it in view two, as A', () => B.set({ a: B.clipOf(p) }, 'a')),
      btn('set as B', 'compare it in view two, as B', () => B.set({ b: B.clipOf(p) }, 'b')));
    saySent();
  }
  function saySent() {
    const sent = q.card.querySelector('[data-q="sent"]');
    if (!sent) return;
    const s = B.state;
    sent.textContent = 'in view two, A: ' + (s.a ? s.a.label : 'none') + ' · B: ' + (s.b ? s.b.label : 'none');
  }

  const ago = (ms) => (ms === 0 ? 'at jump 1' : F.ms(Math.abs(ms), true) + (ms < 0 ? ' before' : ' after') + ' jump 1');
  function sayJump(d, J) {
    const first = J.no === 1;
    let a = (first ? 'this is jump 1, where the clock reads zero. ' : 'it starts ' + ago(J.when) + '. ') +
      'its big steps last ' + F.ms(J.ms, true) + ' over ' + (J.k1 - J.k0) + (J.k1 - J.k0 === 1 ? ' row' : ' rows') + (J.torn ? ', with samples lost inside' : '') + '. ';
    if (J.turn != null) a += 'the held reading swings ' + F.deg(J.turn, true) + ', ';
    else a += 'the swing has no direction to measure (a held reading under 0.24 g), ';
    a += 'and its size goes from ' + F.g(J.sizeBefore, true) + ' to ' + F.g(J.sizeAfter, true) + (J.kept != null ? ' (' + F.pct(J.kept, true) + ' kept).' : '.');
    let b = J.wallAxes ? J.wallAxes + ' of 3 axes touched a wall, so the peak was at least ' + F.g(J.top, true) + '. ' : 'no axis touched a wall; the biggest reading inside was ' + F.g(J.top, true) + '. ';
    b += 'the ball was ' + F.m(J.place.x, true) + ' from the stumps and ' + F.m(J.place.y, true) + ' up. ';
    if (J.speedBefore == null && J.speedAfter == null) b += 'too few tracked rows either side to fit a speed.';
    else b += 'speed ' + (J.speedBefore != null ? F.mph(J.speedBefore, true) : 'not known') + ' before, ' + (J.speedAfter != null ? F.mph(J.speedAfter, true) : 'not known') + ' after' + (J.keptSpeed != null ? ' (' + F.pct(J.keptSpeed, true) + ' kept).' : '.');
    if (J.gapNext != null) b += ' the next jump starts ' + F.ms(J.gapNext, true) + ' after this one ends.';
    return [a, b];
  }
  function sayHold(d, H) {
    const t0 = (d.slot[H.k0] - d.zero) * 5, t1 = (d.slot[H.k1] - d.zero) * 5;
    const a = (H.isFlight ? 'the ball\'s flight: ' : '') + 'the reading held still for ' + F.ms(H.ms, true) + ' over ' + H.rows + ' rows, from ' + F.ms(t0, false, true) + ' to ' + F.ms(t1, true, true) + ' (from jump 1).';
    const b = 'it held at ' + F.g(H.size, true) + (H.drift != null ? ' and drifted ' + F.deg(H.drift, true) + ' between its first 5 rows and its last 5.' : '; too small a reading to measure a drift.');
    return [a, b];
  }
  function sayRange(d, p) {
    const st = B.rangeStats(d, p.k0, p.k1), t0 = (d.slot[p.k0] - d.zero) * 5, t1 = (d.slot[p.k1] - d.zero) * 5;
    let a = st.rows + (st.rows === 1 ? ' row' : ' rows') + ' over ' + F.ms(st.ms, true) + ', from ' + F.ms(t0, false, true) + ' to ' + F.ms(t1, true, true) + (st.lost ? ', with ' + st.lost + (st.lost === 1 ? ' slot' : ' slots') + ' lost inside' : '') + '. ';
    a += 'the reading moved ' + F.g(st.path, true) + ' in all (the sum of its steps) and ' + F.g(st.net, true) + ' from first row to last' + (st.turn != null ? ', turning ' + F.deg(st.turn, true) : '') + '. its median size was ' + F.g(st.size, true) + (st.wallRows ? '; ' + st.wallRows + (st.wallRows === 1 ? ' row' : ' rows') + ' touched a wall.' : '.');
    let b = 'the ball moved ' + F.m(st.travel, true) + ', from ' + F.m(st.from.x, true) + ' to ' + F.m(st.to.x, true) + ' from the stumps';
    b += st.speed != null ? ', at about ' + F.mph(st.speed, true) + ' (a straight-line fit).' : '.';
    return [a, b];
  }

  /* ---------------------------------------------------------------- keys (main.js passes them on) */
  /* left / right: one sample (shift: ten), and the loop pauses */
  function step(dir, far) {
    const d = B.sel(), now = B.nowOf(d, B.state.pos), n = far ? 10 : 1;
    let k = now.k + dir * n;
    if (now.missing && dir > 0) k = now.k + n;           // from a lost slot, the next sample is the first one after it
    B.toggle(false);
    k = clamp(k, 0, d.n - 1);
    const slot = d.slot[k], v = B.state.view;
    B.set({ pos: slot, view: slot < v.s0 || slot > v.s1 ? inView(slot, slot) : v }, 'pos');
  }
  /* j / k: the next or previous jump, counted from the isolated jump when there is one, else from now */
  function jumpTo(dir) {
    const d = B.sel(), J = d.read.jumps, p = pickHere();
    let next;
    if (p && p.kind === 'jump') next = J[p.i + dir];
    else { const at = Math.floor(B.state.pos); next = dir > 0 ? J.find((j) => j.at > at) : [...J].reverse().find((j) => j.at < at); }
    if (next) isolate('jump', next.i);
  }
  function key(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey); return true; }
    if (e.key === 'j' || e.key === 'k') { jumpTo(e.key === 'j' ? 1 : -1); return true; }
    if (e.key === 't') { B.camera.setTurning(!B.camera.turning); return true; }
    return false;
  }

  /* ---------------------------------------------------------------- listening */
  function drawAll() { drawBox(); drawTimeline(); drawPlace(); }
  function renderAll(keep) {
    lastDi = B.state.di;
    if (syncLoop(keep)) showLoop();
    header(); readout(); renderTable(true); renderCard();
    drawAll();
  }
  function listen(s, why) {
    if (!root || s.mode !== 'one') return;          // show() catches up when the view comes back
    if (why === 'mode' || why === 'rule' || s.di !== lastDi) { renderAll(why === 'rule' || (why === 'delivery' && !s.playing)); return; }
    switch (why) {
      case 'pos': case 'loop': readout(); markRows(); drawAll(); break;
      case 'pick':
        // a new part loops from its start; letting go keeps now where it is
        if (syncLoop(!pickHere())) showLoop();
        header(); readout(); markRows(); renderCard(); drawAll();
        break;
      case 'view': drawTimeline(); renderTable(); break;
      case 'layers': renderTable(true); drawTimeline(); break;
      case 'tags': renderTable(true); drawTimeline(); break;
      case 'a': case 'b': saySent(); break;
      default: break;
    }
  }

  B.registerView('one', {
    mount,
    show() { renderAll(true); },              // another view may have looped its own stretch meanwhile
    hide() {},
    key
  });
})();

/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* timeline ~ recorded samples in time, one lane per measure, on one clock. it shows one delivery (view one), or
   several on a shared clock where each is offset by its own anchor slot (view two). lanes are declared as data.
   a line joins two samples only when no slot was lost between them; lost slots are shaded, never bridged.
   v2: a jump you tagged carries your tag on its marker (the tag's colour and two letters), so there is no tags lane
   in view one; the loop's stretch is a bracket on the time axis, and now's time sits on the axis too, which leaves
   the band above the lanes free for a title.

   API:
     const tl = B.Timeline(el, config)        el: a container; the canvas fills it
     config = {
       lanes: ['parts', 'ax', 'ay', 'az', 'size', 'step', 'tracker', 'sound'],   ids in B.LANES, or lane objects
                                              B.lane(id, extra) copies a library lane with your changes, e.g.
                                              B.lane('parts', { of: 'a' }), B.lane('size', { of: 'both', weight: 3 })
       zeroLabel: 'jump 1',                   written on the time axis at t = 0
       top: 20,                               px of free band above the lanes (a title can sit there)
       partOnly: false,                       true: a click on a jump marker or a hold bar calls onPart only (not onNow)
       onNow(t, ti)                           a click. t = slots from track ti's anchor (whole slots)
       onBrush(t0, t1, ti)                    a drag across the lanes, t0 < t1
       onView(t0, t1)                         wheel zoom, shift + wheel, or a drag on the time axis. store it, then set it
       onReset()                              a double-click
       onPart(ti, kind, i)                    a click on the parts lane, on a jump (its marker or its rows) or a hold
     }
     tl.set({ tracks, t0, t1, now, shade, pick, loop })   any subset; queues a redraw
       tracks  [{ d, anchor (slot), ink: 'recorded' | 'a' | 'b', label, key }]   key (default: ink) is what a lane's `of` names
       t0, t1  the stretch on show, in slots from the anchors
       now     t of now, or null;  shade  [t0, t1] or null: everything outside is lightly shaded
       pick    { ti, kind: 'jump' | 'hold', i } or null: that part is drawn bright on the parts lane
       loop    [t0, t1] or null: the loop's stretch, a bracket on the time axis
     tl.draw();  tl.canvas;  tl.hover (t under the pointer, or null)
     tl.rows()    the lanes as last laid out, top to bottom: [{ id, ti (track, or -1 for every track), y, h }]
     tl.stamps()  where each lane's stamp was last drawn: [{ id, ti, text, where: 'below' | 'beside' | 'right end' }]
     tl.hits()    what can be clicked on the parts lanes, as last drawn: [{ ti, kind, i, x0, x1, y0, y1, tag }] (css px)
   a lane object:
     { id, name, unit, kind: 'value' | 'parts' | 'tags' | 'tracker' | 'sound', per: 'track' | 'overlay',
       of: 'a' | 'b' | <track key or index> | 'both',     which clip the lane shows (see below)
       range: [lo, hi], get(d, k) -> value or null, scale: 'linear' | 'sqrt', wall(d, k) -> bool,
       ticks: [{ v, label }], guides: [{ v, label, dash }] or () => [...], zero: bool, stems: bool,
       fmt(v, onWall) -> text, px: fixed height (min: its floor when space is short) | weight: relative height of a
       value lane (default 1; weight 3 is three times as tall), stamp, show() -> bool, tip }
   which clip a lane shows:
     with `of`, a lane is drawn exactly where the config lists it. of: a track's key (or index) draws that track
       alone, and is left out while that track is absent; of: 'both' overlays every track in its ink, with a legend.
       a parts, tags, marks or sound lane cannot overlay: with 'both' it is drawn once per track, in place.
     without `of` (the shorthand view one uses): consecutive per-track lanes form a group drawn once per track,
       and an overlay lane draws every track.
   every lane names its clip: a swatch and the track's label before a single track's name, a legend for an overlay.
   a stamp sits under the lane's name, or beside it, or (when neither has room) at the lane's right end. never dropped. */
(function () {
  const B = window.BENCH, N = window.NEEDLE;
  const TAU = Math.PI * 2;
  const L = 98, R = 14, TOP0 = 20, AXIS = 30, GAP = 5, GROUP_GAP = 12;
  /* your tag on a jump's marker: its colour, and two letters (pad and pitch share a first letter) */
  const TAG_LETTERS = { pad: 'pa', bat: 'ba', pitch: 'pi', other: 'ot' };
  B.TAG_LETTERS = TAG_LETTERS;
  const crisp = (v) => Math.round(v) + 0.5;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const INK = { recorded: '#dfe7e2', a: B.INK.a, b: B.INK.b };
  const G = N.G;

  /* ---------------------------------------------------------------- the lane library */
  const axisLane = (id, bit) => ({
    id, name: id, unit: 'g', kind: 'value', per: 'track', weight: 1,
    range: [N.LO, N.HI], get: (d, k) => d[id][k], wall: (d, k) => (d.wall[k] & bit) !== 0,
    zero: true, edgesAreWalls: true,
    ticks: [{ v: N.HI, label: '+16' }, { v: 0, label: '0' }, { v: N.LO, label: '−16' }],
    fmt: (v, onWall) => (onWall ? 'at least ' : '') + B.fmt.g(v, true, true),
    tip: id + ' in g. the top and bottom edges are the sensor\'s walls'
  });
  B.LANES = {
    parts: { id: 'parts', name: 'parts', kind: 'parts', per: 'track', px: 30, min: 22, stamp: 'derived', tip: 'holds as bars, jumps as numbered marks' },
    tags: { id: 'tags', name: 'tags', kind: 'tags', per: 'track', px: 20, min: 14, stamp: 'yours', tip: 'your tags, above their jumps' },
    ax: axisLane('ax', 1), ay: axisLane('ay', 2), az: axisLane('az', 4),
    size: {
      id: 'size', name: 'size', unit: 'g', kind: 'value', per: 'overlay', weight: 1,
      range: [0, 28 * G], get: (d, k) => d.size[k], wall: (d, k) => d.wall[k] !== 0,
      guides: [{ v: G, label: '1 g' }], ticks: [{ v: 28 * G, label: '28' }, { v: 0, label: '0' }],
      fmt: (v, onWall) => (onWall ? 'at least ' : '') + B.fmt.g(v, true),
      tip: 'size: how long the reading is, all three axes together, in g. at least this when an axis is on a wall'
    },
    step: {
      id: 'step', name: 'step', unit: 'g', kind: 'value', per: 'overlay', weight: 1.4, stems: true,
      range: [0, 2], scale: 'sqrt', get: (d, k) => (k > 0 ? d.step[k] : null),
      // the rule's two thresholds, told apart by line style and named in the lane's label
      guides: () => [{ v: B.rule.calm, label: 'calm ' + B.fmt.g(B.rule.calm, true), dash: [3, 3] }, { v: B.rule.brk, label: 'break ' + B.fmt.g(B.rule.brk, true) }],
      guidesInLabel: true,
      ticks: [{ v: 2, label: '16+' }, { v: 0, label: '0' }],
      fmt: (v) => B.fmt.g(v, true, false, 2),
      tip: 'step: how far each sample sits from the one before, in g (square-root scale). a step beyond 16 g reaches the top and carries a short cap'
    },
    tracker: { id: 'tracker', name: 'marks', kind: 'tracker', per: 'track', px: 24, min: 16, stamp: 'tracker', show: () => B.state.layers.tracker, tip: 'the supplied tracker\'s event marks' },
    sound: { id: 'sound', name: 'sound', kind: 'sound', per: 'track', px: 28, min: 18, stamp: 'clip', show: () => B.state.layers.sound, tip: 'sharp sounds in the side-on clip. clip clocks unverified' }
  };
  /* a copy of a library lane with changes, e.g. B.lane('size', { of: 'both', weight: 3 }) */
  B.lane = (id, extra) => Object.assign({}, B.LANES[id], extra);
  const SINGLE = { parts: 1, tags: 1, tracker: 1, sound: 1 };      // kinds drawn for one track at a time

  /* ---------------------------------------------------------------- the component */
  B.Timeline = function (el, config) {
    config = config || {};
    const canvas = el.appendChild(document.createElement('canvas'));
    B.fillHost(el, canvas);
    canvas.style.touchAction = 'none';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'timeline: the recorded samples lane by lane');
    const TOP = config.top != null ? config.top : TOP0;
    const S = { tracks: [], t0: -50, t1: 150, now: null, shade: null, pick: null, loop: null };
    let rows = [], W = 1, H = 1, hover = null, hoverRow = null, press = null, brush = null, stamped = [], hits = [];

    const lanes = () => (config.lanes || []).map((l) => (typeof l === 'string' ? B.LANES[l] : l)).filter((l) => l && (!l.show || l.show()));
    const X = (t) => L + (t - S.t0) / Math.max(1e-9, S.t1 - S.t0) * (W - L - R);
    const T = (x) => S.t0 + (x - L) / Math.max(1, W - L - R) * (S.t1 - S.t0);

    /* the track a lane's `of` names: a key (a track's key, else its ink) or an index. -1 when it is not loaded */
    function trackOf(of) {
      if (typeof of === 'number') return of >= 0 && of < S.tracks.length ? of : -1;
      return S.tracks.findIndex((tr) => (tr.key != null ? tr.key : tr.ink) === of);
    }
    /* lay the lanes out top to bottom. a lane with `of` goes exactly where it is listed;
       without it, per-track groups repeat for each track and overlays come once */
    function layout() {
      const list = lanes(), out = [];
      let i = 0;
      while (i < list.length) {
        const lane = list[i];
        if (lane.of != null) {
          if (lane.of === 'both' || lane.of === 'all') {
            if (SINGLE[lane.kind]) S.tracks.forEach((tr, ti) => out.push({ lane, ti, groupStart: false }));
            else out.push({ lane, ti: -1, groupStart: false });
          } else {
            const ti = trackOf(lane.of);
            if (ti >= 0) out.push({ lane, ti, groupStart: false });
          }
          i++;
        } else if (lane.per === 'track') {
          let j = i;
          while (j < list.length && list[j].per === 'track' && list[j].of == null) j++;
          S.tracks.forEach((tr, ti) => list.slice(i, j).forEach((lane, n) => out.push({ lane, ti, groupStart: n === 0 && ti > 0 })));
          i = j;
        } else out.push({ lane: list[i++], ti: -1, groupStart: false });
      }
      // when space is short: tighter gaps, and fixed lanes shrink to their minimum before value lanes go under 18 px
      const weight = out.reduce((s, r) => s + (r.lane.px ? 0 : r.lane.weight || 1), 0);
      const gapsAt = (gap, ggap) => out.reduce((s, r, n) => s + (n ? gap : 0) + (r.groupStart ? ggap : 0), 0);
      const fixedAt = (small) => out.reduce((s, r) => s + (r.lane.px ? (small ? r.lane.min || r.lane.px : r.lane.px) : 0), 0);
      const room = H - TOP - AXIS;
      const small = room - gapsAt(GAP, GROUP_GAP) - fixedAt(false) < weight * 18;
      const gap = small ? 3 : GAP, ggap = small ? 6 : GROUP_GAP;
      const each = Math.max(10, (room - gapsAt(gap, ggap) - fixedAt(small)) / Math.max(1, weight));
      let y = TOP;
      out.forEach((r, n) => {
        if (n) y += gap;
        if (r.groupStart) y += ggap;
        r.y = y; r.h = r.lane.px ? (small ? r.lane.min || r.lane.px : r.lane.px) : each * (r.lane.weight || 1);
        y += r.h;
      });
      rows = out;
    }

    const rangeOf = (lane) => (typeof lane.range === 'function' ? lane.range() : lane.range);
    function yOf(row, v) {
      const [lo, hi] = rangeOf(row.lane);
      let u = (v - lo) / (hi - lo);
      if (row.lane.scale === 'sqrt') u = Math.sqrt(Math.max(0, u));
      return row.y + row.h - clamp(u, 0, 1) * row.h;
    }
    /* rows of d whose slots fall in the stretch on show, one more each side so lines reach the edges */
    function span(tr) {
      const d = tr.d, s0 = tr.anchor + Math.floor(S.t0), s1 = tr.anchor + Math.ceil(S.t1);
      let r0 = N.rowFrom(d, s0), r1 = N.rowAt(d, s1);
      if (r0 > 0) r0--;
      if (r1 < d.n - 1) r1++;
      return [r0, r1];
    }
    const tracksOf = (row) => (row.ti >= 0 ? [row.ti] : S.tracks.map((t, i) => i));
    const inkOf = (tr) => INK[tr.ink] || INK.recorded;

    /* ---------------------------------------------------------------- drawing */
    function draw() {
      const c = B.fit(canvas), ctx = c.ctx;
      W = c.w; H = c.h;
      ctx.fillStyle = B.INK.surface; ctx.fillRect(0, 0, W, H);
      stamped = []; hits = [];
      if (!S.tracks.length) return;
      layout();
      ctx.lineWidth = 1; ctx.setLineDash([]);
      for (const row of rows) drawRow(ctx, row);
      drawAxis(ctx);
      if (S.shade) shadeOutside(ctx, S.shade[0], S.shade[1]);
      if (S.loop) drawLoop(ctx, S.loop[0], S.loop[1]);
      if (brush) drawBrush(ctx);
      drawNow(ctx);
      if (hover !== null && !press) drawHover(ctx);
    }

    function drawRow(ctx, row) {
      const lane = row.lane, x0 = L, x1 = W - R;
      // the label: name and unit, the track's ink beside it when there are several, the stamp
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      let lx = 8;
      if (row.ti >= 0 && S.tracks.length > 1) {
        const tr = S.tracks[row.ti];
        ctx.fillStyle = inkOf(tr); ctx.fillRect(lx, row.y + 5, 7, 7); lx += 11;
        ctx.font = '11px ' + B.FONT_D; ctx.fillStyle = B.INK.text2; ctx.fillText(tr.label || '', lx, row.y + 12); lx += ctx.measureText(tr.label || '').width + 5;
      }
      ctx.font = '12px ' + B.FONT_D; ctx.fillStyle = B.INK.text;
      ctx.fillText(lane.name, lx, row.y + 12);
      const nameW = ctx.measureText(lane.name).width;
      // an overlay of several tracks needs its legend: under the name, or beside it (unit dropped) when the lane is short
      const several = row.ti < 0 && S.tracks.length > 1, inline = several && row.h < 26;
      let unitW = 0;
      if (lane.unit && !inline) {
        const unit = lane.unit + (lane.scale === 'sqrt' ? ', √' : '');
        ctx.font = '11px ' + B.FONT_D; ctx.fillStyle = B.INK.faint; ctx.fillText(unit, lx + nameW + 5, row.y + 12);
        unitW = ctx.measureText(unit).width + 5;
      }
      const st = lane.stamp ? placeStamp(ctx, row, lane.stamp, lx + nameW + unitW + 8, several || (lane.guidesInLabel && row.h >= 36)) : null;
      if (st && st.where !== 'right end') drawStamp(ctx, st);
      if (several) legend(ctx, row, inline, lx + nameW + 8);
      else if (lane.guidesInLabel && row.h >= 36) guideKey(ctx, row);

      // the lane's ground
      ctx.fillStyle = '#0d1410'; ctx.fillRect(x0, row.y, x1 - x0, row.h);
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, row.y - 4, x1 - x0, row.h + 8); ctx.clip();
      for (const ti of tracksOf(row)) holes(ctx, row, S.tracks[ti], tracksOf(row).length > 1 ? 0.035 : 0.06);
      if (lane.kind === 'value') valueLane(ctx, row);
      else if (lane.kind === 'parts') partsLane(ctx, row);
      else if (lane.kind === 'tags') tagsLane(ctx, row);
      else if (lane.kind === 'tracker') trackerLane(ctx, row);
      else if (lane.kind === 'sound') soundLane(ctx, row);
      ctx.restore();
      if (st && st.where === 'right end') drawStamp(ctx, st);         // over the lane's contents, on its own ground
    }

    /* where a lane's stamp goes: under the name when the lane is tall and nothing else sits there, else beside the
       name, else at the lane's right end. it is always drawn somewhere */
    function placeStamp(ctx, row, text, besideX, underTaken) {
      ctx.font = '9px ' + B.FONT_D;
      const w = Math.round(ctx.measureText(text).width + 7);
      let s;
      if (row.h >= 28 && !underTaken) s = { x: 8, y: row.y + 16, where: 'below' };
      else if (besideX + w <= L - 4) s = { x: besideX, y: row.y + 3, where: 'beside' };
      else s = { x: W - R - w - 3, y: row.y + 2, where: 'right end' };
      Object.assign(s, { w, text });
      stamped.push({ id: row.lane.id, ti: row.ti, text, where: s.where });
      return s;
    }
    function drawStamp(ctx, s) {
      ctx.font = '9px ' + B.FONT_D;
      if (s.where === 'right end') { ctx.fillStyle = 'rgba(13,20,16,.92)'; ctx.fillRect(s.x - 2, s.y - 1, s.w + 4, 13); }
      ctx.strokeStyle = B.INK.text2; ctx.strokeRect(crisp(s.x), crisp(s.y), s.w, 11);
      ctx.fillStyle = B.INK.text2; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillText(s.text, s.x + 3.5, s.y + 6.5);
      ctx.textBaseline = 'alphabetic';
    }
    /* a lane's guide lines named in its label: a short line in the guide's own style, then its name */
    function guideKey(ctx, row) {
      const guides = typeof row.lane.guides === 'function' ? row.lane.guides() : row.lane.guides || [];
      ctx.font = '10.5px ' + B.FONT_D; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      let y = row.y + 23;
      for (const g of guides) {
        ctx.strokeStyle = 'rgba(163,179,169,.8)'; ctx.setLineDash(g.dash || []);
        ctx.beginPath(); ctx.moveTo(8, crisp(y)); ctx.lineTo(20, crisp(y)); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = B.INK.text2; ctx.fillText(g.label, 24, y);
        y += 11;
      }
      ctx.textBaseline = 'alphabetic';
    }
    /* one row of line keys, one per track: under the lane's name, or inline after it */
    function legend(ctx, row, inline, after) {
      ctx.font = '10.5px ' + B.FONT_D; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      let x = inline ? after : 8;
      const y = inline ? row.y + 8 : row.y + 23;
      for (const tr of S.tracks) {
        const label = tr.label || '', w = 15 + ctx.measureText(label).width + 7;
        if (x + w - 7 > L - 4) break;
        ctx.strokeStyle = inkOf(tr); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, crisp(y)); ctx.lineTo(x + 11, crisp(y)); ctx.stroke(); ctx.lineWidth = 1;
        ctx.fillStyle = B.INK.text2; ctx.fillText(label, x + 14, y);
        x += w;
      }
      ctx.textBaseline = 'alphabetic';
    }

    /* where nothing was recorded: a faint wash. before the first sample, after the last, and every lost run */
    function holes(ctx, row, tr, alpha) {
      const d = tr.d, a = tr.anchor;
      ctx.fillStyle = B.rgba('#e6ece8', alpha);
      const wash = (sa, sb) => { const xa = Math.max(L, X(sa - a)), xb = Math.min(W - R, X(sb - a)); if (xb > xa) ctx.fillRect(xa, row.y, Math.max(1, xb - xa), row.h); };
      if (d.slot[0] > a + S.t0) wash(a + S.t0, d.slot[0] - 0.5);
      if (d.slot[d.n - 1] < a + S.t1) wash(d.slot[d.n - 1] + 0.5, a + S.t1);
      const [r0, r1] = span(tr);
      for (let k = Math.max(1, r0); k <= r1; k++) if (d.lost[k] > 0) wash(d.slot[k - 1] + 0.5, d.slot[k] - 0.5);
    }

    function valueLane(ctx, row) {
      const lane = row.lane, x0 = L, x1 = W - R;
      // edges (the walls, for the three axes), zero, guides
      ctx.strokeStyle = lane.edgesAreWalls ? 'rgba(230,236,232,.32)' : B.INK.hair2;
      ctx.beginPath(); ctx.moveTo(x0, crisp(row.y)); ctx.lineTo(x1, crisp(row.y)); ctx.moveTo(x0, crisp(row.y + row.h)); ctx.lineTo(x1, crisp(row.y + row.h)); ctx.stroke();
      if (lane.zero) { ctx.strokeStyle = B.INK.hair2; ctx.beginPath(); ctx.moveTo(x0, crisp(yOf(row, 0))); ctx.lineTo(x1, crisp(yOf(row, 0))); ctx.stroke(); }
      const guides = typeof lane.guides === 'function' ? lane.guides() : lane.guides || [];
      ctx.strokeStyle = 'rgba(163,179,169,.6)';
      for (const g of guides) { const y = crisp(yOf(row, g.v)); ctx.setLineDash(g.dash || []); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
      ctx.setLineDash([]);
      if (!lane.guidesInLabel || row.h < 36 || S.tracks.length > 1) {
        // names at the right end, side by side, so close lines never stack their labels
        ctx.font = '10.5px ' + B.FONT_D; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        let right = x1 - 4;
        for (const g of guides.slice().reverse()) {
          const tw = ctx.measureText(g.label).width, y = yOf(row, g.v), lx = right - tw;
          ctx.fillStyle = 'rgba(13,20,16,.85)'; ctx.fillRect(lx - 3, y - 6, tw + 6, 12);
          ctx.fillStyle = B.INK.text2; ctx.fillText(g.label, lx, y);
          right = lx - 14;
        }
        ctx.textBaseline = 'alphabetic';
      }
      const pps = (x1 - x0) / Math.max(1e-9, S.t1 - S.t0);       // pixels per slot
      const ids = tracksOf(row);
      ids.forEach((ti) => samples(ctx, row, S.tracks[ti], pps, ids.length > 1));
      ctx.restore(); ctx.save();                                  // tick labels sit outside the clip
      ctx.font = '10px ' + B.FONT; ctx.fillStyle = B.INK.faint; ctx.textAlign = 'right';
      if (row.h >= 30) for (const t of lane.ticks || []) {
        const y = yOf(row, t.v);
        ctx.textBaseline = t.v === rangeOf(lane)[1] ? 'top' : t.v === rangeOf(lane)[0] ? 'bottom' : 'middle';
        ctx.fillText(t.label, L - 5, y + (ctx.textBaseline === 'top' ? 1 : ctx.textBaseline === 'bottom' ? -1 : 0));
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    /* one track's samples in a value lane: a line between neighbours, dots when there is room,
       a small square on a sample that sits on a wall, a stem from zero for step */
    function samples(ctx, row, tr, pps, several) {
      const lane = row.lane, d = tr.d, a = tr.anchor, ink = inkOf(tr);
      const [r0, r1] = span(tr);
      const [lo, hi] = rangeOf(lane);
      ctx.strokeStyle = ink; ctx.fillStyle = ink;
      if (lane.stems) {
        ctx.globalAlpha = several ? 0.75 : 0.9;
        ctx.lineWidth = pps >= 4 ? 2 : 1;
        ctx.beginPath();
        const base = yOf(row, lo);
        for (let k = r0; k <= r1; k++) {
          const v = lane.get(d, k);
          if (v == null) continue;
          const x = Math.round(X(d.slot[k] - a)) + (ctx.lineWidth === 1 ? 0.5 : 0);
          ctx.moveTo(x, base); ctx.lineTo(x, yOf(row, v));
        }
        ctx.stroke();
        // a step beyond the lane's top: a short cap so it is not read as exactly the top
        ctx.beginPath();
        for (let k = r0; k <= r1; k++) { const v = lane.get(d, k); if (v != null && v > hi) { const x = X(d.slot[k] - a); ctx.moveTo(x - 3, row.y + 1); ctx.lineTo(x + 3, row.y + 1); } }
        ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 1;
        return;
      }
      ctx.globalAlpha = several ? 0.8 : 0.85; ctx.lineWidth = 1.5; ctx.lineJoin = 'round';
      ctx.beginPath();
      let open = false;
      for (let k = r0; k <= r1; k++) {
        const v = lane.get(d, k);
        if (v == null) { open = false; continue; }
        const x = X(d.slot[k] - a), y = yOf(row, v);
        if (!open || d.lost[k] > 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        open = true;
      }
      ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 1;
      if (pps >= 3) {
        const r = pps >= 7 ? 2.2 : 1.6;
        ctx.beginPath();
        for (let k = r0; k <= r1; k++) { const v = lane.get(d, k); if (v == null) continue; const x = X(d.slot[k] - a), y = yOf(row, v); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
        ctx.fill();
      }
      if (lane.wall) {
        const q = pps >= 9 ? 3 : 2;
        ctx.strokeStyle = 'rgba(255,255,255,.85)';
        ctx.beginPath();
        for (let k = r0; k <= r1; k++) if (lane.wall(d, k)) { const x = Math.round(X(d.slot[k] - a)), y = Math.round(yOf(row, lane.get(d, k))); ctx.rect(x - q + 0.5, y - q + 0.5, 2 * q, 2 * q); }
        ctx.stroke();
      }
    }

    /* holds as bars with their names, jumps as numbered marks; the picked one bright. a jump you tagged carries a
       small chip after its number: the tag's colour (filled when sure, an outline when unsure) and two letters.
       every bar and marker drawn is remembered in `hits`, so a click can find it */
    function partsLane(ctx, row) {
      const tr = S.tracks[row.ti], d = tr.d, a = tr.anchor, R0 = d.read;
      if (!R0) return;
      const pick = S.pick && S.pick.ti === row.ti ? S.pick : null;
      const by = row.y + row.h - 9;
      ctx.font = '10.5px ' + B.FONT_D; ctx.textBaseline = 'middle';
      R0.holds.forEach((h, i) => {
        const xa = X(d.slot[h.k0] - a), xb = X(d.slot[h.k1] - a);
        if (xb < L || xa > W - R) return;
        const lit = pick && pick.kind === 'hold' && pick.i === i;
        ctx.fillStyle = lit ? '#4d6457' : h.isFlight ? '#34463b' : '#26332b';
        ctx.fillRect(xa, by, Math.max(1, xb - xa), 7);
        if (lit) { ctx.strokeStyle = B.INK.text; ctx.strokeRect(crisp(xa) - 1, crisp(by) - 1, Math.max(1, Math.round(xb - xa)) + 2, 10); }
        const tw = ctx.measureText(h.name).width;
        const cx = clamp((Math.max(xa, L) + Math.min(xb, W - R)) / 2, L + tw / 2 + 2, W - R - tw / 2 - 2);
        if (Math.min(xb, W - R) - Math.max(xa, L) > tw + 8) { ctx.fillStyle = lit ? B.INK.text : B.INK.text2; ctx.textAlign = 'center'; ctx.fillText(h.name, cx, row.y + 7); }
        hits.push({ ti: row.ti, kind: 'hold', i, x0: Math.max(L, xa), x1: Math.min(W - R, xb), y0: row.y, y1: row.y + row.h, tag: null });
      });
      let lastX = -1e9;
      R0.jumps.forEach((J, i) => {
        const xa = X(d.slot[J.k0] - a), xb = X(d.slot[J.k1] - a), xs = X(J.at - a);
        if (xb < L - 2 || xa > W - R + 2) return;
        const lit = pick && pick.kind === 'jump' && pick.i === i, tag = B.tags ? B.tags.get(d, J) : null;
        ctx.fillStyle = lit ? B.INK.now : 'rgba(230,236,232,.75)';
        ctx.fillRect(xa, by - 2, Math.max(2, xb - xa), 11);
        const bar = { ti: row.ti, kind: 'jump', i, x0: xa - 1, x1: Math.max(xa + 2, xb) + 1, y0: by - 3, y1: by + 10, tag: tag ? tag.what : null };
        ctx.font = '10.5px ' + B.FONT; ctx.textAlign = 'center';
        const text = B.jumpNo(J.no), tw = ctx.measureText(text).width + 8, cw = tag ? 17 : 0;
        if (xs - lastX < tw + cw + 2 && !lit) { hits.push(bar); return; }
        lastX = xs + cw;
        const bx = Math.round(xs - tw / 2);
        ctx.fillStyle = lit ? B.INK.now : '#18231d';
        ctx.fillRect(bx, row.y + 1, Math.round(tw), 13);
        ctx.strokeStyle = lit ? B.INK.now : 'rgba(230,236,232,.55)'; ctx.strokeRect(crisp(xs - tw / 2), crisp(row.y + 1), Math.round(tw) - 1, 12);
        ctx.fillStyle = lit ? '#0b100d' : B.INK.text; ctx.fillText(text, xs, row.y + 8);
        if (tag) tagChip(ctx, bx + Math.round(tw) + 1, row.y + 1, tag);
        hits.push({ ti: row.ti, kind: 'jump', i, x0: Math.min(bx, bar.x0), x1: Math.max(bx + Math.round(tw) + cw, bar.x1), y0: row.y, y1: row.y + row.h, tag: bar.tag, marker: true });
      });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    /* the chip: 16 x 13 px. text never wears the tag's colour: dark letters on a filled chip, light ones in an outline */
    function tagChip(ctx, x, y, tag) {
      const ink = B.tags.ink(tag.what);
      if (tag.sure) { ctx.fillStyle = ink; ctx.fillRect(x, y, 16, 13); }
      else { ctx.fillStyle = '#18231d'; ctx.fillRect(x, y, 16, 13); ctx.strokeStyle = ink; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.75, y + 0.75, 14.5, 11.5); ctx.lineWidth = 1; }
      ctx.font = '600 9.5px ' + B.FONT_D; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = tag.sure ? '#0b100d' : B.INK.text;
      ctx.fillText(TAG_LETTERS[tag.what] || '?', x + 8, y + 7);
    }

    function tagsLane(ctx, row) {
      const tr = S.tracks[row.ti], d = tr.d, a = tr.anchor;
      ctx.font = '11px ' + B.FONT_D; ctx.textBaseline = 'middle';
      for (const { jump, tag } of B.tags.forDelivery(d)) {
        const x = X(jump.at - a);
        if (x < L - 40 || x > W - R + 4) continue;
        const ink = B.tags.ink(tag.what), y = row.y + row.h / 2;
        if (tag.sure) { ctx.fillStyle = ink; ctx.fillRect(Math.round(x - 4), Math.round(y - 4), 8, 8); }
        else { ctx.strokeStyle = ink; ctx.lineWidth = 1.5; ctx.strokeRect(Math.round(x - 4) + 0.75, Math.round(y - 4) + 0.75, 6.5, 6.5); ctx.lineWidth = 1; }
        ctx.fillStyle = B.INK.text; ctx.fillText(tag.what + (tag.sure ? '' : '?'), x + 7, y + 0.5);
      }
      ctx.textBaseline = 'alphabetic';
    }

    function trackerLane(ctx, row) {
      const tr = S.tracks[row.ti], d = tr.d, a = tr.anchor, marks = B.others ? B.others.tracker(d) : [];
      ctx.font = '10.5px ' + B.FONT_D; ctx.textBaseline = 'middle';
      if (!marks.length) { ctx.fillStyle = B.INK.faint; ctx.fillText('no tracker marks for this delivery', L + 6, row.y + row.h / 2); return; }
      let lastEnd = -1e9;
      for (const m of marks) {
        const x = X(d.slot[m.k] - a);
        if (x < L - 2 || x > W - R + 2) continue;
        ctx.fillStyle = B.INK.text; ctx.fillRect(Math.round(x), row.y + 3, 1.5, row.h - 6);
        const tw = ctx.measureText(m.type).width;
        if (x + 4 > lastEnd) { ctx.fillStyle = B.INK.text2; ctx.fillText(m.type, x + 4, row.y + row.h / 2); lastEnd = x + 4 + tw + 6; }
      }
      ctx.textBaseline = 'alphabetic';
    }

    function soundLane(ctx, row) {
      const tr = S.tracks[row.ti], d = tr.d, a = tr.anchor, s = B.others ? B.others.sound(d) : null;
      ctx.font = '10.5px ' + B.FONT_D; ctx.textBaseline = 'middle';
      if (!s || !s.has_clip) { ctx.fillStyle = B.INK.faint; ctx.fillText('no clip for this delivery', L + 6, row.y + row.h / 2); ctx.textBaseline = 'alphabetic'; return; }
      const top = s.onsets.reduce((m, o) => Math.max(m, o.level || 0), 0) || 1;
      ctx.strokeStyle = B.INK.text2; ctx.fillStyle = B.INK.text;
      ctx.beginPath();
      for (const o of s.onsets) {
        const x = X(o.slot - a);
        if (x < L - 2 || x > W - R + 2) continue;
        const y = row.y + row.h - 2 - (o.level / top) * (row.h - 6);
        ctx.moveTo(crisp(x), row.y + row.h - 2); ctx.lineTo(crisp(x), y);
      }
      ctx.stroke();
      for (const o of s.onsets) {
        const x = X(o.slot - a);
        if (x < L - 2 || x > W - R + 2) continue;
        const y = row.y + row.h - 2 - (o.level / top) * (row.h - 6);
        ctx.beginPath(); ctx.arc(x, y, 2.5, 0, TAU); ctx.fill();
      }
      if (!s.onsets.length) { ctx.fillStyle = B.INK.faint; ctx.fillText('no sharp sounds found in this clip', L + 6, row.y + row.h / 2); }
      ctx.textBaseline = 'alphabetic';
    }

    /* the time axis, in ms from the anchors, with the zero named */
    function drawAxis(ctx) {
      const y = H - AXIS + 4, x0 = L, x1 = W - R;
      ctx.strokeStyle = B.INK.hair2; ctx.beginPath(); ctx.moveTo(x0, crisp(y)); ctx.lineTo(x1, crisp(y)); ctx.stroke();
      const total = (S.t1 - S.t0) * 5, room = Math.max(2, Math.floor((x1 - x0) / 78));
      const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000];
      const stepMs = steps.find((v) => total / v <= room) || 50000, stepT = stepMs / 5;
      ctx.font = '10.5px ' + B.FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (let t = Math.ceil(S.t0 / stepT) * stepT; t <= S.t1; t += stepT) {
        const x = crisp(X(t)), ms = t * 5;
        ctx.strokeStyle = ms === 0 ? 'rgba(230,236,232,.45)' : B.INK.hair;
        ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, y + 4); ctx.stroke();
        ctx.fillStyle = ms === 0 ? B.INK.text : B.INK.text2;
        const label = ms === 0 ? (config.zeroLabel || '0') : (stepMs >= 1000 ? B.fmt.num(ms / 1000, stepMs % 1000 ? 1 : 0, true) + ' s' : B.fmt.ms(ms, false, true));
        ctx.font = (ms === 0 ? '11px ' + B.FONT_D : '10.5px ' + B.FONT);
        ctx.fillText(label, clamp(x, x0 + 14, x1 - 14), y + 7);
      }
      ctx.textAlign = 'left'; ctx.font = '10.5px ' + B.FONT_D; ctx.fillStyle = B.INK.faint;
      ctx.fillText(stepMs >= 1000 ? 'time' : 'ms', 8, y + 7);
      ctx.textBaseline = 'alphabetic';
    }

    function shadeOutside(ctx, ta, tb) {
      const xa = clamp(X(Math.min(ta, tb) - 0.5), L, W - R), xb = clamp(X(Math.max(ta, tb) + 0.5), L, W - R);
      ctx.fillStyle = 'rgba(8,12,10,.5)';
      const bottom = H - AXIS + 4;
      if (xa > L) ctx.fillRect(L, TOP, xa - L, bottom - TOP);
      if (xb < W - R) ctx.fillRect(xb, TOP, W - R - xb, bottom - TOP);
    }
    function drawBrush(ctx) {
      const xa = clamp(X(Math.min(brush.a, brush.b)), L, W - R), xb = clamp(X(Math.max(brush.a, brush.b)), L, W - R);
      ctx.fillStyle = 'rgba(230,236,232,.08)'; ctx.fillRect(xa, TOP, xb - xa, H - AXIS + 4 - TOP);
      ctx.strokeStyle = 'rgba(230,236,232,.6)';
      ctx.beginPath(); ctx.moveTo(crisp(xa), TOP); ctx.lineTo(crisp(xa), H - AXIS + 4); ctx.moveTo(crisp(xb), TOP); ctx.lineTo(crisp(xb), H - AXIS + 4); ctx.stroke();
    }

    /* the loop: a bracket along the time axis from its first slot to its last, ends turned up */
    function drawLoop(ctx, ta, tb) {
      const y = H - AXIS + 4, xa = X(Math.min(ta, tb)), xb = X(Math.max(ta, tb));
      if (xb < L || xa > W - R) return;
      const a = clamp(xa, L, W - R), b = clamp(xb, L, W - R);
      ctx.fillStyle = 'rgba(230,236,232,.62)';
      ctx.fillRect(a, y - 1, Math.max(1, b - a), 3);
      ctx.fillStyle = 'rgba(230,236,232,.8)';
      if (xa >= L) ctx.fillRect(Math.round(xa) - 1, y - 6, 2, 8);
      if (xb <= W - R) ctx.fillRect(Math.round(xb) - 1, y - 6, 2, 8);
    }

    /* now: a white line through every lane, dotted when that slot was lost; its time sits on the time axis */
    function drawNow(ctx) {
      if (S.now === null || S.now === undefined) return;
      const x = crisp(X(Math.floor(S.now)));
      if (x < L - 1 || x > W - R + 1) return;
      const tr = S.tracks[0], slot = tr.anchor + Math.floor(S.now), k = N.rowAt(tr.d, slot), missing = tr.d.slot[k] !== slot;
      ctx.strokeStyle = missing ? 'rgba(255,255,255,.55)' : B.INK.now; ctx.setLineDash(missing ? [2, 4] : []);
      ctx.beginPath(); ctx.moveTo(x, TOP - 3); ctx.lineTo(x, H - AXIS + 4); ctx.stroke(); ctx.setLineDash([]);
      // on the axis band: a light label, so it reads as the playhead's own (the pointer's is dark)
      ctx.font = '10.5px ' + B.FONT;
      const text = B.fmt.ms(Math.floor(S.now) * 5, true, true) + (missing ? ' · no sample' : '');
      const w = ctx.measureText(text).width, cx = clamp(x, L + w / 2 + 4, W - R - w / 2 - 4);
      ctx.fillStyle = missing ? '#a3b3a9' : B.INK.text; ctx.fillRect(Math.round(cx - w / 2 - 4), H - AXIS + 9, Math.round(w + 8), 15);
      ctx.fillStyle = B.INK.surface; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, cx, H - AXIS + 16.5);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    /* the crosshair: a hairline at the slot under the pointer, its time on the axis, each lane's value beside it */
    function drawHover(ctx) {
      const t = Math.round(hover), x = crisp(X(t));
      if (x < L || x > W - R) return;
      ctx.strokeStyle = 'rgba(230,236,232,.35)'; ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, H - AXIS + 4); ctx.stroke();
      // the time, on the axis band
      ctx.font = '10.5px ' + B.FONT;
      const label = B.fmt.ms(t * 5, true, true), w = ctx.measureText(label).width, cx = clamp(x, L + w / 2 + 3, W - R - w / 2 - 3);
      ctx.fillStyle = '#1b2620'; ctx.fillRect(cx - w / 2 - 4, H - AXIS + 9, w + 8, 15);
      ctx.fillStyle = B.INK.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, cx, H - AXIS + 16.5);
      ctx.textAlign = 'left';
      for (const row of rows) {
        const text = valueText(row, t);
        if (!text) continue;
        const tw = ctx.measureText(text).width, right = x + 8 + tw + 6 < W - R;
        const bx = right ? x + 6 : x - 6 - tw - 6, by = row.y + Math.min(row.h / 2, 12) - 7;
        ctx.fillStyle = 'rgba(11,16,13,.88)'; ctx.fillRect(bx, by, tw + 6, 14);
        ctx.fillStyle = B.INK.text; ctx.fillText(text, bx + 3, by + 7.5);
      }
      ctx.textBaseline = 'alphabetic';
    }
    /* what a lane says at slot offset t: per track, the sample in exactly that slot, or "no sample" */
    function valueText(row, t) {
      const lane = row.lane, ids = tracksOf(row), parts = [];
      for (const ti of ids) {
        const tr = S.tracks[ti], d = tr.d, slot = tr.anchor + t, k = N.rowAt(d, slot), here = d.slot[k] === slot;
        let text = '';
        if (lane.kind === 'value') text = here ? (lane.get(d, k) == null ? B.fmt.NIL : lane.fmt(lane.get(d, k), lane.wall ? lane.wall(d, k) : false)) : 'no sample';
        else if (lane.kind === 'parts') {
          if (!here || !d.read) continue;
          const p = B.partAt(d, k);
          if (p.kind === 'jump') {
            const J = d.read.jumps[p.i], tag = B.tags ? B.tags.get(d, J) : null;
            text = 'jump ' + B.jumpNo(J.no) + (tag ? ' · yours: ' + tag.what + (tag.sure ? ', sure' : ', unsure') : '');
          } else text = p.kind === 'hold' ? d.read.holds[p.i].name : '';
        } else if (lane.kind === 'tracker') {
          const m = (B.others ? B.others.tracker(d) : []).find((q) => Math.abs(d.slot[q.k] - slot) <= 1);
          text = m ? m.type : '';
        } else if (lane.kind === 'sound') {
          const s = B.others ? B.others.sound(d) : null, o = s && s.onsets.find((q) => Math.abs(q.slot - slot) <= 1.5);
          text = o ? 'onset, level ' + B.fmt.num(o.level, 2) : '';
        }
        if (text) parts.push(ids.length > 1 ? (tr.label || '') + ' ' + text : text);
      }
      return parts.join(' · ');
    }

    /* ---------------------------------------------------------------- hands */
    const pointer = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const rowAtY = (y) => rows.find((r) => y >= r.y - GAP / 2 && y <= r.y + r.h + GAP / 2) || null;
    const span0 = () => {
      let lo = Infinity, hi = -Infinity;
      for (const tr of S.tracks) { lo = Math.min(lo, tr.d.slot[0] - tr.anchor); hi = Math.max(hi, tr.d.slot[tr.d.n - 1] - tr.anchor); }
      return [lo, hi];
    };
    function propose(t0, t1) {
      const [lo, hi] = span0(), margin = 40, most = hi - lo + 2 * margin;
      let w = clamp(t1 - t0, 12, most);
      t0 = clamp(t0, lo - margin, hi + margin - w);
      if (config.onView) config.onView(t0, t0 + w);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !S.tracks.length) return;
      const p = pointer(e);
      canvas.setPointerCapture(e.pointerId);
      if (p.y > H - AXIS) press = { mode: 'pan', x: p.x, t0: S.t0, t1: S.t1 };
      else press = { mode: 'lanes', x: p.x, y: p.y, t: T(p.x), row: rowAtY(p.y) };
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = pointer(e);
      if (press && press.mode === 'pan') {
        const dt = (p.x - press.x) / Math.max(1, W - L - R) * (press.t1 - press.t0);
        propose(press.t0 - dt, press.t1 - dt);
        return;
      }
      if (press && press.mode === 'lanes' && Math.abs(p.x - press.x) > 4) brush = { a: press.t, b: T(clamp(p.x, L, W - R)) };
      hover = p.x >= L && p.x <= W - R ? T(p.x) : null;
      hoverRow = rowAtY(p.y);
      canvas.style.cursor = p.y > H - AXIS ? 'ew-resize' : !press && config.onPart && partHit(hoverRow, p.x) ? 'pointer' : 'crosshair';
      B.schedule(view, draw);
    });
    /* what a click at x on a parts lane lands on: a jump's marker first, then a jump's rows, then a hold's bar */
    function partHit(row, x) {
      if (!row || row.lane.kind !== 'parts') return null;
      const mine = hits.filter((h) => h.ti === row.ti && x >= h.x0 - 2 && x <= h.x1 + 2);
      const near = (list) => list.sort((p, q) => Math.abs((p.x0 + p.x1) / 2 - x) - Math.abs((q.x0 + q.x1) / 2 - x))[0] || null;
      return near(mine.filter((h) => h.kind === 'jump' && h.marker)) || near(mine.filter((h) => h.kind === 'jump')) || near(mine.filter((h) => h.kind === 'hold'));
    }
    const release = (e) => {
      if (!press) return;
      const was = press;
      press = null;
      if (was.mode === 'lanes') {
        const ti = was.row && was.row.ti >= 0 ? was.row.ti : 0;
        if (brush) {
          const a = Math.round(Math.min(brush.a, brush.b)), b = Math.round(Math.max(brush.a, brush.b));
          brush = null;
          if (b > a && config.onBrush) config.onBrush(a, b, ti);
        } else if (e.type === 'pointerup') {
          const t = Math.round(was.t);
          let part = null;
          if (was.row && was.row.lane.kind === 'parts' && config.onPart) {
            const hit = partHit(was.row, was.x);
            if (hit) part = { kind: hit.kind, i: hit.i };
            else {
              const tr = S.tracks[ti], k = N.rowAt(tr.d, tr.anchor + t), at = B.partAt(tr.d, k);
              if (at.kind !== 'none') part = at;
            }
            if (part) config.onPart(ti, part.kind, part.i);
          }
          if (config.onNow && !(part && config.partOnly)) config.onNow(t, ti);
        }
      }
      B.schedule(view, draw);
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', (e) => { brush = null; release(e); });
    canvas.addEventListener('pointerleave', () => { if (hover !== null) { hover = null; hoverRow = null; B.schedule(view, draw); } });
    canvas.addEventListener('wheel', (e) => {
      if (!S.tracks.length) return;
      e.preventDefault();
      const p = pointer(e), w = S.t1 - S.t0;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / Math.max(1, W - L - R) * w;
        propose(S.t0 + d, S.t1 + d);
      } else {
        const at = T(clamp(p.x, L, W - R)), f = Math.exp(e.deltaY * 0.0015);
        propose(at - (at - S.t0) * f, at + (S.t1 - at) * f);
      }
    }, { passive: false });
    canvas.addEventListener('dblclick', () => { if (config.onReset) config.onReset(); });
    if (window.ResizeObserver) new ResizeObserver(() => B.schedule(view, draw)).observe(canvas);

    const view = {
      canvas,
      get hover() { return hover === null ? null : Math.round(hover); },
      set(o) {
        for (const key of ['tracks', 't0', 't1', 'now', 'shade', 'pick', 'loop']) if (o && key in o) S[key] = o[key];
        B.schedule(view, draw);
      },
      draw,
      /* for tests and other views: where a slot offset sits, in css pixels from the canvas's left edge */
      xOf: (t) => X(t),
      rows: () => rows.map((r) => ({ id: r.lane.id, ti: r.ti, y: r.y, h: r.h })),
      stamps: () => stamped.map((s) => Object.assign({}, s)),
      hits: () => hits.map((h) => Object.assign({}, h))
    };
    return view;
  };
})();

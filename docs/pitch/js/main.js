/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.

   main ~ the clock, the loop, the camera, the hands (controller, keys, mouse) and the words.
   rows come from needle (rows.js), jumps and their measures from bench (read.js): nothing is read twice.

   the page makes two choices of its own, both from recorded rows only:
     contact   the first jump, from jump 1 on, that starts within 2.6 m of the stumps (bench's 'near the batter').
               it is the page's time zero. checked, not used: it is the jump the tracker calls contact in 59 of 64.
     stretch   the rows on show run from the start of the ball's flight to 0.75 s after that contact,
               and the part that loops is 0.25 s before it to 0.5 s after. */
(function () {
  const N = window.NEEDLE, B = window.BENCH, P = window.PITCH, RC = window.RC;
  const $ = (id) => document.getElementById(id);
  const MPH = 2.2369363, SLOT_S = 0.005, NEAR_M = 2.6, AFTER = 150, FLIGHT_MAX = 400;
  const LENSES = ['path', 'spin', 'shock'];
  const LENS_SAY = { path: 'positions only', spin: 'ring = size of the reading · 1 cm per g', shock: 'ring = change since the sample before · 1 cm per g' };
  const OVER_SAY = ['', 'all 68 · each where it was', 'all 68 · moved to leave from this contact'];
  const HANDS = { cinema: 0.35, normal: 1, sport: 2.2 };      // the C / N / S switch: how fast the dials and sticks act
  const TAG_KEY = 'arc.bench.tags.v1';
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------------------------------------------------------- rows in, read once */
  const list = window.ARC_RAW.deliveries.map(N.prep);
  B.readAll(list);
  function nearJump(d) {
    const R = d.read;
    if (R.first < 0) return null;
    for (let i = R.first; i < R.jumps.length; i++) if (R.jumps[i].place.x <= NEAR_M) return R.jumps[i];
    return null;
  }
  for (const d of list) {
    const R = d.read, C = nearJump(d) || (R.first >= 0 ? R.jumps[R.first] : R.jumps[0] || null);
    d.contact = C;
    d.c0 = C ? C.at : d.zero;                                   // this delivery's time zero, in slots
    const f = d.flight, start = f && d.slot[f.k0] < d.c0 ? Math.max(d.slot[f.k0], d.c0 - FLIGHT_MAX) : d.c0 - 100;
    d.q0 = N.rowFrom(d, start); d.q1 = N.rowAt(d, d.c0 + AFTER);
    d.home = { s0: Math.max(d.slot[d.q0], d.c0 - 50), s1: Math.min(d.slot[d.q1], d.c0 + 100) };
    d.stops = R.jumps.filter((J) => J.at >= d.c0 - 60 && J.at <= d.c0 + 100);     // the jumps the back buttons step through
    d.cstop = Math.max(0, d.stops.indexOf(C));
  }

  /* ---------------------------------------------------------------- state */
  const S = { di: 0, pos: 0, playing: !reduced, pace: 1, loop: { s0: 0, s1: 0 }, stop: -1, lens: 'path', over: 0, peek: false, box: true, hands: 1, fine: false };
  let posF = 0, restLeft = 0, dirty = true, glide = null, lastT = 0, marks = null, marksKey = '', fitKey = '', fitNow = null, tags = {};
  const sel = () => list[S.di];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  window.PITCH_STATE = S; window.PITCH_LIST = list;

  function loadTags() {
    try { const o = JSON.parse(localStorage.getItem(TAG_KEY) || 'null'); tags = o && o.tags && typeof o.tags === 'object' ? o.tags : {}; } catch (e) { tags = {}; }
    dirty = true;
  }
  const tagOf = (d, J) => { const t = tags[d.id + ':' + J.peakSlot]; return t ? t.what : null; };

  /* ---------------------------------------------------------------- the clock */
  function setPos(s) {
    const d = sel();
    posF = clamp(s, d.slot[d.q0], d.slot[d.q1]);
    const p = Math.round(posF);
    if (p !== S.pos) { S.pos = p; say(); }
    dirty = true;
  }
  function setLoop(s0, s1) { S.loop = { s0, s1 }; restLeft = 0; S.pos = NaN; setPos(s0); }
  function toggle(on) { S.playing = on == null ? !S.playing : !!on; restLeft = 0; status(); }
  /* one pass over the loop takes 2.5 to 8 seconds whatever its length, then rests half a second. whole slots only */
  function advance(dt) {
    const len = Math.max(1, S.loop.s1 - S.loop.s0);
    if (restLeft > 0) { restLeft -= dt; if (restLeft <= 0) setPos(S.loop.s0); return; }
    if (posF < S.loop.s0 || posF > S.loop.s1) posF = S.loop.s0;
    posF += len / (clamp(2.5 + 3.5 * len * SLOT_S, 2.5, 8) / S.pace) * dt;
    if (posF >= S.loop.s1) { posF = S.loop.s1; restLeft = 0.5; }
    const p = Math.floor(posF);
    if (p !== S.pos) { S.pos = p; say(); dirty = true; }
  }

  /* ---------------------------------------------------------------- choosing */
  function select(di) {
    S.di = (di % list.length + list.length) % list.length;
    const d = sel();
    S.stop = -1; setLoop(d.home.s0, d.home.s1);
    if (window.LINKS) window.LINKS.show(d.id);          // the address and the links to the other pages follow
    title(); sayFocus(); dirty = true;
  }
  /* isolate one of the delivery's jumps: it loops, and the camera's look-at point glides to where it happened */
  function focus(n) {
    const d = sel(), J = d.stops[n];
    if (n < 0 || !J) { S.stop = -1; setLoop(d.home.s0, d.home.s1); sayFocus(); return; }
    S.stop = n;
    setLoop(Math.max(d.slot[d.q0], J.at - 12), Math.min(d.slot[d.q1], d.slot[J.k1] + 24));
    glideTo({ tx: J.place.x, ty: Math.max(0.25, J.place.y), tz: J.place.z, dist: Math.min(P.cam.dist, 4.4) });
    sayFocus();
  }
  /* the next or previous jump. past the last one it carries on into the next delivery, at its contact */
  function step(dir) {
    const d = sel(), n = S.stop < 0 ? (dir > 0 ? d.cstop : d.cstop - 1) : S.stop + dir;
    if (n >= d.stops.length) { select(S.di + 1); focus(sel().cstop); }
    else if (n < 0) { select(S.di - 1); focus(sel().cstop); }
    else focus(n);
  }
  function lens(to) { S.lens = to || LENSES[(LENSES.indexOf(S.lens) + 1) % LENSES.length]; status(); dirty = true; }
  function over(to) { S.over = to == null ? (S.over + 1) % 3 : to; status(); dirty = true; }
  function box(on) { S.box = on == null ? !S.box : !!on; $('inset').hidden = !S.box; dirty = true; }

  /* ---------------------------------------------------------------- the camera */
  function glideTo(to) { if (reduced) { Object.assign(P.cam, to); dirty = true; glide = null; } else glide = to; }
  function ease(dt) {
    const c = P.cam, a = 1 - Math.exp(-dt / 0.16);
    let far = 0;
    for (const key in glide) { const gap = glide[key] - c[key]; c[key] += gap * a; far = Math.max(far, Math.abs(gap)); }
    if (far < 0.002) { Object.assign(c, glide); glide = null; }
    dirty = true;
  }
  function home(level) {
    const C = sel().contact;
    if (level === 'pitch') glideTo(Object.assign({}, P.homes.pitch));
    else glideTo(Object.assign({ tx: C ? C.place.x : 1.8, ty: 0.55, tz: C ? C.place.z : 0 }, P.homes.contact));
  }
  function turn(dyaw, dtilt) {
    glide = null;
    P.cam.yaw += dyaw; P.cam.tilt = clamp(P.cam.tilt + dtilt, P.limits.tilt[0], P.limits.tilt[1]);
    dirty = true;
  }
  function slide(right, into) {
    glide = null;
    const g = P.ground();
    P.cam.tx = clamp(P.cam.tx + g.rx * right + g.fx * into, -6, 26); P.cam.tz = clamp(P.cam.tz + g.rz * right + g.fz * into, -8, 8);
    dirty = true;
  }
  function zoom(factor) { glide = null; P.cam.dist = clamp(P.cam.dist * factor, P.limits.dist[0], P.limits.dist[1]); dirty = true; }

  /* ---------------------------------------------------------------- the controller
     dials and sticks are rates: they act for as long as they are held off centre, and stop when let go.
       left dial    time. right over = about 1.2 s of recording a second. with the switch on C, each touch is one sample
       right dial   closer / further
       left stick   slide the look-at point over the ground
       right stick  swing round it, and lift over it
       C1 / C2      previous / next jump (held: previous / next delivery)
       record       the lens (held: the small box on or off)
       shutter      half: every delivery while held. full: keep them, then move them to one point, then off
       pause        play / pause (held: back to the usual view)
       C · N · S    how fast the dials and sticks act

     the controller speaks about nine times a second, and every few seconds it goes silent for up to a second.
     so every control answers hard the moment it leaves the centre, keeps acting between frames, and eases off
     once a silence runs past a quarter of a second: a stick let go during a silence does not run on. */
  const sharp = (v) => Math.sign(v) * (1 - Math.pow(1 - Math.abs(v), 1.7));      // quick off the centre: a fifth of the travel gives a third of the rate
  let dialHeld = 0;                                                                // seconds the left dial has been off centre (fine hands)
  function hands(dt) {
    const r = RC.state;
    if (!r.live) return;
    const age = RC.age(), ease = age < 250 ? 1 : Math.exp(-(age - 250) / 180), k = S.hands * ease;
    if (r.lw) {
      if (S.playing) toggle(false);
      if (!S.fine) setPos(posF + Math.sign(r.lw) * (8 + 232 * Math.abs(sharp(r.lw))) * k * dt);
      else if ((dialHeld += dt) > 0.3) setPos(posF + Math.sign(r.lw) * (10 + 70 * Math.abs(sharp(r.lw))) * ease * dt);   // held: a slow run
    } else dialHeld = 0;
    if (r.rx || r.ry) turn(-sharp(r.rx) * 2.0 * k * dt, sharp(r.ry) * 1.3 * k * dt);
    if (r.lx || r.ly) slide(sharp(r.lx) * 0.8 * P.cam.dist * k * dt, sharp(r.ly) * 0.8 * P.cam.dist * k * dt);
    if (r.rw) zoom(Math.exp(-sharp(r.rw) * 1.8 * k * dt));
  }
  // fine hands: the moment the left dial leaves the centre, time moves exactly one sample that way
  RC.on('start', (key, v) => { if (key === 'lw' && S.fine) { toggle(false); setPos(Math.round(posF) + Math.sign(v)); } });
  RC.on('press', (name) => {
    if (name === 'c2') step(1); else if (name === 'c1') step(-1);
    else if (name === 'record') lens(); else if (name === 'camera_full') over(); else if (name === 'rth') toggle();
  });
  RC.on('hold', (name) => {
    if (name === 'c2') select(S.di + 1); else if (name === 'c1') select(S.di - 1);
    else if (name === 'rth') { focus(-1); home('contact'); } else if (name === 'record') box();
  });
  RC.on('down', (name) => { if (name === 'camera_half') { S.peek = true; status(); dirty = true; } });
  RC.on('up', (name) => { if (name === 'camera_half') { S.peek = false; status(); dirty = true; } });
  RC.on('mode', (mode) => { S.hands = HANDS[mode] || 1; S.fine = mode === 'cinema'; status(); });
  for (const what of ['live', 'bridge', 'status', 'info']) RC.on(what, () => status());

  /* ---------------------------------------------------------------- fitted, not recorded
     the same fit bench makes (read.js): a straight line through up to 20 rows of the hold before a jump, and
     of the hold after it. here the line itself is kept, to draw a tenth of a second of it either side. */
  function fitLine(d, i0, i1) {
    const m = i1 - i0 + 1;
    if (m < 6) return null;
    let st = 0, sx = 0, sy = 0, sz = 0;
    for (let k = i0; k <= i1; k++) { st += d.slot[k]; sx += d.x[k]; sy += d.y[k]; sz += d.z[k]; }
    const tm = st / m, xm = sx / m, ym = sy / m, zm = sz / m;
    let uu = 0, ux = 0, uy = 0, uz = 0;
    for (let k = i0; k <= i1; k++) { const u = d.slot[k] - tm; uu += u * u; ux += u * d.x[k]; uy += u * d.y[k]; uz += u * d.z[k]; }
    if (!(uu > 0)) return null;
    const v = [ux / uu, uy / uu, uz / uu];                      // metres per slot
    return { speed: Math.hypot(v[0], v[1], v[2]) / SLOT_S, at: (s) => [xm + v[0] * (s - tm), ym + v[1] * (s - tm), zm + v[2] * (s - tm)] };
  }
  function fitOf(d, J) {
    const key = d.id + ':' + J.i;
    if (key === fitKey) return fitNow;
    const R = d.read, hb = J.holdBefore >= 0 ? R.holds[J.holdBefore] : null, ha = J.holdAfter >= 0 ? R.holds[J.holdAfter] : null;
    const fin = hb ? fitLine(d, Math.max(hb.k0, hb.k1 - 19), hb.k1) : null, fout = ha ? fitLine(d, ha.k0, Math.min(ha.k1, ha.k0 + 19)) : null;
    const sIn = d.slot[J.k0], sOut = d.slot[J.k1];
    fitKey = key;
    fitNow = { a0: fin ? fin.at(sIn - 20) : null, a1: fin ? fin.at(sIn) : null, b0: fout ? fout.at(sOut) : null, b1: fout ? fout.at(sOut + 20) : null,
      speedIn: fin ? fin.speed : null, speedOut: fout ? fout.speed : null };
    return fitNow;
  }
  P.fitOf = fitOf;

  /* every other delivery at the same moment after its own contact: its last 60 ms, and where it was at the contact */
  const ZERO = [0, 0, 0];
  function othersNow(d) {
    const rel = S.pos - d.c0, out = [];
    const base = d.contact ? d.contact.place : null, one = S.over === 2;
    for (const e of list) {
      if (e === d) continue;
      const k1 = N.rowAt(e, e.c0 + rel);
      if (e.slot[k1] > e.c0 + rel || e.slot[k1] < e.c0 + rel - 12 || k1 < e.q0) continue;      // nothing recorded near that moment
      let k0 = k1;
      while (k0 > e.q0 && e.slot[k0 - 1] >= e.c0 + rel - 12) k0--;
      const at = e.contact ? e.contact.place : null;
      const off = one && base && at ? [base.x - at.x, base.y - at.y, base.z - at.z] : ZERO;
      out.push({ d: e, k0, k1, off, ink: e.session === 'batpad' ? P.INK.bat : P.INK.pad, from: rel > 0 && at ? [at.x + off[0], at.y + off[1], at.z + off[2]] : null });
    }
    return out;
  }

  /* ---------------------------------------------------------------- words */
  const F = {
    m: (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(2),
    g: (raw) => (raw == null ? '·' : (raw / N.G).toFixed(1)),
    mph: (v) => (v == null ? '·' : (v * MPH).toFixed(1) + ' mph'),
    pct: (v) => (v == null ? '·' : Math.round(v * 100) + '%'),
    deg: (v) => (v == null ? '·' : Math.round(v) + '°')
  };
  function title() {
    const d = sel();
    $('who').textContent = 'delivery ' + d.id;
    $('session').textContent = d.session + ' session';
    $('note').textContent = d.note ? '“' + d.note + '”' : '';
    $('speed').textContent = d.speed != null ? d.speed.toFixed(1) + ' mph recorded' : '';
  }
  function say() {
    const d = sel();
    if (!Number.isFinite(S.pos)) return;
    const k = N.rowAt(d, S.pos), missing = d.slot[k] !== S.pos, ms = (S.pos - d.c0) * 5;
    $('when').textContent = (ms > 0 ? '+' : ms < 0 ? '−' : '') + Math.abs(ms) + ' ms';
    $('place').textContent = missing ? 'no sample in this slot' : F.m(d.x[k]) + ' m from the stumps · ' + F.m(d.y[k]) + ' m up · ' + F.m(d.z[k]) + ' m across';
    $('felt').textContent = missing ? '' : (d.wall[k] ? 'at least ' : '') + F.g(d.size[k]) + ' g';
  }
  function sayFocus() {
    const d = sel(), J = S.stop >= 0 ? d.stops[S.stop] : null, el = $('focus');
    el.hidden = !J;
    if (!J) return;
    const tag = tagOf(d, J);
    $('focus-say').textContent = 'jump ' + J.no + (tag ? ' · your tag: ' + tag : '') + ' · in ' + F.mph(J.speedBefore) + ' · out ' + F.mph(J.speedAfter) + ' · kept ' + F.pct(J.keptSpeed) +
      ' · turned ' + F.deg(J.deflect) + ' · lasted ' + J.ms + ' ms · ' + F.g(J.sizeBefore) + ' → ' + F.g(J.sizeAfter) + ' g';
  }
  function status() {
    $('lens').textContent = 'lens: ' + S.lens;
    $('lens-say').textContent = LENS_SAY[S.lens];
    const on = S.over || (S.peek ? 1 : 0);
    $('over').textContent = OVER_SAY[on];
    $('over').hidden = !on;
    $('paused').hidden = S.playing;
    const r = RC.state, el = $('rc');
    el.dataset.state = r.live ? 'live' : r.bridge ? 'quiet' : 'off';
    $('rc-say').textContent = r.live ? 'controller · ' + (r.mode ? r.mode[0].toUpperCase() : '·') + (r.hz ? ' · ' + r.hz.toFixed(0) + ' Hz' : '') + (r.battery != null ? ' · ' + r.battery + '%' : '')
      : r.bridge ? 'controller quiet' : 'no controller';
    el.title = r.live ? 'the DJI RC is sending frames. C / N / S is its mode switch: how fast the dials and sticks act.'
      : r.bridge ? 'the bridge is running but the controller is not sending. is it awake, and on this wifi?'
      : RC.wanted() ? 'no bridge found. start it with: node rc/bridge.mjs' : 'the controller works from a copy on your own laptop: node rc/bridge.mjs, then http://127.0.0.1:5198/pitch/';
  }

  /* ---------------------------------------------------------------- drawing */
  const space = $('space'), strip = $('strip'), boxEl = $('box');
  const sctx = space.getContext('2d'), tctx = strip.getContext('2d'), bctx = boxEl.getContext('2d');
  const size = new Map();
  function fit(canvas, ctx) {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    size.set(canvas, { w, h });
    return size.get(canvas);
  }

  const STRIP = { L: 78, R: 16, T: 17, B: 17 };
  function stripX(d, w) { const a = d.slot[d.q0], b = d.slot[d.q1]; return (s) => STRIP.L + (s - a) / Math.max(1, b - a) * (w - STRIP.L - STRIP.R); }
  function drawStrip(d, k, missing) {
    const { w, h } = fit(strip, tctx), I = P.INK, X = stripX(d, w), top = STRIP.T, bot = h - STRIP.B, mid = top + (bot - top) * 0.62;
    tctx.clearRect(0, 0, w, h);
    tctx.font = '10px ' + P.FONT; tctx.textBaseline = 'middle'; tctx.lineWidth = 1;
    // the stretch that loops
    tctx.fillStyle = P.rgba(I.hair, 0.55); tctx.fillRect(X(S.loop.s0), top, X(S.loop.s1) - X(S.loop.s0), bot - top);
    // lost samples: a hatch of nothing
    tctx.fillStyle = P.rgba(I.page, 1);
    for (let r = d.q0 + 1; r <= d.q1; r++) if (d.lost[r] > 0) tctx.fillRect(X(d.slot[r - 1] + 0.5), top, X(d.slot[r] - 0.5) - X(d.slot[r - 1] + 0.5), bot - top);
    // ms from the contact
    tctx.strokeStyle = P.rgba(I.hair2, 1); tctx.fillStyle = P.rgba(I.faint, 1); tctx.textAlign = 'center';
    tctx.beginPath();
    const a = d.slot[d.q0], b = d.slot[d.q1], every = b - a > 320 ? 100 : 40;
    for (let s = Math.ceil((a - d.c0) / every) * every + d.c0; s <= b; s += every) {
      const x = Math.round(X(s)) + 0.5;
      tctx.moveTo(x, bot); tctx.lineTo(x, bot + 3);
      tctx.fillText(s === d.c0 ? '0' : ((s - d.c0) * 5 > 0 ? '+' : '−') + Math.abs((s - d.c0) * 5), x, bot + 10);
    }
    tctx.moveTo(STRIP.L, bot + 0.5); tctx.lineTo(w - STRIP.R, bot + 0.5); tctx.stroke();
    // size of the reading, one dot per sample (top band), and its change since the sample before (bars, bottom band)
    const GY = (raw) => mid - Math.min(1, raw / 3.464) * (mid - top - 2), SY = (raw) => bot - Math.min(1, raw / 6.93) * (bot - mid - 3);
    tctx.textAlign = 'right'; tctx.fillStyle = P.rgba(I.faint, 1);
    tctx.fillText('size, g', STRIP.L - 8, (top + mid) / 2); tctx.fillText('change', STRIP.L - 8, (mid + bot) / 2 + 1);
    tctx.fillText('ms', STRIP.L - 8, bot + 10);
    for (const pass of [0, 1]) {
      tctx.fillStyle = pass ? P.rgba(I.reached, 0.95) : P.rgba(I.ahead, 0.9); tctx.beginPath();
      for (let r = d.q0; r <= d.q1; r++) if ((r <= k) === !!pass) tctx.rect(X(d.slot[r]) - 0.75, GY(d.size[r]) - 0.75, 1.5, 1.5);
      tctx.fill();
      tctx.strokeStyle = pass ? P.rgba(I.text, 0.8) : P.rgba(I.text2, 0.4); tctx.beginPath();
      for (let r = d.q0 + 1; r <= d.q1; r++) if ((r <= k) === !!pass && d.step[r] >= 0.03) { const x = Math.round(X(d.slot[r])) + 0.5; tctx.moveTo(x, bot); tctx.lineTo(x, SY(d.step[r])); }
      tctx.stroke();
    }
    // the jumps' numbers
    tctx.textAlign = 'center';
    for (let n = 0; n < d.stops.length; n++) {
      const J = d.stops[n], tag = tagOf(d, J), ink = tag ? I[tag] || I.other : n === S.stop ? I.now : I.text2;
      tctx.fillStyle = P.rgba(ink, n === S.stop ? 1 : 0.85);
      tctx.fillText(String(J.no), X(J.at), top - 8);
    }
    // now
    const x = Math.round(X(S.pos)) + 0.5;
    tctx.strokeStyle = P.rgba(I.now, missing ? 0.45 : 0.95); tctx.setLineDash(missing ? [2, 3] : []);
    tctx.beginPath(); tctx.moveTo(x, top - 2); tctx.lineTo(x, bot); tctx.stroke(); tctx.setLineDash([]);
  }

  function drawBox(d, l0, l1, k, missing) {
    if (!S.box) return;
    const { w, h } = fit(boxEl, bctx), b0 = Math.min(l0, k), b1 = Math.max(l1, k), key = d.id + ':' + b0 + ':' + b1;
    if (key !== marksKey) { marksKey = key; marks = N.marks(d, b0, b1); }
    bctx.clearRect(0, 0, w, h);
    N.aim();
    N.drawBox(bctx, w / 2, h / 2 + 4, Math.min(w, h) * 0.37, d, b0, b1, marks, { k, missing }, true);
  }

  function paint() {
    const d = sel(), { w, h } = fit(space, sctx);
    const k = clamp(N.rowAt(d, S.pos), d.q0, d.q1), missing = d.slot[k] !== S.pos;
    const l0 = N.rowFrom(d, S.loop.s0), l1 = N.rowAt(d, S.loop.s1);
    P.draw(sctx, w, h, {
      d, q0: d.q0, q1: d.q1, l0, l1, k, missing, lens: S.lens,
      stops: d.stops.map((J, n) => ({ J, tag: tagOf(d, J), on: n === S.stop })),
      fit: S.stop >= 0 ? fitOf(d, d.stops[S.stop]) : null,
      others: S.over || S.peek ? othersNow(d) : null
    });
    drawStrip(d, k, missing);
    drawBox(d, l0, l1, k, missing);
  }

  function frame(t) {
    const dt = Math.min(0.1, (t - lastT) / 1000 || 0);
    lastT = t;
    hands(dt);
    if (S.playing) advance(dt);
    if (glide) ease(dt);
    if (dirty) { dirty = false; paint(); }
    requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- mouse and keys: everything the controller does */
  let drag = null;
  space.addEventListener('pointerdown', (e) => {
    const r = space.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    drag = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button === 2 || e.shiftKey, px: x, py: y };
    space.setPointerCapture(e.pointerId);
  });
  space.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved < 4) return;
    if (drag.pan) { const perPx = P.cam.dist * 2 * Math.tan(18 * Math.PI / 180) / (size.get(space) || { h: 800 }).h; slide(-dx * perPx, dy * perPx); }
    else turn(dx * 0.006, dy * 0.005);
  });
  space.addEventListener('pointerup', () => {
    if (drag && drag.moved < 4) {
      const n = P.hitStop(drag.px, drag.py);
      if (n >= 0) focus(n === S.stop ? -1 : n);
      else { const k = P.rowAtPoint(drag.px, drag.py, 12); if (k >= 0) { toggle(false); setPos(sel().slot[k]); } }
    }
    drag = null;
  });
  space.addEventListener('contextmenu', (e) => e.preventDefault());
  space.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
  space.addEventListener('dblclick', () => home('contact'));

  let scrub = false;
  const stripSlot = (e) => { const d = sel(), r = strip.getBoundingClientRect(), a = d.slot[d.q0], b = d.slot[d.q1]; return a + (e.clientX - r.left - STRIP.L) / Math.max(1, r.width - STRIP.L - STRIP.R) * (b - a); };
  strip.addEventListener('pointerdown', (e) => { scrub = true; strip.setPointerCapture(e.pointerId); toggle(false); setPos(stripSlot(e)); });
  strip.addEventListener('pointermove', (e) => { if (scrub) setPos(stripSlot(e)); });
  strip.addEventListener('pointerup', () => { scrub = false; });
  strip.addEventListener('dblclick', () => { focus(-1); toggle(true); });

  function guide(open) {
    const el = $('guide'), on = open == null ? el.hidden : open;
    el.hidden = !on; $('guide-open').setAttribute('aria-expanded', String(on));
  }
  $('guide-open').addEventListener('click', () => guide());
  $('guide-close').addEventListener('click', () => guide(false));

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key;
    if (key === 'Escape') { if (!$('guide').hidden) guide(false); else focus(-1); }
    else if (key === ' ') toggle();
    else if (key === 'ArrowLeft' || key === 'ArrowRight') { toggle(false); setPos(S.pos + (key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)); }
    else if (key === 'ArrowUp') select(S.di - 1);
    else if (key === 'ArrowDown') select(S.di + 1);
    else if (key === 'j') step(1); else if (key === 'k') step(-1);
    else if (key === 'l') lens(); else if (key === 'a') over(); else if (key === 'b') box();
    else if (key === 'h') { focus(-1); home('contact'); } else if (key === 'f') home('pitch');
    else if (key === ',') S.pace = Math.max(0.25, S.pace / 2); else if (key === '.') S.pace = Math.min(4, S.pace * 2);
    else if (key === '?') guide();
    else return;
    e.preventDefault();
  });

  /* ---------------------------------------------------------------- go */
  P.api = { select, focus, step, setPos, lens, over, box, home, toggle, list,
    paintMs(n) { const t = performance.now(); for (let i = 0; i < (n || 30); i++) paint(); return (performance.now() - t) / (n || 30); } };
  new ResizeObserver(() => { dirty = true; }).observe(document.body);
  window.addEventListener('storage', (e) => { if (e.key === TAG_KEY) { loadTags(); sayFocus(); } });
  window.addEventListener('focus', () => { loadTags(); sayFocus(); });
  loadTags();

  const q = new URLSearchParams(location.search);
  const want = +q.get('d'), at = list.findIndex((d) => d.id === (want || 38));
  select(at >= 0 ? at : 0);
  home('contact'); if (glide) { Object.assign(P.cam, glide); glide = null; }
  status(); box(true);
  if (RC.wanted()) RC.connect(RC.asked());
  requestAnimationFrame(frame);
})();

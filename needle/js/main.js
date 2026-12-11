/* written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code.

   main ~ state, the clock, the controls, the wall of boxes, the readout.
   one position in time (`pos`, a slot) drives everything. the wall follows it:
   every box shows its own delivery at the same distance from its own first jump. */
(function () {
  const N = window.NEEDLE;
  const $ = (id) => document.getElementById(id);
  const data = window.ARC_RAW;
  const list = data.deliveries.map(N.prep);
  for (const d of list) d.marks = N.marks(d, d.k0, d.k1);       // each delivery's own second, for its small box
  const P = N.pick;

  const S = (N.state = {
    list, di: 0,
    pos: 0, posF: 0,              // now, as a slot on the selected delivery's own clock
    span: 'second', s0: 0, s1: 1, // the stretch of slots on show
    playing: false, speed: 0.1, hold: 0,
    turning: false,
    hover: null,                  // the slot under the pointer on the strip, or null
    over: -1                      // the delivery under the pointer on the wall, or -1
  });

  /* wall order: grouped by session type as recorded, then by delivery number */
  const names = [];
  for (const d of list) if (!names.includes(d.session)) names.push(d.session);
  const groups = names.map((name) => ({ name, items: list.map((d, i) => i).filter((i) => list[i].session === name) }));
  const order = groups.flatMap((g) => g.items);

  const sel = () => list[S.di];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sign = (v, n) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(n);
  /* the sample under a slot: the last one recorded at or before it. missing = that slot itself was lost */
  const nowOf = (d, pos) => { const p = Math.floor(pos), k = N.rowAt(d, p); return { k, missing: d.slot[k] !== p }; };

  function press(key, value) {
    document.querySelectorAll('.seg[data-key="' + key + '"] button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(value))));
  }

  /* ---------------------------------------------------------------- what is on show */
  function frame(name) {
    const d = sel();
    S.span = name;
    if (name === 'second') { S.s0 = d.zero - P.before; S.s1 = d.zero + P.after; }
    else if (name === 'tight') { const c = Math.floor(S.pos); S.s0 = c - 20; S.s1 = c + 20; }
    else { S.s0 = d.slot[0]; S.s1 = d.slot[d.n - 1]; }
    S.pos = S.posF = clamp(Math.floor(S.pos), S.s0, S.s1);
    S.hover = null;
    press('span', name);
  }

  function go(p) {
    const d = sel();
    p = clamp(Math.round(p), d.slot[0], d.slot[d.n - 1]);
    if (S.span === 'tight') { if (p < S.s0 || p > S.s1) { S.s0 = p - 20; S.s1 = p + 20; } }
    else p = clamp(p, S.s0, S.s1);
    S.pos = S.posF = p; S.hold = 0;
    kick();
  }

  function stepRow(dir, far) {
    const d = sel(), now = nowOf(d, S.pos), jump = far ? 10 : 1;
    let k = now.k + dir * jump;
    if (now.missing) k = dir > 0 ? N.rowFrom(d, Math.floor(S.pos)) + jump - 1 : now.k - jump + 1;
    pause();
    go(d.slot[clamp(k, 0, d.n - 1)]);
  }

  function select(di) {
    const rel = Math.floor(S.pos) - sel().zero;      // keep the same distance from the first jump
    S.di = clamp(di, 0, list.length - 1);
    const d = sel();
    S.pos = S.posF = clamp(d.zero + rel, d.slot[0], d.slot[d.n - 1]);
    if (window.LINKS) window.LINKS.show(d.id);        // the address and the links to the other pages follow
    frame(S.span);
    kick();
  }

  function pause() {
    if (!S.playing) return;
    S.playing = false; $('play').setAttribute('aria-pressed', 'false'); $('play').textContent = 'play';
  }
  function play() {
    S.playing = true; S.hold = 0;
    if (S.posF >= S.s1) S.posF = S.s0;
    $('play').setAttribute('aria-pressed', 'true'); $('play').textContent = 'pause';
    kick();
  }

  /* ---------------------------------------------------------------- drawing */
  function fit(canvas) {
    const box = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(box.width)), h = Math.max(1, Math.round(box.height));
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, w, h };
  }

  let tiles = [];
  function drawWall() {
    const c = fit($('wall')), ctx = c.ctx, chosen = sel();
    ctx.fillStyle = '#040a05'; ctx.fillRect(0, 0, c.w, c.h);
    const head = 22, pad = 6;
    let cols = 4, size = 0;
    for (let n = 4; n <= 10; n++) {                 // the column count that gives the biggest boxes
      const rows = groups.reduce((t, g) => t + Math.ceil(g.items.length / n), 0);
      const fits = Math.min((c.w - 2 * pad) / n, (c.h - groups.length * head - pad) / rows);
      if (fits > size) { size = fits; cols = n; }
    }
    size = Math.floor(Math.min(size, 96));
    const x0 = Math.round((c.w - cols * size) / 2);
    const rel = Math.floor(S.pos) - chosen.zero, inSecond = rel >= -P.before && rel <= P.after;
    tiles = [];
    let y = 2;
    for (const g of groups) {
      ctx.font = '11.5px Bahnschrift, "Segoe UI", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#58a86a';
      ctx.fillText(g.name + ' · ' + g.items.length, x0 + 2, y + head / 2 + 1);
      y += head;
      g.items.forEach((di, i) => {
        const d = list[di], tx = x0 + (i % cols) * size, ty = y + Math.floor(i / cols) * size;
        tiles.push({ di, x: tx, y: ty, size });
        let now = null;                             // this box's sample at the shared distance from its own first jump
        if (inSecond) { const p = d.zero + rel, k = N.rowAt(d, p); if (k >= d.k0 && k <= d.k1) now = { k, missing: d.slot[k] !== p }; }
        N.drawBox(ctx, tx + size / 2, ty + size / 2 + 2, size / 2 * 0.9, d, d.k0, d.k1, d.marks, now, false);
        ctx.font = '9px ' + N.FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillStyle = di === S.di ? '#e9f2ea' : di === S.over ? '#a9cdb1' : 'rgba(88,168,106,.9)';
        ctx.fillText(String(d.id), tx + 4, ty + 8);
        if (d.note) { ctx.fillStyle = 'rgba(233,242,234,.9)'; ctx.fillRect(tx + size - 8, ty + 6, 3, 3); }
        if (di === S.di || di === S.over) {
          ctx.strokeStyle = di === S.di ? '#e9f2ea' : 'rgba(88,168,106,.7)'; ctx.lineWidth = 1;
          ctx.strokeRect(tx + 1.5, ty + 1.5, size - 3, size - 3);
        }
      });
      y += Math.ceil(g.items.length / cols) * size + 4;
    }
  }

  let told = '';
  function tell(d, now) {
    const k = now.k, key = S.di + ':' + Math.floor(S.pos);
    if (key === told) return;
    told = key;
    $('who').textContent = 'delivery ' + d.id;
    $('note').textContent = d.session + ' session' + (d.speed ? ' · ' + d.speed.toFixed(1) + ' mph' : '') + (d.note ? ' · coach note: “' + d.note + '”' : '');
    const rel = (Math.floor(S.pos) - d.zero) * 5;
    $('when').textContent = (rel === 0 ? 'at the first jump' : Math.abs(rel) + ' ms ' + (rel < 0 ? 'before' : 'after') + ' the first jump') + (now.missing ? ' · no sample here' : '');
    const axis = (name, v, bit, i) => '<div class="row"><b style="color:' + N.AXIS[i] + '">' + name + '</b><span>' + sign(v, 3) + '</span><span>' +
      (d.wall[k] & bit ? '<i class="stamp">on the wall</i>' : sign(v / N.G, 1) + ' g') + '</span></div>';
    $('felt').innerHTML =
      (now.missing ? '<p class="gone">this slot was lost. the last sample before it:</p>' : '') +
      axis('ax', d.ax[k], 1, 0) + axis('ay', d.ay[k], 2, 1) + axis('az', d.az[k], 4, 2) +
      '<div class="row rule"><b>size</b><span>' + d.size[k].toFixed(3) + '</span><span>' + (d.wall[k] ? 'at least ' : '') + (d.size[k] / N.G).toFixed(1) + ' g</span></div>' +
      '<div class="row"><b>moved</b><span>' + (k ? d.step[k].toFixed(3) : '·') + '</span><span>' + (k && d.lost[k] > 0 ? 'across ' + d.lost[k] + ' lost' : 'since the last sample') + '</span></div>' +
      '<p class="quiet">sample ' + (k + 1) + ' of ' + d.n + '</p>';
  }

  let stage = { key: '', marks: [] };
  function draw() {
    const d = sel(), now = nowOf(d, S.pos);
    let r0 = N.rowFrom(d, S.s0), r1 = N.rowAt(d, S.s1);
    if (!(r1 >= r0 && d.slot[r0] <= S.s1 && d.slot[r1] >= S.s0)) { r0 = 1; r1 = 0; }      // nothing recorded in this stretch
    const key = S.di + ':' + r0 + ':' + r1;
    if (key !== stage.key) stage = { key, marks: r1 >= r0 ? N.marks(d, r0, r1) : [] };
    N.aim();

    let c = fit($('box'));
    c.ctx.fillStyle = '#010402'; c.ctx.fillRect(0, 0, c.w, c.h);
    N.drawBox(c.ctx, c.w / 2, c.h / 2, Math.min(c.w, c.h) / 2, d, r0, r1, stage.marks, now.k >= r0 && now.k <= r1 ? now : null, true);
    c = fit($('strip')); N.drawStrip(c.ctx, c.w, c.h, d, S, now);
    c = fit($('pitch')); N.drawPitch(c.ctx, c.w, c.h, d, S, now, r0, r1);
    drawWall();
    tell(d, now);
  }

  /* ---------------------------------------------------------------- the clock
     play moves `pos` forward one slot per 5 ms of data, slowed by `speed`. the needle is not eased:
     it sits on a sample until the next one is due. turning, coasting and easing only move the eye. */
  let running = false, dirty = false, last = 0, dragging = false;
  let coast = { yaw: 0, tilt: 0 };            // what is left of the last drag, radians a second
  let ease = null;                            // a glide back to the starting view
  function tick(t) {
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000)); last = t;
    let moved = dirty; dirty = false;
    if (S.playing) {
      if (S.hold > 0) { S.hold -= dt; if (S.hold <= 0) S.posF = S.s0; }
      else { S.posF += dt * 200 * S.speed; if (S.posF >= S.s1) { S.posF = S.s1; S.hold = 0.8; } }
      S.pos = Math.floor(S.posF); moved = true;
    }
    const v = N.view;
    if (ease) {
      ease.t = Math.min(1, ease.t + dt / 0.4);
      const u = 1 - Math.pow(1 - ease.t, 3);
      v.yaw = ease.from.yaw + (N.home.yaw - ease.from.yaw) * u;
      v.tilt = ease.from.tilt + (N.home.tilt - ease.from.tilt) * u;
      v.zoom = ease.from.zoom * Math.pow(N.home.zoom / ease.from.zoom, u);
      if (ease.t >= 1) ease = null;
      moved = true;
    } else if (!dragging) {
      if (S.turning) { v.yaw += dt * 0.22; moved = true; }
      if (Math.abs(coast.yaw) + Math.abs(coast.tilt) > 0.02) {
        v.yaw += coast.yaw * dt; v.tilt = clamp(v.tilt + coast.tilt * dt, -1.5, 1.5);
        const keep = Math.exp(-dt * 5); coast.yaw *= keep; coast.tilt *= keep;
        moved = true;
      }
    }
    if (moved) draw();
    const coasting = !dragging && Math.abs(coast.yaw) + Math.abs(coast.tilt) > 0.02;
    if (S.playing || S.turning || dirty || ease || coasting) requestAnimationFrame(tick); else running = false;
  }
  function kick() {
    dirty = true;
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); }
  }
  N.kick = kick;

  /* ---------------------------------------------------------------- hands */
  const box = $('box'), strip = $('strip'), pitch = $('pitch'), wall = $('wall');

  let grab = null;
  box.addEventListener('pointerdown', (e) => {
    grab = { x: e.clientX, y: e.clientY, t: performance.now() };
    dragging = true; ease = null; coast = { yaw: 0, tilt: 0 };
    box.setPointerCapture(e.pointerId); box.style.cursor = 'grabbing';
  });
  box.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const t = performance.now(), dt = Math.max(0.008, (t - grab.t) / 1000);
    const dyaw = (e.clientX - grab.x) * 0.008, dtilt = (e.clientY - grab.y) * 0.008;
    N.view.yaw += dyaw;
    N.view.tilt = clamp(N.view.tilt + dtilt, -1.5, 1.5);
    coast = { yaw: clamp(dyaw / dt, -6, 6), tilt: clamp(dtilt / dt, -6, 6) };
    grab = { x: e.clientX, y: e.clientY, t };
    kick();
  });
  const drop = () => {
    if (grab && performance.now() - grab.t > 90) coast = { yaw: 0, tilt: 0 };      // held still before letting go: no coasting
    grab = null; dragging = false; box.style.cursor = ''; kick();
  };
  box.addEventListener('pointerup', drop);
  box.addEventListener('pointercancel', drop);
  box.addEventListener('wheel', (e) => { e.preventDefault(); ease = null; N.view.zoom = clamp(N.view.zoom * Math.exp(-e.deltaY * 0.0012), 0.6, 16); kick(); }, { passive: false });
  box.addEventListener('dblclick', () => {
    const turns = Math.round((N.view.yaw - N.home.yaw) / (2 * Math.PI));           // glide home the short way round
    coast = { yaw: 0, tilt: 0 };
    ease = { t: 0, from: { yaw: N.view.yaw - turns * 2 * Math.PI, tilt: N.view.tilt, zoom: N.view.zoom } };
    kick();
  });

  let scrub = false;
  const slotUnder = (e) => { const r = strip.getBoundingClientRect(); return N.slotAtX(e.clientX - r.left, r.width, S); };
  strip.addEventListener('pointerdown', (e) => { scrub = true; S.hover = null; strip.setPointerCapture(e.pointerId); pause(); go(slotUnder(e)); });
  strip.addEventListener('pointermove', (e) => { if (scrub) go(slotUnder(e)); else { const s = slotUnder(e); if (s !== S.hover) { S.hover = s; kick(); } } });
  strip.addEventListener('pointerup', () => { scrub = false; });
  strip.addEventListener('pointercancel', () => { scrub = false; });
  strip.addEventListener('pointerleave', () => { if (S.hover !== null) { S.hover = null; kick(); } });

  pitch.addEventListener('click', (e) => {
    const d = sel(), r0 = N.rowFrom(d, S.s0), r1 = N.rowAt(d, S.s1);
    if (r1 < r0) return;
    const r = pitch.getBoundingClientRect();
    pause(); go(d.slot[N.rowAtPitchX(e.clientX - r.left, r.width, d, r0, r1)]);
  });

  const tileAt = (e) => { const r = wall.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return tiles.find((t) => x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size); };
  wall.addEventListener('click', (e) => { const t = tileAt(e); if (t) select(t.di); });
  wall.addEventListener('pointermove', (e) => {
    const t = tileAt(e), di = t ? t.di : -1;
    if (di === S.over) return;
    S.over = di; wall.style.cursor = t ? 'pointer' : 'default';
    wall.title = t ? 'delivery ' + list[di].id + (list[di].note ? ' · coach note: ' + list[di].note : '') : '';
    kick();
  });
  wall.addEventListener('pointerleave', () => { if (S.over !== -1) { S.over = -1; kick(); } });

  $('play').addEventListener('click', () => (S.playing ? pause() : play()));
  $('turn').addEventListener('click', () => { S.turning = !S.turning; $('turn').setAttribute('aria-pressed', String(S.turning)); kick(); });
  document.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (seg.dataset.key === 'speed') { S.speed = +b.dataset.value; press('speed', b.dataset.value); }
    else frame(b.dataset.value);
    kick();
  }));

  window.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') stepRow(-1, e.shiftKey);
    else if (e.key === 'ArrowRight') stepRow(1, e.shiftKey);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') select(order[clamp(order.indexOf(S.di) + (e.key === 'ArrowUp' ? -1 : 1), 0, order.length - 1)]);
    else if (e.key === ' ') { if (S.playing) pause(); else play(); }
    else return;
    e.preventDefault();
  });
  window.addEventListener('resize', kick);

  /* ---------------------------------------------------------------- open */
  $('made').textContent = list.length + ' deliveries · ' + data.rows.toLocaleString('en-GB') + ' samples · data made ' + data.made;
  const asked = window.LINKS ? window.LINKS.asked : null;      // ?d=<number>: the delivery another page was showing
  S.di = list.findIndex((d) => d.id === asked);
  if (S.di < 0) S.di = Math.max(0, list.findIndex((d) => d.id === 38));
  if (window.LINKS) window.LINKS.show(sel().id);
  S.pos = S.posF = sel().zero - P.before;
  frame('second');
  press('speed', S.speed);
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { S.pos = S.posF = sel().zero; kick(); }
  else play();
})();

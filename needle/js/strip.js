/* written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code.

   strip ~ the same samples laid out in time, and where the ball was.
   the strip's top and bottom edges are the box's walls. one column is one 5 ms slot;
   a slot with no sample stays empty. the pitch below is side on and in true proportion. */
(function () {
  const N = window.NEEDLE;
  const GROUND = '#010402', TAU = Math.PI * 2;
  const line = (ctx, x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
  const crisp = (v) => Math.round(v) + 0.5;                 // a 1 px line lands on one row of pixels
  const sign = (v, n) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(n);
  const ms = (slots) => (slots === 0 ? '0 ms' : (slots > 0 ? '+' : '−') + Math.abs(slots * 5) + ' ms');

  /* ---------------------------------------------------------------- time */
  N.STRIP = { L: 80, R: 14, T: 21, B: 24 };

  N.drawStrip = function (ctx, w, h, d, S, now) {
    const { L, R, T, B } = N.STRIP, W = w - L - R, H = h - T - B;
    const s0 = S.s0, s1 = S.s1, span = Math.max(1, s1 - s0);
    const X = (s) => L + (s - s0) / span * W;
    const Y = (v) => T + (N.HI - v) / (N.HI - N.LO) * H;
    ctx.fillStyle = GROUND; ctx.fillRect(0, 0, w, h);
    ctx.font = '10.5px ' + N.FONT; ctx.textBaseline = 'middle'; ctx.lineWidth = 1; ctx.setLineDash([]);

    // the two walls and the zero line
    ctx.strokeStyle = 'rgba(169,205,177,.4)'; line(ctx, L, crisp(Y(N.HI)), L + W, crisp(Y(N.HI))); line(ctx, L, crisp(Y(N.LO)), L + W, crisp(Y(N.LO)));
    ctx.strokeStyle = 'rgba(60,160,85,.2)'; line(ctx, L, crisp(Y(0)), L + W, crisp(Y(0)));
    ctx.fillStyle = 'rgba(169,205,177,.78)'; ctx.textAlign = 'right';
    ctx.fillText('wall +16 g', L - 8, Y(N.HI) + 3); ctx.fillText('0', L - 8, Y(0)); ctx.fillText('wall −16 g', L - 8, Y(N.LO) - 3);

    const r0 = N.rowFrom(d, s0), r1 = N.rowAt(d, s1);
    const has = r1 >= r0 && d.slot[r0] <= s1 && d.slot[r1] >= s0;

    // where nothing was recorded: a faint band, and a mark on the lane under the plot
    const hole = (sa, sb) => {
      const xa = Math.max(L, X(sa)), xb = Math.min(L + W, X(sb));
      if (xb <= xa) return;
      ctx.fillStyle = 'rgba(233,242,234,.045)'; ctx.fillRect(xa, T, xb - xa, H);
      ctx.fillStyle = 'rgba(233,242,234,.3)'; ctx.fillRect(xa, T + H + 3, Math.max(1, xb - xa), 2);
    };
    if (!has) hole(s0, s1);
    else {
      if (d.slot[0] > s0) hole(s0, d.slot[0] - 0.5);
      if (d.slot[d.n - 1] < s1) hole(d.slot[d.n - 1] + 0.5, s1);
      for (let k = Math.max(r0, 1); k <= Math.min(r1 + 1, d.n - 1); k++) if (d.lost[k] > 0) hole(d.slot[k - 1] + 0.5, d.slot[k] - 0.5);
    }

    // time ticks, counted from the first jump
    const total = span * 5, steps = [5, 10, 20, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000];
    const stepMs = steps.find((v) => total / v <= 9) || 100000, stepSlots = stepMs / 5;
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    for (let s = Math.ceil((s0 - d.zero) / stepSlots) * stepSlots + d.zero; s <= s1; s += stepSlots) {
      const x = crisp(X(s)), rel = (s - d.zero) * 5;
      ctx.strokeStyle = rel === 0 ? 'rgba(233,242,234,.34)' : 'rgba(60,160,85,.15)'; line(ctx, x, T, x, T + H);
      ctx.fillStyle = rel === 0 ? 'rgba(233,242,234,.9)' : 'rgba(88,168,106,.95)';
      const label = stepMs >= 1000 ? Math.abs(rel / 1000) + ' s' : String(Math.abs(rel));
      ctx.fillText(rel === 0 ? 'first jump' : (rel > 0 ? '+' : '−') + label, x, h - 7);
    }
    ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(88,168,106,.8)';
    if (stepMs < 1000) ctx.fillText('ms', 8, h - 7);

    // the three axes. a line joins two samples only when no slot was lost between them
    if (has) {
      const dots = W / span >= 3.4, cols = [d.ax, d.ay, d.az];
      for (let a = 0; a < 3; a++) {
        const col = cols[a];
        ctx.strokeStyle = ctx.fillStyle = N.AXIS[a]; ctx.globalAlpha = 0.85; ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = r0; k <= r1; k++) { const x = X(d.slot[k]), y = Y(col[k]); if (k === r0 || d.lost[k] > 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.stroke();
        ctx.globalAlpha = 1;
        const r = dots ? 1.6 : 0.6;
        ctx.beginPath();
        for (let k = r0; k <= r1; k++) { const x = X(d.slot[k]), y = Y(col[k]); if (dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); } else ctx.rect(x - r, y - r, 2 * r, 2 * r); }
        ctx.fill();
        if (dots) {
          ctx.strokeStyle = 'rgba(233,242,234,.82)';
          ctx.beginPath();
          for (let k = r0; k <= r1; k++) if (d.wall[k] & (1 << a)) ctx.rect(Math.round(X(d.slot[k]) - 3) - 0.5, Math.round(Y(col[k]) - 3) - 0.5, 7, 7);
          ctx.stroke();
        }
      }
    }

    // where the pointer is: a faint line and its time
    ctx.font = '10.5px ' + N.FONT; ctx.textBaseline = 'alphabetic';
    const flag = (x, text, ink) => {
      const half = ctx.measureText(text).width / 2;
      ctx.textAlign = 'center'; ctx.fillStyle = ink;
      ctx.fillText(text, Math.min(L + W - half, Math.max(L + half, x)), T - 8);
    };
    const nowSlot = Math.floor(S.pos);
    if (S.hover !== null && S.hover !== nowSlot) {
      const x = crisp(X(S.hover));
      ctx.strokeStyle = 'rgba(169,205,177,.3)'; line(ctx, x, T - 4, x, T + H + 5);
      if (Math.abs(X(S.hover) - X(nowSlot)) > 70) flag(x, ms(S.hover - d.zero), 'rgba(88,168,106,.95)');
    }
    // now: a line through the plot, with its time written above
    const x = crisp(X(nowSlot));
    if (x >= L - 1 && x <= L + W + 1) {
      ctx.strokeStyle = now.missing ? 'rgba(233,242,234,.5)' : 'rgba(255,255,255,.95)';
      ctx.setLineDash(now.missing ? [2, 4] : []);
      line(ctx, x, T - 4, x, T + H + 5); ctx.setLineDash([]);
      flag(x, ms(nowSlot - d.zero) + (now.missing ? ' · lost' : ''), '#e9f2ea');
    }
  };

  /* the slot under a pointer position on the strip */
  N.slotAtX = function (px, w, S) {
    const { L, R } = N.STRIP, W = w - L - R;
    return Math.round(S.s0 + Math.min(1, Math.max(0, (px - L) / W)) * (S.s1 - S.s0));
  };

  /* ---------------------------------------------------------------- place */
  N.PITCH = { L: 80, R: 14, B: 17, far: 21.5, behind: -3.5 };   // metres from the stumps on show: 21.5 out to 3.5 behind

  N.drawPitch = function (ctx, w, h, d, S, now, r0, r1) {
    const { L, R, B, far, behind } = N.PITCH, W = w - L - R;
    const ppm = W / (far - behind);                          // pixels per metre, the same both ways
    const X = (x) => L + (far - x) * ppm, Y = (y) => h - B - y * ppm;
    const top = 5, roof = (h - B - top) / ppm;               // metres of height that fit
    ctx.fillStyle = GROUND; ctx.fillRect(0, 0, w, h);
    ctx.font = '10.5px ' + N.FONT; ctx.lineWidth = 1; ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(88,168,106,.5)'; line(ctx, L, crisp(Y(0)), L + W, crisp(Y(0)));
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(88,168,106,.95)';
    for (const mark of [20, 15, 10, 5]) { line(ctx, crisp(X(mark)), Y(0), crisp(X(mark)), Y(0) + 3); ctx.fillText(mark + ' m', X(mark), h - 3); }
    ctx.fillText('stumps', X(0), h - 3);
    ctx.strokeStyle = 'rgba(233,242,234,.7)'; line(ctx, crisp(X(0)), Y(0), crisp(X(0)), Y(0.71));      // a stump is 0.71 m tall
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(169,205,177,.78)'; ctx.textBaseline = 'middle';
    ctx.fillText('side on', L - 8, top + 8);
    ctx.fillText(roof.toFixed(1) + ' m high', L - 8, top + 22);
    ctx.strokeStyle = 'rgba(60,160,85,.18)'; line(ctx, L, crisp(top), L + W, crisp(top));

    const dot = (k, r) => {
      const x = X(d.x[k]);
      if (x < L - 2 || x > L + W + 2) return;
      if (d.y[k] > roof) { ctx.rect(x - 0.5, top - 3, 1, 3); return; }         // above the strip: a tick on the top line
      const y = Y(d.y[k]);
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
    };
    const dots = (ink, from, to, r, keep) => {
      ctx.fillStyle = ink; ctx.beginPath();
      for (let k = from; k <= to; k++) if (keep(k)) dot(k, r);
      ctx.fill();
    };
    const nowK = now.k;
    dots('rgba(42,154,69,.2)', 0, d.n - 1, 0.9, (k) => k < r0 || k > r1);       // the rest of the recording
    if (r1 >= r0) {
      dots('rgba(52,140,74,.8)', r0, r1, 1.2, (k) => k > nowK);                 // still to come
      dots('rgba(88,206,120,.95)', r0, Math.min(r1, nowK), 1.2, () => true);    // already passed
      dots('rgba(233,242,234,.95)', Math.max(r0, nowK - 24), Math.min(r1, nowK), 1.3, () => true);
    }
    // now, and its place in words
    const x = X(d.x[nowK]), y = Y(Math.min(d.y[nowK], roof));
    if (x >= L - 4 && x <= L + W + 4) {
      ctx.strokeStyle = 'rgba(233,242,234,.28)'; line(ctx, crisp(x), top, crisp(x), Y(0));
      ctx.fillStyle = now.missing ? 'rgba(233,242,234,.5)' : '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(233,242,234,.8)'; ctx.beginPath(); ctx.arc(x, y, 6, 0, TAU); ctx.stroke();
    }
    const where = d.x[nowK].toFixed(2) + ' m from the stumps · ' + d.y[nowK].toFixed(2) + ' m up · ' + sign(d.z[nowK], 2) + ' m across';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillStyle = GROUND; ctx.fillRect(L + W - ctx.measureText(where).width - 8, top + 2, ctx.measureText(where).width + 8, 16);
    ctx.fillStyle = 'rgba(169,205,177,.9)'; ctx.fillText(where, L + W, top + 10);
  };

  /* the row in r0..r1 whose x sits nearest a pointer position on the pitch */
  N.rowAtPitchX = function (px, w, d, r0, r1) {
    const { L, R, far, behind } = N.PITCH, metres = far - (px - L) / ((w - L - R) / (far - behind));
    let best = r0, gap = Infinity;
    for (let k = r0; k <= r1; k++) { const g = Math.abs(d.x[k] - metres); if (g < gap) { gap = g; best = k; } }
    return best;
  };
})();

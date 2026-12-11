/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.

   space ~ one delivery drawn where the tracker says the ball was: the pitch in three dimensions, in metres.
   x runs along the pitch from the stumps (x = 0) toward the bowler, y is height, z is across (data README).
   every dot is one recorded position. nothing is smoothed and no line crosses lost samples.
   the pitch's markings are a frame of reference drawn from the laws' sizes; only 'stumps at x = 0' is the data's.

   the accelerometer rides on the path as a lens, never as a direction: its three axes turn with the ball,
   so they cannot be pointed anywhere on a pitch. what can be placed is how big the reading is (spin) and how
   far it moved since the sample before (shock), as a ring round the position where it was recorded.
   a small square at a ring's centre means an axis sat on the sensor's wall there: the true reading is bigger. */
(function () {
  const P = (window.PITCH = window.PITCH || {});
  const TAU = Math.PI * 2, FOV = 36 * Math.PI / 180, NEAR = 0.15;

  P.INK = {
    page: '#080c0a', surface: '#0b100d', hair: '#1e2a23', hair2: '#2b3a31',
    text: '#e6ece8', text2: '#a3b3a9', faint: '#6f8077',
    reached: '#48cc6c', ahead: '#22703a', now: '#ffffff',
    pad: '#338ced', bat: '#e76624', pitch: '#00a888', other: '#8a968f'
  };
  P.FONT = "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, monospace";
  P.RING_M_PER_G = 0.01;                      // a lens ring's radius: one centimetre of pitch per g
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; };
  P.rgba = rgba;

  /* the camera looks at a point (tx, ty, tz) from `dist` metres away. yaw swings it round that point,
     tilt lifts it above the ground. at yaw 0 it looks across the pitch with the bowler off to the right. */
  P.homes = {
    contact: { yaw: -0.62, tilt: 0.27, dist: 7.6 },
    pitch: { tx: 9.6, ty: 0.7, tz: 0, yaw: -0.24, tilt: 0.34, dist: 27 }
  };
  P.cam = { tx: 1.8, ty: 0.55, tz: 0, yaw: -0.62, tilt: 0.27, dist: 7.6 };
  P.limits = { tilt: [0.02, 1.5], dist: [0.5, 70] };

  let W = 1, H = 1, CX = 0, CY = 0, F = 1, cy = 1, sy = 0, ct = 1, st = 0;
  const o = [0, 0, 0, 0];                     // screen x, screen y, metres in front of the eye, pixels per metre there
  P.aim = function (w, h) {
    const c = P.cam;
    W = w; H = h; CX = w / 2; CY = h * 0.5; F = (h / 2) / Math.tan(FOV / 2);
    cy = Math.cos(c.yaw); sy = Math.sin(c.yaw); ct = Math.cos(c.tilt); st = Math.sin(c.tilt);
  };
  function put(x, y, z) {
    const c = P.cam, dx = x - c.tx, dy = y - c.ty, dz = z - c.tz;
    const xr = dx * cy + dz * sy, zr = dz * cy - dx * sy;
    const depth = c.dist - (dy * st + zr * ct);
    o[2] = depth;
    if (depth < NEAR) return false;
    const f = F / depth;
    o[0] = CX + xr * f; o[1] = CY - (dy * ct - zr * st) * f; o[3] = f;
    return true;
  }
  P.put = function (x, y, z) { return put(x, y, z) ? [o[0], o[1], o[2], o[3]] : null; };
  /* the two ground directions a stick moves the look-at point along: screen-right, and into the picture */
  P.ground = function () { return { rx: Math.cos(P.cam.yaw), rz: Math.sin(P.cam.yaw), fx: Math.sin(P.cam.yaw), fz: -Math.cos(P.cam.yaw) }; };

  /* a straight line between two places, cut where it passes behind the eye */
  const A = [0, 0, 0], Q = [0, 0, 0];
  function eye(x, y, z, out) {
    const c = P.cam, dx = x - c.tx, dy = y - c.ty, dz = z - c.tz;
    const xr = dx * cy + dz * sy, zr = dz * cy - dx * sy;
    out[0] = xr; out[1] = dy * ct - zr * st; out[2] = c.dist - (dy * st + zr * ct);
  }
  function cut(p, q) { const t = (NEAR - p[2]) / (q[2] - p[2]); p[0] += (q[0] - p[0]) * t; p[1] += (q[1] - p[1]) * t; p[2] = NEAR; }
  function seg(ctx, x0, y0, z0, x1, y1, z1) {
    eye(x0, y0, z0, A); eye(x1, y1, z1, Q);
    if (A[2] < NEAR && Q[2] < NEAR) return;
    if (A[2] < NEAR) cut(A, Q); else if (Q[2] < NEAR) cut(Q, A);
    ctx.moveTo(CX + A[0] * F / A[2], CY - A[1] * F / A[2]);
    ctx.lineTo(CX + Q[0] * F / Q[2], CY - Q[1] * F / Q[2]);
  }

  /* ---------------------------------------------------------------- the pitch, from the laws' sizes (metres) */
  const LEN = 20.12, HALF = 1.525, CREASE = 1.22, RET = 1.32, POP = 1.83, STUMP_H = 0.711, STUMP_Z = 0.1143;
  function ground(ctx) {
    const I = P.INK;
    ctx.lineWidth = 1; ctx.setLineDash([]);
    // a one-metre grid on the floor, faint
    ctx.strokeStyle = rgba(I.hair, 0.75); ctx.beginPath();
    for (let x = -3; x <= 21; x++) seg(ctx, x, 0, -3, x, 0, 3);
    for (let z = -3; z <= 3; z++) seg(ctx, -3, 0, z, 21, 0, z);
    ctx.stroke();
    // the strip, and the creases at the batter's end
    ctx.strokeStyle = rgba(I.faint, 0.6); ctx.beginPath();
    seg(ctx, 0, 0, -HALF, LEN, 0, -HALF); seg(ctx, 0, 0, HALF, LEN, 0, HALF); seg(ctx, LEN, 0, -HALF, LEN, 0, HALF);
    seg(ctx, 0, 0, -RET, 0, 0, RET);                       // the bowling crease: the line the stumps stand on
    seg(ctx, CREASE, 0, -POP, CREASE, 0, POP);             // the popping crease, 1.22 m in front
    seg(ctx, -CREASE, 0, -RET, CREASE, 0, -RET); seg(ctx, -CREASE, 0, RET, CREASE, 0, RET);
    ctx.stroke();
    // metres from the stumps, along the near edge
    ctx.font = '10px ' + P.FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const side = P.cam.yaw > Math.PI / 2 || P.cam.yaw < -Math.PI / 2 ? -1 : 1;     // the edge nearer the eye
    ctx.strokeStyle = rgba(I.faint, 0.6); ctx.beginPath();
    for (let x = 1; x <= 20; x++) seg(ctx, x, 0, side * HALF, x, 0, side * (HALF + (x % 5 ? 0.1 : 0.22)));
    ctx.stroke();
    ctx.fillStyle = rgba(I.faint, 0.95);
    for (let x = 5; x <= 20; x += 5) if (put(x, 0, side * (HALF + 0.3)) && o[3] > 9) ctx.fillText(x + ' m', o[0], o[1] + 2);
    if (put(LEN + 0.6, 0, 0) && o[3] > 9) ctx.fillText('bowler', o[0], o[1] + 2);
  }
  function stumps(ctx) {
    ctx.strokeStyle = rgba(P.INK.text2, 0.75); ctx.lineWidth = 1.25; ctx.beginPath();
    for (const z of [-STUMP_Z, 0, STUMP_Z]) seg(ctx, 0, 0, z, 0, STUMP_H, z);
    seg(ctx, 0, STUMP_H, -STUMP_Z, 0, STUMP_H, STUMP_Z);
    ctx.stroke(); ctx.lineWidth = 1;
  }

  /* ---------------------------------------------------------------- one frame
     scene:
       d, q0, q1        the delivery and the rows on show (its flight through to after the contact)
       l0, l1           the rows of the stretch that is looping; rows outside it are drawn faint
       k, missing       the row the clock is on; missing = this slot itself was not recorded
       lens             'path' | 'spin' | 'shock'
       stops            [{ J, tag, on }] the jumps that get a number
       fit              null | { a0, a1, b0, b1 } ends of the fitted 0.1 s of travel before (a) and after (b) a jump
       others           [{ d, k0, k1, off: [x, y, z], ink, from }] other deliveries at the same moment on their own clocks:
                        rows k0..k1 are the last few samples up to that moment; from = where it was at its contact */
  const TAIL = 20;                            // slots: the tenth of a second before now that is drawn brighter
  let buf = new Float32Array(4 * 1024);
  P.hits = [];
  let shown = null;
  P.draw = function (ctx, w, h, scene) {
    const I = P.INK, d = scene.d;
    P.aim(w, h);
    ctx.clearRect(0, 0, w, h);
    ground(ctx);

    const q0 = scene.q0, q1 = scene.q1, count = q1 - q0 + 1;
    if (buf.length < 4 * count) buf = new Float32Array(4 * count);
    for (let k = q0, i = 0; k <= q1; k++, i += 4) {
      const ok = put(d.x[k], d.y[k], d.z[k]);
      buf[i] = o[0]; buf[i + 1] = o[1]; buf[i + 2] = ok ? o[3] : 0; buf[i + 3] = o[2];
    }
    shown = { d, q0, q1 };
    // 0 outside the loop, 1 inside it and not yet reached, 2 reached
    const stateOf = (k) => (k < scene.l0 || k > scene.l1 ? 0 : k <= scene.k ? 2 : 1);

    // where each position falls on the floor: the same samples, height taken away. a depth cue
    ctx.fillStyle = rgba(I.text2, 0.22); ctx.beginPath();
    for (let k = Math.max(q0, scene.l0); k <= Math.min(q1, scene.l1); k++) if (put(d.x[k], 0, d.z[k])) ctx.rect(o[0] - 0.75, o[1] - 0.75, 1.5, 1.5);
    ctx.fill();

    // every other delivery, up to the same moment after its own contact
    if (scene.others) for (const e of scene.others) {
      const ex = e.d.x[e.k1] + e.off[0], ey = e.d.y[e.k1] + e.off[1], ez = e.d.z[e.k1] + e.off[2];
      if (e.from) {
        // a straight line from where this ball was at its contact to where it is now. two recorded places, joined
        ctx.strokeStyle = rgba(e.ink, 0.3); ctx.beginPath();
        seg(ctx, e.from[0], e.from[1], e.from[2], ex, ey, ez);
        ctx.stroke();
      }
      ctx.fillStyle = rgba(e.ink, 0.5); ctx.beginPath();
      for (let k = e.k0; k < e.k1; k++) if (put(e.d.x[k] + e.off[0], e.d.y[k] + e.off[1], e.d.z[k] + e.off[2])) ctx.rect(o[0] - 0.75, o[1] - 0.75, 1.5, 1.5);
      ctx.fill();
      if (put(ex, ey, ez)) { ctx.fillStyle = rgba(e.ink, 0.95); ctx.beginPath(); ctx.arc(o[0], o[1], 2.4, 0, TAU); ctx.fill(); }
    }

    stumps(ctx);

    // which sample came next: a hairline between neighbours, nothing across a hole
    const lineInk = [rgba(I.ahead, 0.3), rgba(I.ahead, 0.6), rgba(I.reached, 0.38)];
    for (let s = 0; s < 3; s++) {
      ctx.strokeStyle = lineInk[s]; ctx.beginPath();
      for (let k = q0 + 1; k <= q1; k++) {
        if (d.lost[k] > 0 || Math.min(stateOf(k - 1), stateOf(k)) !== s) continue;
        const i = 4 * (k - q0);
        if (buf[i + 2] && buf[i - 2]) { ctx.moveTo(buf[i - 4], buf[i - 3]); ctx.lineTo(buf[i], buf[i + 1]); }
      }
      ctx.stroke();
    }

    // the tail: the rows of the last tenth of a second up to now
    let t0 = scene.k;
    while (t0 > q0 && d.slot[t0 - 1] > d.slot[scene.k] - TAIL) t0--;
    const fresh = (k) => 1 - (d.slot[scene.k] - d.slot[k]) / TAIL;

    // the lens. a ring round a position, as big as the reading there (spin) or as its change (shock).
    // spin rides on the tail, so the ball wears its reading and you watch it change. shock stays where it
    // happened: every row of the loop whose reading moved, since those are few
    const perG = P.RING_M_PER_G / 0.125;
    if (scene.lens === 'spin') {
      for (let k = t0; k <= scene.k; k++) {
        const i = 4 * (k - q0), r = d.size[k] * perG * buf[i + 2];
        if (!buf[i + 2] || r < 1.5) continue;
        ctx.strokeStyle = rgba(I.reached, (0.12 + 0.7 * fresh(k) * fresh(k)).toFixed(3));
        ctx.beginPath(); ctx.arc(buf[i], buf[i + 1], r, 0, TAU);
        if (d.wall[k]) ctx.rect(Math.round(buf[i] - 4) + 0.5, Math.round(buf[i + 1] - 4) + 0.5, 8, 8);
        ctx.stroke();
      }
    } else if (scene.lens === 'shock') {
      const ringInk = [rgba(I.ahead, 0.4), rgba(I.ahead, 0.8), rgba(I.reached, 0.75)];
      for (let s = 0; s < 3; s++) {
        ctx.strokeStyle = ringInk[s]; ctx.beginPath();
        for (let k = q0 + 1; k <= q1; k++) {
          if (stateOf(k) !== s || d.step[k] < 0.1) continue;
          const i = 4 * (k - q0), r = d.step[k] * perG * buf[i + 2];
          if (!buf[i + 2] || r < 1.5) continue;
          ctx.moveTo(buf[i] + r, buf[i + 1]); ctx.arc(buf[i], buf[i + 1], r, 0, TAU);
          if (d.wall[k]) ctx.rect(Math.round(buf[i] - 4) + 0.5, Math.round(buf[i + 1] - 4) + 0.5, 8, 8);
        }
        ctx.stroke();
      }
    }

    // the positions themselves
    const dotInk = [rgba(I.ahead, 0.6), rgba(I.ahead, 1), rgba(I.reached, 0.95)], dotR = [1.1, 1.5, 1.8];
    for (let s = 0; s < 3; s++) {
      ctx.fillStyle = dotInk[s]; ctx.beginPath();
      for (let k = q0; k <= q1; k++) {
        if (stateOf(k) !== s) continue;
        const i = 4 * (k - q0);
        if (buf[i + 2]) { ctx.moveTo(buf[i] + dotR[s], buf[i + 1]); ctx.arc(buf[i], buf[i + 1], dotR[s], 0, TAU); }
      }
      ctx.fill();
    }

    // the tail, brighter toward now. it always spans the same tenth of a second, so its length is the ball's speed
    ctx.lineCap = 'round';
    for (let k = Math.max(t0, q0 + 1); k <= scene.k; k++) {
      const i = 4 * (k - q0);
      if (d.lost[k] > 0 || !buf[i + 2] || !buf[i - 2]) continue;      // never across a hole
      const f = fresh(k);
      ctx.strokeStyle = rgba(I.text, (0.1 + 0.8 * f * f).toFixed(3)); ctx.lineWidth = 0.6 + 1.7 * f;
      ctx.beginPath(); ctx.moveTo(buf[i - 4], buf[i - 3]); ctx.lineTo(buf[i], buf[i + 1]); ctx.stroke();
    }
    ctx.lineCap = 'butt'; ctx.lineWidth = 1;

    // fitted, not recorded: a straight line through the positions before a jump and one through those after,
    // each drawn as the tenth of a second of travel nearest the jump
    if (scene.fit) {
      ctx.strokeStyle = rgba(I.text, 0.85); ctx.fillStyle = rgba(I.text, 0.85); ctx.setLineDash([4, 3]); ctx.lineWidth = 1.25;
      for (const [from, to] of [[scene.fit.a0, scene.fit.a1], [scene.fit.b0, scene.fit.b1]]) {
        if (!from || !to) continue;
        const p0 = P.put(from[0], from[1], from[2]), p1 = P.put(to[0], to[1], to[2]);
        if (!p0 || !p1) continue;
        ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
        const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
        ctx.setLineDash([]); ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p1[0] - 8 * Math.cos(ang - 0.4), p1[1] - 8 * Math.sin(ang - 0.4));
        ctx.lineTo(p1[0] - 8 * Math.cos(ang + 0.4), p1[1] - 8 * Math.sin(ang + 0.4));
        ctx.closePath(); ctx.fill(); ctx.setLineDash([4, 3]);
      }
      ctx.setLineDash([]); ctx.lineWidth = 1;
    }

    // the jumps, numbered where the ball was when the reading left its held value
    P.hits = [];
    ctx.font = '11px ' + P.FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let n = 0; n < scene.stops.length; n++) {
      const sp = scene.stops[n], J = sp.J;
      if (!put(J.place.x, J.place.y, J.place.z)) continue;
      const x = o[0], y = o[1] - 22, ink = sp.tag ? I[sp.tag] || I.other : sp.on ? I.now : I.text2;
      ctx.strokeStyle = rgba(ink, sp.on ? 0.9 : 0.45); ctx.beginPath(); ctx.moveTo(o[0], o[1] - 5); ctx.lineTo(x, y + 8); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 8, 0, TAU);
      if (sp.on) { ctx.fillStyle = rgba(ink, 0.16); ctx.fill(); }
      ctx.stroke();
      ctx.fillStyle = rgba(ink, sp.on ? 1 : 0.85); ctx.fillText(String(J.no), x, y + 0.5);
      P.hits.push({ x, y, r: 12, n });
    }

    // now: the ball at the row the clock is on, at its true size once you are close enough, and its drop to the floor
    const i = 4 * (scene.k - q0);
    if (scene.k >= q0 && scene.k <= q1 && buf[i + 2]) {
      const x = buf[i], y = buf[i + 1], r = Math.max(5, 0.036 * buf[i + 2]), a = scene.missing ? 0.45 : 0.97;
      if (put(d.x[scene.k], 0, d.z[scene.k])) {
        ctx.strokeStyle = rgba(I.text2, 0.3); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(o[0], o[1]); ctx.stroke();
        ctx.fillStyle = rgba(I.now, 0.6); ctx.beginPath(); ctx.arc(o[0], o[1], 1.6, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = rgba(I.now, a); ctx.lineWidth = 1.25; ctx.setLineDash(scene.missing ? [2, 3] : []);
      ctx.beginPath();
      if (d.wall[scene.k] && scene.lens !== 'path') ctx.rect(Math.round(x - r) + 0.5, Math.round(y - r) + 0.5, 2 * r, 2 * r); else ctx.arc(x, y, r, 0, TAU);
      ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      ctx.fillStyle = rgba(I.now, a); ctx.beginPath(); ctx.arc(x, y, 2, 0, TAU); ctx.fill();
    }
  };

  /* the jump whose number sits under a point of the picture, or -1 */
  P.hitStop = function (x, y) {
    for (const hit of P.hits) if (Math.hypot(x - hit.x, y - hit.y) <= hit.r) return hit.n;
    return -1;
  };
  /* the row whose drawn position is nearest a point of the picture, within `reach` pixels, or -1 */
  P.rowAtPoint = function (x, y, reach) {
    if (!shown) return -1;
    let best = -1, bestD = reach;
    for (let k = shown.q0; k <= shown.q1; k++) {
      const i = 4 * (k - shown.q0);
      if (!buf[i + 2]) continue;
      const dd = Math.hypot(x - buf[i], y - buf[i + 1]);
      if (dd < bestD) { bestD = dd; best = k; }
    }
    return best;
  };
})();

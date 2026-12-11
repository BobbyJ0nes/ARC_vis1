/* written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code.

   box ~ one delivery drawn inside the sensor's own range.
   a sample is three numbers, so it is a point in a box. the walls are where the sensor stops.
   every mark is a recorded reading at its recorded value. the only thing drawn between samples
   is a hairline saying which came next. it is dotted where samples were lost in between. */
(function () {
  const N = window.NEEDLE;
  const CAM = 16;        // how far the eye stands off, in sensor units. bigger = flatter
  const FIT = 3.3;       // sensor units that must fit between the centre and the edge of the picture
  const TAU = Math.PI * 2;
  N.AXIS = ['#e8776a', '#6cd07f', '#7aa2f7'];     // ax, ay, az. same colours on the strip
  N.FONT = "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, monospace";
  N.home = { yaw: -0.65, tilt: 0.38, zoom: 1 };
  N.view = Object.assign({}, N.home);

  const LO = N.LO, HI = N.HI;
  const CORNERS = [], EDGES = [];
  for (let i = 0; i < 8; i++) CORNERS.push([i & 1 ? HI : LO, i & 2 ? HI : LO, i & 4 ? HI : LO]);
  for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) EDGES.push([i, i | bit]);

  /* turn, then tilt, then a little perspective. `aim` is called once per frame; every box shares it. */
  let m = { cy: 1, sy: 0, ct: 1, st: 0 };
  N.aim = function () {
    const v = N.view;
    m = { cy: Math.cos(v.yaw), sy: Math.sin(v.yaw), ct: Math.cos(v.tilt), st: Math.sin(v.tilt) };
  };
  const o = [0, 0, 0];
  function put(ax, ay, az) {
    const x = ax * m.cy + az * m.sy, z1 = az * m.cy - ax * m.sy;
    const y = ay * m.ct - z1 * m.st, z = ay * m.st + z1 * m.ct;
    const f = CAM / (CAM - z);
    o[0] = x * f; o[1] = y * f; o[2] = z;       // o[2]: -3.5 far .. +3.5 near
  }

  /* marks ~ one per distinct reading in rows k0..k1.
     the sensor counts in whole steps, so many samples land on exactly the same three numbers.
     each distinct reading is drawn once, and its size says how many samples landed on it.
       n      samples with exactly this reading
       first  the earliest of them (a mark lights up once the clock has reached it)
       wall   which axes sit on a wall */
  N.marks = function (d, k0, k1) {
    const seen = new Map(), list = [];
    for (let k = k0; k <= k1; k++) {
      const key = (Math.round(d.ax[k] * 128) + 256) * 262144 + (Math.round(d.ay[k] * 128) + 256) * 512 + Math.round(d.az[k] * 128) + 256;
      let mark = seen.get(key);
      if (!mark) { mark = { x: d.ax[k], y: d.ay[k], z: d.az[k], n: 0, first: k, wall: d.wall[k] }; seen.set(key, mark); list.push(mark); }
      mark.n++;
    }
    return list;
  };

  let buf = new Float32Array(3 * 2048);
  const corner = CORNERS.map(() => [0, 0, 0]);

  /* '#rrggbb' + alpha -> 'rgba(...)'. used only when a caller passes its own inks (opt.ink) */
  const tint = (hex, a) => { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; };
  let focusCache = { key: '', marks: [] };

  /* draw rows k0..k1 of delivery d in a box centred on (cx, cy), `half` pixels from centre to edge.
     marks  N.marks(d, k0, k1), made once by the caller and kept
     now    { k, missing } puts the needle on row k; null draws no needle
     detail true for the big box (axes, ring, labels), false for the small ones on the wall
     opt    optional, added for bench (10.12.26, Claude Opus 5.5 as a worker). leave it out and nothing changes.
            ink   { reached, ahead, tail, needle }: '#rrggbb' colours for discs reached / not yet reached,
                  the tail and trace, and the needle. the usual alphas are applied
            bare  true: skip the walls, axes and 1 g ring (a second delivery drawn over a first, in one box)
            focus [f0, f1]: rows outside this are drawn dim; the rows inside draw as usual
            turn  9-number rotation matrix (row-major) applied to each reading before it is placed */
  N.drawBox = function (ctx, cx, cy, half, d, k0, k1, marks, now, detail, opt) {
    const ink = opt && opt.ink || null, bare = !!(opt && opt.bare), R = opt && opt.turn || null;
    const focus = opt && opt.focus ? [Math.max(k0, opt.focus[0]), Math.min(k1, opt.focus[1])] : null;
    const s = half / FIT * (detail ? N.view.zoom : 1);
    const X = (v) => cx + v * s, Y = (v) => cy - v * s;
    // a reading's place: turned first when the caller asks, then put through the shared camera
    const at = R ? (ax, ay, az) => put(R[0] * ax + R[1] * ay + R[2] * az, R[3] * ax + R[4] * ay + R[5] * az, R[6] * ax + R[7] * ay + R[8] * az) : put;
    ctx.lineWidth = 1; ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; ctx.setLineDash([]);

    // the walls. the three edges at the far corner go in first and faintest, the three at the near
    // corner go in last, over the samples, so the samples read as inside
    let nearest = 0, farthest = 0;
    for (let i = 0; i < 8; i++) {
      put(CORNERS[i][0], CORNERS[i][1], CORNERS[i][2]); corner[i][0] = X(o[0]); corner[i][1] = Y(o[1]); corner[i][2] = o[2];
      if (o[2] > corner[nearest][2]) nearest = i;
      if (o[2] < corner[farthest][2]) farthest = i;
    }
    const edges = (which, alpha) => {
      ctx.strokeStyle = 'rgba(88,168,106,' + alpha + ')';
      ctx.beginPath();
      for (const [a, b] of EDGES) {
        const kind = a === nearest || b === nearest ? 2 : a === farthest || b === farthest ? 0 : 1;
        if (kind === which) { ctx.moveTo(corner[a][0], corner[a][1]); ctx.lineTo(corner[b][0], corner[b][1]); }
      }
      ctx.stroke();
    };
    if (!bare) {
      edges(0, detail ? 0.15 : 0.08);
      edges(1, detail ? 0.32 : 0.17);
    }

    if (detail && !bare) {
      // the three axes, from the centre out to the wall they point at
      const ends = [[HI, 0, 0], [0, HI, 0], [0, 0, HI]], names = ['ax', 'ay', 'az'];
      ctx.font = '11px ' + N.FONT; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      for (let i = 0; i < 3; i++) {
        put(ends[i][0], ends[i][1], ends[i][2]);
        const ex = X(o[0]), ey = Y(o[1]), len = Math.hypot(ex - cx, ey - cy) || 1;
        ctx.globalAlpha = 0.42; ctx.strokeStyle = N.AXIS[i];
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.globalAlpha = 0.9; ctx.fillStyle = N.AXIS[i];
        ctx.fillText(names[i], ex + (ex - cx) / len * 14, ey + (ey - cy) / len * 12);
      }
      ctx.globalAlpha = 1;
      // 1 g: the size of gravity. a ball at rest reads somewhere on this ring's sphere
      ctx.strokeStyle = 'rgba(169,205,177,.5)';
      ctx.beginPath(); ctx.arc(cx, cy, N.G * s, 0, TAU); ctx.stroke();
      ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(169,205,177,.7)';
      ctx.fillText('1 g', cx + N.G * s * 0.75 + 5, cy + N.G * s * 0.75 + 7);
    }

    if (k1 >= k0) {
      const count = k1 - k0 + 1;
      if (buf.length < 3 * count) buf = new Float32Array(3 * count);
      for (let k = k0, i = 0; k <= k1; k++, i += 3) { at(d.ax[k], d.ay[k], d.az[k]); buf[i] = X(o[0]); buf[i + 1] = Y(o[1]); buf[i + 2] = o[2]; }
      const nowK = now ? now.k : k1;             // readings the clock has reached are drawn brighter

      // which sample came next. solid between neighbours, dotted across a hole
      const trace = (from, to, alpha) => {
        ctx.strokeStyle = ink ? tint(ink.reached, (alpha * 0.8).toFixed(3)) : 'rgba(88,168,106,' + alpha + ')';
        for (const holes of [false, true]) {
          ctx.setLineDash(holes ? [1, 3] : []);
          ctx.beginPath();
          let any = false;
          for (let k = Math.max(from, k0 + 1); k <= to; k++) if ((d.lost[k] > 0) === holes) {
            const i = 3 * (k - k0); ctx.moveTo(buf[i - 3], buf[i - 2]); ctx.lineTo(buf[i], buf[i + 1]); any = true;
          }
          if (any) ctx.stroke();
        }
        ctx.setLineDash([]);
      };
      if (focus) {
        // outside the focus: faint. inside: as usual
        trace(k0 + 1, focus[0], detail ? 0.1 : 0.07);
        trace(focus[1] + 1, k1, detail ? 0.1 : 0.07);
        trace(focus[0] + 1, Math.min(nowK, focus[1]), detail ? 0.42 : 0.34);
        trace(Math.max(nowK, focus[0]) + 1, focus[1], detail ? 0.2 : 0.15);
      } else {
        trace(k0 + 1, nowK, detail ? 0.42 : 0.34);
        trace(nowK + 1, k1, detail ? 0.2 : 0.15);
      }

      // the readings. one disc each; a bigger disc means more samples landed exactly there
      const base = detail ? 1.4 : 0.9, power = detail ? 0.42 : 0.36;
      let shown = marks;
      if (focus) {
        // the whole stretch first, faint; then only the focus rows' readings, drawn as usual on top
        ctx.fillStyle = ink ? tint(ink.ahead, 0.3) : 'rgba(34,112,56,.3)';
        ctx.beginPath();
        for (const mark of marks) {
          at(mark.x, mark.y, mark.z);
          const px = X(o[0]), py = Y(o[1]), r = base * Math.pow(mark.n, power) * (0.85 + 0.3 * (o[2] + 3.5) / 7);
          ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, TAU);
        }
        ctx.fill();
        const key = d.id + ':' + d.n + ':' + focus[0] + ':' + focus[1];
        if (focusCache.key !== key) focusCache = { key, marks: N.marks(d, focus[0], focus[1]) };
        shown = focusCache.marks;
      }
      for (let pass = 0; pass < 2; pass++) {       // not yet reached first, so the reached ones sit on top
        ctx.fillStyle = ink ? tint(pass ? ink.reached : ink.ahead, pass ? 0.92 : 0.72) : pass ? 'rgba(72,204,108,.92)' : 'rgba(34,112,56,.72)';
        ctx.beginPath();
        for (const mark of shown) if ((mark.first <= nowK) === !!pass) {
          at(mark.x, mark.y, mark.z);
          const px = X(o[0]), py = Y(o[1]), r = base * Math.pow(mark.n, power) * (0.85 + 0.3 * (o[2] + 3.5) / 7);
          ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, TAU);
        }
        ctx.fill();
      }
      // a square frame round readings on a wall: at least one axis is beyond what the sensor can say.
      // readings that touch on screen share one frame, drawn round the one most samples landed on
      if (detail) {
        const frames = [];
        for (const mark of shown.walls || (shown.walls = shown.filter((v) => v.wall).sort((p, q) => q.n - p.n))) {
          at(mark.x, mark.y, mark.z);
          const px = X(o[0]), py = Y(o[1]), q = base * Math.pow(mark.n, power) + 3;
          const host = frames.find((f) => Math.abs(f.x - px) < f.q + 4 && Math.abs(f.y - py) < f.q + 4);
          if (host) { if (mark.first <= nowK) host.lit = true; continue; }
          frames.push({ x: px, y: py, q, lit: mark.first <= nowK });
        }
        for (const f of frames) {
          ctx.strokeStyle = f.lit ? 'rgba(233,242,234,.85)' : 'rgba(233,242,234,.3)';
          ctx.strokeRect(Math.round(f.x - f.q) + 0.5, Math.round(f.y - f.q) + 0.5, Math.round(2 * f.q), Math.round(2 * f.q));
        }
      }

      if (now) {
        // the last few samples before now: a tail that thins and fades
        const tail = detail ? 30 : 10;
        ctx.lineCap = 'round';
        for (let k = Math.max(k0 + 1, nowK - tail + 1); k <= nowK; k++) {
          const i = 3 * (k - k0), fresh = 1 - (nowK - k) / tail;
          const fade = (0.08 + 0.82 * fresh * fresh).toFixed(3);
          ctx.strokeStyle = ink ? tint(ink.tail, fade) : 'rgba(233,242,234,' + fade + ')';
          ctx.lineWidth = detail ? 0.5 + 1.5 * fresh : 0.5 + 0.6 * fresh;
          ctx.setLineDash(d.lost[k] > 0 ? [1, 3] : []);
          ctx.beginPath(); ctx.moveTo(buf[i - 3], buf[i - 2]); ctx.lineTo(buf[i], buf[i + 1]); ctx.stroke();
        }
        ctx.setLineDash([]); ctx.lineCap = 'butt'; ctx.lineWidth = 1;
        const i = 3 * (nowK - k0), tx = buf[i], ty = buf[i + 1];
        if (detail && !bare) {
          // the needle's shadow on the floor of the box, and a hairline dropping to it. a depth cue, nothing more
          let sx = d.ax[nowK], sz = d.az[nowK];
          if (R) { const ax = d.ax[nowK], ay = d.ay[nowK], az = d.az[nowK]; sx = R[0] * ax + R[1] * ay + R[2] * az; sz = R[6] * ax + R[7] * ay + R[8] * az; }
          put(0, LO, 0); const fx = X(o[0]), fy = Y(o[1]);
          put(sx, LO, sz); const gx = X(o[0]), gy = Y(o[1]);
          ctx.strokeStyle = 'rgba(169,205,177,.3)'; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(gx, gy); ctx.stroke();
          ctx.strokeStyle = 'rgba(169,205,177,.15)'; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(tx, ty); ctx.stroke();
        }
        // the needle: from the centre to the sample. dotted if this slot itself was lost
        const needle = ink ? tint(ink.needle, now.missing ? 0.5 : 0.97) : now.missing ? 'rgba(233,242,234,.5)' : 'rgba(255,255,255,.97)';
        ctx.strokeStyle = needle; ctx.lineWidth = detail ? 1.25 : 1;
        ctx.setLineDash(now.missing ? [2, 4] : []);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tx, ty); ctx.stroke();
        ctx.setLineDash([]); ctx.lineWidth = 1;
        ctx.fillStyle = needle;
        ctx.beginPath(); ctx.arc(tx, ty, detail ? 2.4 : 1.5, 0, TAU); ctx.fill();
        if (detail) {
          // a ring round the tip, or a square when the sample is on a wall
          ctx.strokeStyle = ink ? tint(ink.needle, now.missing ? 0.4 : 0.8) : now.missing ? 'rgba(233,242,234,.4)' : 'rgba(233,242,234,.8)';
          ctx.beginPath();
          if (d.wall[nowK]) ctx.rect(Math.round(tx - 6) + 0.5, Math.round(ty - 6) + 0.5, 12, 12); else ctx.arc(tx, ty, 6, 0, TAU);
          ctx.stroke();
        }
      }
    }
    if (!bare) edges(2, detail ? 0.44 : 0.24);
  };
})();

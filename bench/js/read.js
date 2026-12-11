/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26. not Bobby's code. */
/* read ~ bench's own reading of one delivery's recorded samples: jumps, holds, and their measures.
   a jump is a run of big sample-to-sample steps (weave's findSeams rule, unchanged, so counts agree);
   a hold is a calm stretch between jumps. every number here is rotation-free or a position.
   pure: no DOM, runs in the page and in node. nothing is smoothed, filled or bridged: a measure that
   would need rows that are not there comes back null. */
(function () {
  const B = (window.BENCH = window.BENCH || {});

  /* calm and brk are the user's two sliders. gap and minHold only shape holds. */
  B.rule = { calm: 0.10, brk: 0.30, gap: 10, minHold: 4 };

  const SLOT_MS = 5;            // one slot of the sensor's own clock
  const SLOT_S = 0.005;
  const EDGE = 5;               // rows whose median is "the reading just before / just after" a jump
  const TINY = 0.03;            // a reading shorter than this has no direction worth an angle
  const STILL = 1e-6;           // a fitted speed (m/s) at or under this has no direction either
  const FIT_MAX = 20;           // a speed fit uses at most this many rows of the neighbouring hold
  const FIT_MIN = 6;            // and needs at least this many, else the speed is null
  const DEG = 180 / Math.PI;

  /* ---------------------------------------------------------------- small arithmetic */
  let scratch = new Float64Array(256);
  /* median of col[i0..i1]: sort a copy, take the middle (mean of the two middles when even), as weave does */
  function median(col, i0, i1) {
    const m = i1 - i0 + 1;
    if (scratch.length < m) scratch = new Float64Array(m * 2);
    const s = scratch.subarray(0, m);
    for (let k = 0; k < m; k++) s[k] = col[i0 + k];
    s.sort();
    const h = m >> 1;
    return m % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
  }
  function medianVec(d, i0, i1) { return [median(d.ax, i0, i1), median(d.ay, i0, i1), median(d.az, i0, i1)]; }
  function vlen(v) { return Math.hypot(v[0], v[1], v[2]); }
  /* degrees between two vectors; null when either is too short to point anywhere */
  function degreesBetween(p, q, least) {
    if (!p || !q) return null;
    const pm = vlen(p), qm = vlen(q);
    if (!(pm >= least) || !(qm >= least)) return null;
    const c = (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / (pm * qm);
    return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
  }
  function ratio(top, bottom, least) {
    return top == null || bottom == null || !(bottom >= least) ? null : top / bottom;
  }
  function place(d, k) { return { x: d.x[k], y: d.y[k], z: d.z[k] }; }

  /* velocity (m/s per axis) from a straight-line least-squares fit of x, y, z against time over rows i0..i1.
     time is the slot clock (slot x 0.005 s), so lost slots keep their true spacing. null under FIT_MIN rows. */
  function fitVelocity(d, i0, i1) {
    const m = i1 - i0 + 1;
    if (m < FIT_MIN) return null;
    let st = 0;
    for (let k = i0; k <= i1; k++) st += d.slot[k];
    const tm = st / m;
    let uu = 0, ux = 0, uy = 0, uz = 0;
    for (let k = i0; k <= i1; k++) {
      const u = d.slot[k] - tm;
      uu += u * u; ux += u * d.x[k]; uy += u * d.y[k]; uz += u * d.z[k];
    }
    if (!(uu > 0)) return null;   // every row on one slot: no time to fit against
    return [ux / uu / SLOT_S, uy / uu / SLOT_S, uz / uu / SLOT_S];
  }

  /* ---------------------------------------------------------------- jumps
     a run of consecutive steps all >= calm holding at least one >= brk. this loop is weave's findSeams. */
  function findJumps(d, r) {
    const out = [];
    let k = 1;
    while (k < d.n) {
      if (d.step[k] >= r.calm) {
        let j = k, peak = d.step[k], peakK = k, path = d.step[k];
        while (j + 1 < d.n && d.step[j + 1] >= r.calm) {
          j++; path += d.step[j];
          if (d.step[j] > peak) { peak = d.step[j]; peakK = j; }
        }
        if (peak >= r.brk) out.push(jumpShape(d, k - 1, j, peak, path, peakK));
        k = j + 1;
      } else k++;
    }
    return out;
  }

  /* the measures a jump has on its own; numbering, speeds and gaps come later, once holds are known */
  function jumpShape(d, k0, k1, peak, path, peakK) {
    let wallBits = 0, wallRows = 0, top = 0, torn = false;
    for (let k = k0 + 1; k <= k1; k++) {
      if (d.wall[k]) { wallBits |= d.wall[k]; wallRows++; }
      if (d.size[k] > top) top = d.size[k];
      if (d.lost[k] > 0) torn = true;
    }
    const before = medianVec(d, Math.max(k0 - EDGE + 1, 0), k0);
    const after = medianVec(d, k1, Math.min(k1 + EDGE - 1, d.n - 1));
    const sizeBefore = vlen(before), sizeAfter = vlen(after);
    return {
      i: 0, no: 0, k0, k1,
      inside: k1 - k0 - 1,
      ms: (d.slot[k1] - d.slot[k0]) * SLOT_MS,
      when: null,
      at: d.slot[k0 + 1],            // slot of the first row the run reaches (extra: handy for clips)
      peakSlot: d.slot[peakK],       // slot of the row with the biggest step (extra: the tag key)
      peak, path, torn,
      wallAxes: (wallBits & 1) + ((wallBits >> 1) & 1) + ((wallBits >> 2) & 1),
      wallRows, top,
      before, after, sizeBefore, sizeAfter,
      kept: ratio(sizeAfter, sizeBefore, TINY),
      turn: degreesBetween(before, after, TINY),
      place: place(d, k0),
      speedBefore: null, speedAfter: null, keptSpeed: null, deflect: null,
      holdBefore: -1, holdAfter: -1, // index in holds of the hold each speed was fitted on (extra)
      gapNext: null
    };
  }

  /* ---------------------------------------------------------------- holds
     a run of consecutive steps all < calm, no hole longer than gap slots, at least minHold rows.
     the same loop as needle's flight, so the flight it finds is one of these. */
  function findHolds(d, r) {
    const out = [];
    let k = 1;
    while (k < d.n) {
      if (d.step[k] < r.calm && d.lost[k] <= r.gap) {
        let j = k;
        while (j + 1 < d.n && d.step[j + 1] < r.calm && d.lost[j + 1] <= r.gap) j++;
        if (j - k + 2 >= r.minHold) out.push(holdShape(d, k - 1, j));
        k = j + 1;
      } else k++;
    }
    return out;
  }

  function holdShape(d, k0, k1) {
    const vec = medianVec(d, k0, k1), size = vlen(vec);
    const head = medianVec(d, k0, Math.min(k0 + EDGE - 1, k1));
    const tail = medianVec(d, Math.max(k1 - EDGE + 1, k0), k1);
    return {
      i: 0, k0, k1,
      rows: k1 - k0 + 1,
      ms: (d.slot[k1] - d.slot[k0]) * SLOT_MS,
      vec, size,
      drift: size >= TINY ? degreesBetween(head, tail, TINY) : null,
      isFlight: false,
      name: ''
    };
  }

  /* the hold that shares the most rows with needle's d.flight; -1 when none does */
  function flightHold(d, holds) {
    const f = d.flight;
    if (!f) return -1;
    let best = -1, most = 0;
    for (let i = 0; i < holds.length; i++) {
      const h = holds[i], shared = Math.min(h.k1, f.k1) - Math.max(h.k0, f.k0) + 1;
      if (shared > most) { most = shared; best = i; }
    }
    return best;
  }

  /* ---------------------------------------------------------------- tie jumps to holds
     holds and jumps never share steps, only edge rows, so one pointer walks both in time order.
     a jump's neighbouring hold must lie between it and the next jump on that side, or there is none. */
  function linkJumps(d, jumps, holds, first) {
    const zero = typeof d.zero === 'number' ? d.zero : null;
    let h = 0;
    for (let i = 0; i < jumps.length; i++) {
      const J = jumps[i], prev = jumps[i - 1], next = jumps[i + 1];
      J.i = i;
      J.no = first >= 0 ? i - first + 1 : i + 1;
      J.when = zero === null ? null : (d.slot[J.k0 + 1] - zero) * SLOT_MS;
      while (h < holds.length && holds[h].k1 <= J.k0) h++;
      const hb = holds[h - 1], ha = holds[h];   // ha, if any, starts at or after J.k1
      if (hb && (!prev || hb.k0 >= prev.k1)) J.holdBefore = h - 1;
      if (ha && (!next || ha.k1 <= next.k0)) J.holdAfter = h;
      // speeds from the rows of the neighbouring hold nearest the jump
      const vb = J.holdBefore >= 0 ? fitVelocity(d, Math.max(hb.k0, hb.k1 - FIT_MAX + 1), hb.k1) : null;
      const va = J.holdAfter >= 0 ? fitVelocity(d, ha.k0, Math.min(ha.k1, ha.k0 + FIT_MAX - 1)) : null;
      J.speedBefore = vb ? vlen(vb) : null;
      J.speedAfter = va ? vlen(va) : null;
      J.keptSpeed = ratio(J.speedAfter, J.speedBefore, STILL);
      J.deflect = degreesBetween(vb, va, STILL);
      J.gapNext = next ? (d.slot[next.k0] - d.slot[J.k1]) * SLOT_MS : null;
    }
  }

  /* 'flight'; 'before' ahead of it; 'after n' for a hold that starts at or after jump n's end.
     a hold after the flight with no jump since the flight (rare) is 'after flight'.
     with no flight found, holds are named by the jump before them, or 'before' when there is none. */
  function nameHolds(holds, jumps, flight) {
    const hasFlight = flight >= 0, flightK0 = hasFlight ? holds[flight].k0 : 0;
    let j = 0;
    for (let i = 0; i < holds.length; i++) {
      const h = holds[i];
      h.i = i;
      h.isFlight = i === flight;
      while (j < jumps.length && jumps[j].k1 <= h.k0) j++;
      const J = jumps[j - 1];   // the last jump that ended at or before this hold starts
      if (h.isFlight) h.name = 'flight';
      else if (hasFlight && h.k0 < flightK0) h.name = 'before';
      else if (J && (!hasFlight || J.k0 >= flightK0)) h.name = 'after ' + J.no;
      else h.name = hasFlight ? 'after flight' : 'before';
    }
  }

  /* ---------------------------------------------------------------- the reading */
  B.read = function (d, rule) {
    const r = rule || B.rule;
    const jumps = findJumps(d, r), holds = findHolds(d, r);
    const flight = flightHold(d, holds);
    const first = d.flight ? jumps.findIndex((J) => J.k0 >= d.flight.k1 - 1) : -1;
    linkJumps(d, jumps, holds, first);
    nameHolds(holds, jumps, flight);
    d.read = { jumps, holds, first, flight, rule: { calm: r.calm, brk: r.brk, gap: r.gap, minHold: r.minHold } };
    return d.read;
  };

  B.readAll = function (list) {
    for (const d of list) B.read(d);
    return list;
  };

  /* any brushed stretch of rows, measured the same plain way */
  B.rangeStats = function (d, k0, k1) {
    if (!d || !d.n) return null;
    k0 = Math.max(0, Math.min(d.n - 1, Math.round(k0)));
    k1 = Math.max(0, Math.min(d.n - 1, Math.round(k1)));
    if (k1 < k0) { const t = k0; k0 = k1; k1 = t; }
    let lost = 0, path = 0, wallRows = 0;
    for (let k = k0; k <= k1; k++) {
      if (d.wall[k]) wallRows++;
      if (k > k0) { lost += d.lost[k]; path += d.step[k]; }
    }
    const vec = medianVec(d, k0, k1);
    const a = [d.ax[k0], d.ay[k0], d.az[k0]], b = [d.ax[k1], d.ay[k1], d.az[k1]];
    const from = place(d, k0), to = place(d, k1);
    const v = fitVelocity(d, k0, k1);
    return {
      rows: k1 - k0 + 1,
      ms: (d.slot[k1] - d.slot[k0]) * SLOT_MS,
      lost,                                   // slots unrecorded inside the stretch
      vec, size: vlen(vec), path,
      net: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
      turn: degreesBetween(a, b, TINY),
      wallRows, from, to,
      travel: Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z),
      speed: v ? vlen(v) : null
    };
  };

  /* which part row k falls in. a jump owns rows k0+1 .. k1 (the rows its big steps reach); a hold owns
     k0 .. k1. where they share an edge row, the jump wins. parts never overlap otherwise. */
  B.partAt = function (d, k) {
    const R = d && d.read;
    if (!R) return { kind: 'none', i: -1 };
    const J = R.jumps, H = R.holds;
    let lo = 0, hi = J.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (J[mid].k1 < k) lo = mid + 1; else if (J[mid].k0 >= k) hi = mid - 1; else return { kind: 'jump', i: mid };
    }
    lo = 0; hi = H.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (H[mid].k1 < k) lo = mid + 1; else if (H[mid].k0 > k) hi = mid - 1; else return { kind: 'hold', i: mid };
    }
    return { kind: 'none', i: -1 };
  };
})();

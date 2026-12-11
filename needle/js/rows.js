/* written by Claude (Fable 5.2) in session with Bobby, 10.12.26. not Bobby's code.

   rows ~ the recorded samples, laid out for drawing. nothing is smoothed, filled or thrown away.
   the page makes one choice of its own here: which second of each delivery to open on.
   that choice is `pick`, four numbers, and it reads raw samples only. */
(function () {
  const N = (window.NEEDLE = window.NEEDLE || {});

  /* the sensor counts in steps of 1/128 and stops at -256 and +255: its walls. */
  const WALL_LO = -256, WALL_HI = 255;
  N.LO = -2;
  N.HI = 255 / 128;
  N.G = 0.125;            // one g in the sensor's own units (data README: "about 0.125 per g")

  N.pick = {
    calm: 0.10,           // a sample-to-sample step under this counts as holding still
    gap: 10,              // a hole longer than this many slots (50 ms) ends a still stretch
    before: 50,           // the second shown starts this many slots before the first jump (0.25 s)
    after: 150            // and runs this many slots after it (0.75 s)
  };

  /* ---------------------------------------------------------------- rows in */
  N.prep = function (raw) {
    const n = raw.n;
    const d = {
      id: raw.id, session: raw.session, note: raw.note, speed: raw.speed_mph, n,
      slot: Int32Array.from(raw.slot),
      ax: new Float32Array(n), ay: new Float32Array(n), az: new Float32Array(n),
      size: new Float32Array(n), step: new Float32Array(n),
      lost: new Int32Array(n), wall: new Uint8Array(n),
      x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), v: new Float32Array(n)
    };
    for (let k = 0; k < n; k++) {
      const i = 3 * k, a0 = raw.a[i], a1 = raw.a[i + 1], a2 = raw.a[i + 2];
      d.ax[k] = a0 / 128; d.ay[k] = a1 / 128; d.az[k] = a2 / 128;
      d.size[k] = Math.hypot(d.ax[k], d.ay[k], d.az[k]);
      // which axes sit on a wall: bit 1 = ax, 2 = ay, 4 = az
      d.wall[k] = (a0 <= WALL_LO || a0 >= WALL_HI ? 1 : 0) | (a1 <= WALL_LO || a1 >= WALL_HI ? 2 : 0) | (a2 <= WALL_LO || a2 >= WALL_HI ? 4 : 0);
      d.x[k] = raw.p[i] / 100; d.y[k] = raw.p[i + 1] / 100; d.z[k] = raw.p[i + 2] / 100;
      d.v[k] = raw.v[k] / 100;
      if (k) {
        // step: how far this sample sits from the one before it, across all three axes
        d.step[k] = Math.hypot(d.ax[k] - d.ax[k - 1], d.ay[k] - d.ay[k - 1], d.az[k] - d.az[k - 1]);
        // lost: how many 5 ms slots went unrecorded just before this sample
        d.lost[k] = d.slot[k] - d.slot[k - 1] - 1;
      }
    }
    N.open(d);
    return d;
  };

  /* the last row at or before a slot, and the first row at or after it */
  N.rowAt = function (d, s) {
    let lo = 0, hi = d.n - 1, r = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.slot[mid] <= s) { r = mid; lo = mid + 1; } else hi = mid - 1; }
    return r;
  };
  N.rowFrom = function (d, s) {
    let lo = 0, hi = d.n - 1, r = d.n - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (d.slot[mid] >= s) { r = mid; hi = mid - 1; } else lo = mid + 1; }
    return r;
  };

  /* ---------------------------------------------------------------- the one choice: where to open
     the delivery's flight = the still stretch over which the ball travels furthest toward the stumps.
       still   every step under `calm`, and no hole longer than `gap` slots
       travel  x at the start minus x at the end (x is metres from the stumps)
     'the first jump' is the first sample after that stretch. it is the page's time zero.
     checked against the supplied tracker marks, which this page never loads:
     within 2 samples of the tracker's first event in 63 of 66 deliveries. */
  function flight(d) {
    const p = N.pick;
    let best = null, k = 1;
    while (k < d.n) {
      if (d.step[k] < p.calm && d.lost[k] <= p.gap) {
        let j = k;
        while (j + 1 < d.n && d.step[j + 1] < p.calm && d.lost[j + 1] <= p.gap) j++;
        const a = k - 1, travel = d.x[a] - d.x[j];
        if (!best || travel > best.travel) best = { k0: a, k1: j, travel };
        k = j + 1;
      } else k++;
    }
    return best;
  }

  N.open = function (d) {
    const p = N.pick;
    d.flight = flight(d);
    d.zero = d.slot[d.flight ? Math.min(d.flight.k1 + 1, d.n - 1) : 0];
    d.k0 = N.rowFrom(d, d.zero - p.before);      // first and last rows of this delivery's second
    d.k1 = N.rowAt(d, d.zero + p.after);
  };
})();

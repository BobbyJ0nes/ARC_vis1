/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26. not Bobby's code. */
/* others ~ what other readers said about a delivery: the supplied tracker's event marks and the side-on
   clip's sharp sounds. kept in its own file so the reading of raw samples (read.js) never sees them.
   reads window.ARC_OTHERS (data/others.js) when it is called, so load order does not matter;
   when that file is absent every function returns an empty result. the clip clocks are unverified. */
(function () {
  const B = (window.BENCH = window.BENCH || {});

  const NEAR_ROWS = 2;    // a tracker mark names a jump when its row sits within 2 rows of the jump's rows
  const NEAR_SLOTS = 3;   // a clip onset is heard with a jump when it lies within 15 ms (3 slots) of it

  let source = null, trackerById = new Map(), soundById = new Map();
  /* the loaded data, or null. caches are dropped if the data object is ever replaced. */
  function data() {
    const o = (typeof window !== 'undefined' && window.ARC_OTHERS) || null;
    if (o !== source) { source = o; trackerById = new Map(); soundById = new Map(); }
    return o;
  }

  B.others = {
    loaded() { return !!data(); },
    made() { const o = data(); return o ? o.made : null; },

    /* [{ k, type }]: k is a row of d. [] when absent */
    tracker(d) {
      const o = data();
      if (!o || !o.tracker || !d) return [];
      if (!trackerById.has(d.id)) {
        const marks = (o.tracker[String(d.id)] || [])
          .filter(([k]) => Number.isInteger(k) && k >= 0 && k < d.n)
          .map(([k, type]) => ({ k, type }));
        trackerById.set(d.id, marks);
      }
      return trackerById.get(d.id);
    },

    /* { has_clip, onsets: [{ slot, level, hz, decay }] }: slot is fractional on d's slot clock. null when no clip */
    sound(d) {
      const o = data();
      if (!o || !o.sound || !d) return null;
      if (!soundById.has(d.id)) {
        const s = o.sound[String(d.id)];
        soundById.set(d.id, s ? {
          has_clip: !!s.has_clip,
          onsets: (s.onsets || []).map(([slot, level, hz, decay]) => ({ slot, level, hz, decay }))
        } : null);
      }
      return soundById.get(d.id);
    },

    /* the tracker types marked within k0-2 .. k1+2 of a jump, each once, in time order. e.g. ['contact'] */
    nameFor(d, jump) {
      if (!jump) return [];
      const names = [];
      for (const m of B.others.tracker(d)) {
        if (m.k >= jump.k0 - NEAR_ROWS && m.k <= jump.k1 + NEAR_ROWS && !names.includes(m.type)) names.push(m.type);
      }
      return names;
    },

    /* the loudest clip onset within 15 ms of the jump (slot[k0] .. slot[k1], widened 3 slots each way), or null.
       offset = ms from the jump's first moved row (slot[k0 + 1]) to the onset; negative = earlier. */
    heard(d, jump) {
      const s = B.others.sound(d);
      if (!s || !jump) return null;
      const lo = d.slot[jump.k0] - NEAR_SLOTS, hi = d.slot[jump.k1] + NEAR_SLOTS;
      let best = null;
      for (const o of s.onsets) {
        if (o.slot >= lo && o.slot <= hi && (!best || o.level > best.level)) best = o;
      }
      return best ? { slot: best.slot, level: best.level, hz: best.hz, decay: best.decay, offset: (best.slot - d.slot[jump.k0 + 1]) * 5 } : null;
    }
  };
})();

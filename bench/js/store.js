/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* store ~ bench's shared state and the small helpers every view uses.
   B.list is the 68 prepared deliveries, each read under B.rule (read.js). B.state says what is on show and
   what is isolated; B.set changes it and tells every listener why. tags (yours) live here, in localStorage.
   v2 adds the shared pieces: the loop (one for all views), resizable windows (B.split) and filling (B.fillable).

   API, for whoever adds a view:
     B.list                       deliveries: N.prep rows + d.read (read.js) + d.sum { jumps (in its second), gap12 (ms) }
     B.state                      see section 6 of the brief; also .sort ('number'|'speed'|'gap'|'jumps'),
                                  .playing, .pace (0.25 to 4), .loop { s0, s1 } and .opts { twoAxes, near } (v2 brief)
     B.set(patch, why)            shallow-merge into B.state, then call every listener with (state, why, patch)
     B.on(fn)                     fn(state, why, patch); returns a function that removes it
     B.setLoop(s0, s1, at)        loop slots s0..s1 (on the current view's clock); now moves to s0 (or to `at` when it
                                  lies inside). why = 'loop'
     B.toggle(on)                 play / pause (no argument: flip). why = 'play'.  B.setPace(p): why = 'pace'
     B.passSeconds(loop, pace)    how long one pass over a loop takes, in s (the rest at its end not counted)
     B.split(el, { dir, key, sizes, min, fold }) -> split   el's children become resizable windows (see below)
     B.resetLayout()              every split back to its defaults, folds undone
     B.fillable(panel, title)     double-click the title: the panel fills its view. B.unfill() puts it back (true if it did)
     B.setRule({ calm, brk })     re-read every delivery, keep the isolated part if it still exists, why = 'rule'
     B.choose(di)                 show delivery di: same distance from jump 1, its second on the timeline, nothing isolated
     B.pickOf(di, kind, i)        a pick for jump / hold i;  B.rangePick(di, k0, k1) for a stretch of rows
     B.partOf(pick)               the jump or hold object a pick points at (null for a range)
     B.clipOf(pick)               a clip for state.a / state.b: { di, at, label, kind: 'jump'|'hold'|'range', i }
                                  i indexes d.read.jumps or .holds (null for a range, which carries k0, k1 instead;
                                  null too if a rule change leaves no such part).  B.clipOfJump1(di): a delivery's jump 1
     B.jumpLabel(d, jump)         'delivery 38 · jump 2';  B.partLabel(pick) for any pick
     B.explorerUrl(d)             the project's public explorer, opened on delivery d (it has the clips; needs the network)
     B.tags.get(d, jump) / set(d, jump, { what, sure, note }) / all() / count() / forDelivery(d) / find(rec)
           / export() -> JSON text / download() saves it as a file / import(file or text) -> Promise<number added>
     B.registerView(name, { mount(el), show(), hide(), key(e) -> true if used })
     B.fmt.g / ms / deg / mph / m / pct / signed / num  (number text; a centred dot for null)
     B.fit(canvas) -> { ctx, w, h } sized to device pixels;  B.schedule(key, fn) runs fn once on the next frame
     B.INK colours (section 7);  B.sel() the delivery on show;  B.nowOf(d, slot);  B.second(d) -> { s0, s1 } */
(function () {
  /* the project's own public explorer. it has the side-on clips that bench does not; a delivery is #/lbw/<number> */
  const EXPLORER = 'https://bobbyj0nes.github.io/ARC_vis1/';

  const N = window.NEEDLE;
  const B = (window.BENCH = window.BENCH || {});
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  B.EXPLORER = EXPLORER;
  B.explorerUrl = (d) => EXPLORER + '#/lbw/' + d.id;
  B.EXPLORER_TIP = 'opens the project\'s explorer for this delivery. needs the network. clip clocks are unverified.';

  /* ---------------------------------------------------------------- colours (brief, section 7) */
  B.INK = {
    surface: '#0b100d', page: '#080c0a', panel: '#0e1411', hair: '#1e2a23', hair2: '#2b3a31',
    text: '#e6ece8', text2: '#a3b3a9', faint: '#6f8077', accent: '#3fbf6a',
    reached: '#48cc6c', ahead: '#22703a', now: '#ffffff',
    pad: '#338ced', bat: '#e76624', pitch: '#00a888', other: '#8a968f',
    a: '#e6ece8', b: '#e24d8b'
  };
  B.FONT = "'Cascadia Mono', 'Cascadia Code', Consolas, ui-monospace, monospace";
  B.FONT_D = "Bahnschrift, 'Segoe UI', system-ui, sans-serif";
  /* '#rrggbb' + alpha -> 'rgba(...)' for canvas work */
  B.rgba = function (hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  };

  /* ---------------------------------------------------------------- formatting
     one place for number text. each returns the number alone, or with its unit when `unit` is true,
     and a centred dot when the value is missing (never 0, never NaN). minus signs are true minus signs. */
  const NIL = '·', MPH = 2.2369363;
  const ok = (v) => typeof v === 'number' && Number.isFinite(v);
  function fixed(v, dp, sign) {
    const t = Math.abs(v).toFixed(dp);
    return (+t === 0 ? '' : v < 0 ? '−' : sign ? '+' : '') + t;
  }
  B.fmt = {
    NIL, ok,
    num: (v, dp = 2, sign = false) => (ok(v) ? fixed(v, dp, sign) : NIL),
    signed: (v, dp = 1) => (ok(v) ? fixed(v, dp, true) : NIL),
    g: (v, unit, sign, dp = 1) => (ok(v) ? fixed(v / N.G, dp, sign) + (unit ? ' g' : '') : NIL),        // from sensor units
    ms: (v, unit, sign) => (ok(v) ? fixed(v, 0, sign) + (unit ? ' ms' : '') : NIL),
    deg: (v, unit) => (ok(v) ? fixed(v, Math.abs(v) < 10 ? 1 : 0) + (unit ? '°' : '') : NIL),
    mph: (v, unit) => (ok(v) ? fixed(v * MPH, 1) + (unit ? ' mph' : '') : NIL),                         // from m/s
    m: (v, unit, sign, dp = 2) => (ok(v) ? fixed(v, dp, sign) + (unit ? ' m' : '') : NIL),
    pct: (v, unit) => (ok(v) ? fixed(v * 100, 0) + (unit ? '%' : '') : NIL),                             // from a ratio
    rule: (v) => (+v).toFixed(2)                                                                           // sensor steps
  };
  B.MPH = MPH;

  /* ---------------------------------------------------------------- canvas and frames */
  /* size a canvas to its box in device pixels; draw in css pixels after this */
  B.fit = function (canvas) {
    const box = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(box.width)), h = Math.max(1, Math.round(box.height));
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, w, h };
  };
  /* a component's canvas fills its container, whatever the container's own css says */
  B.fillHost = function (el, canvas) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', display: 'block' });
  };
  /* redraw only when something changed: callers queue a job, it runs once on the next frame */
  const jobs = new Map();
  let queued = false;
  B.schedule = function (key, fn) {
    jobs.set(key, fn);
    if (!queued) { queued = true; requestAnimationFrame(flush); }
  };
  function flush() {
    queued = false;
    const run = [...jobs.values()];
    jobs.clear();
    for (const fn of run) { try { fn(); } catch (e) { console.error(e); } }
  }

  /* ---------------------------------------------------------------- the deliveries */
  const list = (B.list = window.ARC_RAW.deliveries.map(N.prep));
  B.readAll(list);
  list.forEach(summarise);

  /* what the list shows and sorts by: jumps in the delivery's second, and the gap from jump 1 to jump 2 */
  function summarise(d) {
    const R = d.read;
    let inSecond = 0;
    for (const J of R.jumps) if (J.k0 + 1 >= d.k0 && J.k0 + 1 <= d.k1) inSecond++;
    const J1 = R.first >= 0 ? R.jumps[R.first] : null;
    d.sum = { jumps: inSecond, gap12: J1 && R.jumps[R.first + 1] ? J1.gapNext : null };
  }

  B.sel = () => list[B.state.di];
  B.second = (d) => ({ s0: d.zero - N.pick.before, s1: d.zero + N.pick.after });
  /* the sample under a slot: the last one recorded at or before it. missing = that slot itself was lost */
  B.nowOf = function (d, slot) {
    const p = Math.floor(slot), k = N.rowAt(d, p);
    return { k, missing: d.slot[k] !== p };
  };

  /* ---------------------------------------------------------------- labels and picks */
  const noText = (no) => (no < 0 ? '−' + -no : String(no));
  B.jumpLabel = (d, jump) => 'delivery ' + d.id + ' · jump ' + noText(jump.no);
  B.jumpNo = noText;

  B.pickOf = function (di, kind, i) {
    const d = list[di], part = kind === 'jump' ? d.read.jumps[i] : d.read.holds[i];
    return part ? { di, kind, i, k0: part.k0, k1: part.k1 } : null;
  };
  B.rangePick = function (di, k0, k1) {
    const d = list[di];
    k0 = clamp(Math.round(k0), 0, d.n - 1); k1 = clamp(Math.round(k1), 0, d.n - 1);
    return { di, kind: 'range', i: -1, k0: Math.min(k0, k1), k1: Math.max(k0, k1) };
  };
  B.partOf = function (pick) {
    if (!pick || pick.kind === 'range') return null;
    const R = list[pick.di].read;
    return (pick.kind === 'jump' ? R.jumps : R.holds)[pick.i] || null;
  };
  B.partLabel = function (pick) {
    if (!pick) return '';
    const d = list[pick.di], part = B.partOf(pick);
    if (pick.kind === 'jump' && part) return B.jumpLabel(d, part);
    if (pick.kind === 'hold' && part) return 'delivery ' + d.id + ' · ' + part.name;
    const t0 = (d.slot[pick.k0] - d.zero) * 5, t1 = (d.slot[pick.k1] - d.zero) * 5;
    return 'delivery ' + d.id + ' · ' + B.fmt.ms(t0, false, true) + ' to ' + B.fmt.ms(t1, true, true);
  };
  /* a clip for two mode: a delivery and a moment on its clock, saying what it is */
  B.clipOf = function (pick) {
    if (!pick) return null;
    const d = list[pick.di], part = B.partOf(pick);
    const at = pick.kind === 'jump' && part ? part.at : d.slot[pick.k0];
    const clip = { di: pick.di, at, label: B.partLabel(pick), kind: pick.kind, i: pick.kind === 'range' ? null : pick.i };
    if (pick.kind === 'range') { clip.k0 = pick.k0; clip.k1 = pick.k1; }
    return clip;
  };
  /* after a rule change a clip's i may point at a different part: find the part of the same kind that holds
     the clip's moment (a jump's first moved row, a hold's first row); i = null when there is none */
  function reclip(clip) {
    if (!clip || clip.kind === 'range' || !clip.kind) return clip;
    const d = list[clip.di], k = N.rowAt(d, clip.at);
    let at = B.partAt(d, k);
    // a hold's first row can be the last row of the jump before it, and partAt gives that row to the jump
    if (at.kind !== clip.kind && clip.kind === 'hold' && k + 1 < d.n) at = B.partAt(d, k + 1);
    return Object.assign({}, clip, { i: at.kind === clip.kind ? at.i : null });
  }
  B.clipOfJump1 = function (di) {
    const R = list[di].read;
    return R.first >= 0 ? B.clipOf(B.pickOf(di, 'jump', R.first)) : null;
  };

  /* ---------------------------------------------------------------- state */
  const SESSION = 'arc.bench.session.v1';
  function readSession() {
    try { return JSON.parse(sessionStorage.getItem(SESSION) || 'null') || {}; } catch (e) { return {}; }
  }
  const saved = readSession();
  const asked = window.LINKS ? window.LINKS.asked : null;      // ?d=<number> in the address: the delivery another page was showing
  let di0 = list.findIndex((d) => d.id === (asked != null ? asked : saved.id));
  if (di0 < 0) di0 = Math.max(0, list.findIndex((d) => d.id === 38));
  const d0 = list[di0];

  /* the loop plays on open, unless the system asks for less motion */
  let still = false;
  try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* no media queries: play */ }

  B.state = {
    mode: ['one', 'two', 'all'].includes(saved.mode) ? saved.mode : 'one',
    di: di0,
    pos: d0.zero,
    view: B.second(d0),
    pick: null,
    a: null, b: null,
    win: { before: 30, after: 80 },
    layers: { tracker: false, sound: false },
    filter: { session: 'all', noted: false, tagged: 'any', speed: { lo: null, hi: null } },   // speed: mph, null = no limit
    sort: 'number',
    playing: !still,
    pace: 1,
    loop: B.second(d0),
    opts: { twoAxes: false, near: 2.6 }        // view options other views read; set from the settings drawer, why = 'opts'
  };

  const listeners = [];
  B.on = function (fn) {
    listeners.push(fn);
    return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
  };
  function emit(why, patch) {
    for (const fn of listeners.slice()) {
      try { fn(B.state, why, patch); } catch (e) { console.error(e); }
    }
  }
  B.set = function (patch, why) {
    Object.assign(B.state, patch || {});
    emit(why || 'set', patch || {});
    wake();
  };

  /* ---------------------------------------------------------------- the loop
     one loop for every view: state.loop = { s0, s1 }, slots on the clock of the view on show; state.pos is now.
     while playing, now moves through the loop in whole slots (the needle steps, it is never eased). one pass takes
     clamp(2.5 + 3.5 * its length in s, 2.5, 8) / pace seconds, so a 40 ms jump and a whole second are both
     watchable. at the end now rests 0.5 s on the last slot, then starts again. listeners hear 'pos' only when the
     whole slot changes, so nothing redraws on frames where the needle has not moved. */
  const REST = 0.5;
  const run = { raf: 0, posF: 0, rest: 0, last: 0, said: null };
  B.passSeconds = function (loop, pace) {
    loop = loop || B.state.loop; pace = pace || B.state.pace;
    if (!loop) return null;
    return clamp(2.5 + 3.5 * (loop.s1 - loop.s0) * 5 / 1000, 2.5, 8) / pace;
  };
  function frame(t) {
    const s = B.state, L = s.loop;
    if (!s.playing || !L) { run.raf = 0; return; }
    const dt = Math.min(0.1, Math.max(0, (t - run.last) / 1000));
    run.last = t;
    if (s.pos !== run.said) { run.posF = s.pos; run.rest = 0; }      // someone else moved now: carry on from there
    if (run.rest > 0) {
      run.rest -= dt;
      if (run.rest <= 0) run.posF = L.s0;
    } else if (run.posF >= L.s1) run.rest = REST;                     // at (or past) the end: rest there, then start again
    else {
      run.posF = Math.min(L.s1, run.posF + dt * (L.s1 - L.s0) / B.passSeconds());
      if (run.posF >= L.s1) run.rest = REST;
    }
    const p = Math.floor(run.posF);
    if (p !== Math.floor(s.pos)) B.set({ pos: p }, 'pos');
    run.said = B.state.pos;
    run.raf = requestAnimationFrame(frame);
  }
  /* start the clock when something set playing (or gave it a loop) and it is not running yet */
  function wake() {
    if (run.raf || !B.state || !B.state.playing || !B.state.loop) return;
    run.last = performance.now();
    run.raf = requestAnimationFrame(frame);
  }
  B.setLoop = function (s0, s1, at) {
    s0 = Math.floor(s0);
    s1 = Math.max(s0 + 1, Math.ceil(s1));          // a one-row part still loops over a stretch
    const pos = at != null && at >= s0 && at <= s1 ? at : s0;
    run.posF = pos; run.rest = 0; run.said = pos;
    B.set({ loop: { s0, s1 }, pos }, 'loop');
  };
  B.toggle = function (on) {
    const playing = on == null ? !B.state.playing : !!on;
    if (playing !== B.state.playing) B.set({ playing }, 'play');
  };
  B.setPace = function (p) {
    p = clamp(+p || 1, 0.25, 4);
    if (p !== B.state.pace) B.set({ pace: p }, 'pace');
  };

  /* remember the mode and the delivery for this visit only */
  B.on((s, why) => {
    if (why !== 'mode' && why !== 'delivery') return;
    try { sessionStorage.setItem(SESSION, JSON.stringify({ mode: s.mode, id: list[s.di].id })); } catch (e) { /* storage blocked: fine */ }
  });

  /* the address and the links to the other pages follow the delivery (../needle/js/links.js) */
  if (window.LINKS) {
    window.LINKS.show(d0.id);
    B.on((s, why) => { if (why === 'delivery') window.LINKS.show(list[s.di].id); });
  }

  B.choose = function (di) {
    di = clamp(di, 0, list.length - 1);
    const rel = Math.floor(B.state.pos) - B.sel().zero, d = list[di];
    B.set({ di, pos: clamp(d.zero + rel, d.slot[0], d.slot[d.n - 1]), view: B.second(d), pick: null }, 'delivery');
  };

  B.setRule = function (r) {
    if (r && r.calm != null) B.rule.calm = +r.calm;
    if (r && r.brk != null) B.rule.brk = +r.brk;
    B.readAll(list);
    list.forEach(summarise);
    // a picked jump or hold has new indices now: keep it if the same rows still make one, else let it go
    const p = B.state.pick;
    let pick = p;
    if (p && p.kind !== 'range') {
      const at = B.partAt(list[p.di], p.kind === 'jump' ? p.k0 + 1 : p.k0);
      pick = at.kind === p.kind ? B.pickOf(p.di, at.kind, at.i) : null;
    }
    B.set({ pick, a: reclip(B.state.a), b: reclip(B.state.b) }, 'rule');
  };

  /* ---------------------------------------------------------------- tags (yours)
     keyed by delivery id + the slot of the jump's biggest step, so a tag survives small rule changes.
     a tag is { id, slot, what: 'pitch'|'pad'|'bat'|'other', sure, note, at (when it was set) }. */
  const TAG_KEY = 'arc.bench.tags.v1';
  const WHAT = ['pitch', 'pad', 'bat', 'other'];
  let tagStore = {};
  function loadTags() {
    try {
      const o = JSON.parse(localStorage.getItem(TAG_KEY) || 'null');
      tagStore = o && o.tags && typeof o.tags === 'object' ? o.tags : {};
    } catch (e) { tagStore = {}; }
  }
  function saveTags() {
    try { localStorage.setItem(TAG_KEY, JSON.stringify({ version: 1, tags: tagStore })); } catch (e) { /* storage blocked: tags last this visit */ }
  }
  loadTags();
  const keyOf = (d, jump) => d.id + ':' + jump.peakSlot;
  function clean(rec, id, slot) {
    return { id, slot, what: rec.what, sure: !!rec.sure, note: String(rec.note || '').slice(0, 240), at: rec.at || new Date().toISOString() };
  }

  B.tags = {
    WHAT,
    ink: (what) => B.INK[what] || B.INK.other,
    keyOf,
    get: (d, jump) => (d && jump ? tagStore[keyOf(d, jump)] || null : null),
    /* what = null (or no rec) removes the tag */
    set(d, jump, rec) {
      const key = keyOf(d, jump);
      if (!rec || !WHAT.includes(rec.what)) delete tagStore[key];
      else tagStore[key] = clean(Object.assign({}, rec, { at: null }), d.id, jump.peakSlot);
      saveTags();
      emit('tags', {});
    },
    all: () => Object.values(tagStore).sort((p, q) => p.id - q.id || p.slot - q.slot),
    count: () => Object.keys(tagStore).length,
    /* the tagged jumps of one delivery under the current rule, in time order */
    forDelivery(d) {
      const out = [];
      for (const J of d.read.jumps) { const tag = tagStore[keyOf(d, J)]; if (tag) out.push({ jump: J, tag }); }
      return out;
    },
    /* where a stored tag sits under the current rule: { di, jump } or null */
    find(rec) {
      const di = list.findIndex((d) => d.id === rec.id);
      if (di < 0) return null;
      const jump = list[di].read.jumps.find((J) => J.peakSlot === rec.slot);
      return jump ? { di, jump } : null;
    },
    export() {
      const tags = B.tags.all().map((r) => {
        const at = B.tags.find(r), d = at && list[at.di];
        return Object.assign({}, r, { jump: at ? at.jump.no : null, ms_from_jump_1: at ? at.jump.when : null, session: d ? d.session : null });
      });
      return JSON.stringify({
        kind: 'arc.bench.tags', version: 1, made: new Date().toISOString(),
        rule: { calm: B.rule.calm, brk: B.rule.brk },
        about: 'tags a person set by hand in bench. keyed by delivery id and the slot of the jump\'s biggest step.',
        tags
      }, null, 2);
    },
    download() {
      const blob = new Blob([B.tags.export()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'bench_tags_' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    /* reads a File (or JSON text) written by export(). adds or replaces tags; returns how many were taken */
    import(src) {
      const text = typeof src === 'string' ? Promise.resolve(src) : src.text();
      return text.then((t) => {
        const o = JSON.parse(t);
        const recs = Array.isArray(o) ? o : Array.isArray(o.tags) ? o.tags : o.tags && typeof o.tags === 'object' ? Object.values(o.tags) : [];
        let taken = 0;
        for (const r of recs) {
          if (!r || !Number.isInteger(r.id) || !Number.isInteger(r.slot) || !WHAT.includes(r.what)) continue;
          tagStore[r.id + ':' + r.slot] = clean(r, r.id, r.slot);
          taken++;
        }
        saveTags();
        emit('tags', {});
        return taken;
      });
    }
  };

  /* ---------------------------------------------------------------- views */
  B.views = {};
  B.registerView = function (name, view) {
    B.views[name] = view;
    if (B.mountView) B.mountView(name);         // main.js sets this once the page is up
  };

  /* ---------------------------------------------------------------- resizable windows
     B.split(el, { dir, key, sizes, min, fold }) makes el's children resizable, with a gutter between each pair
     (a 1 px line in a 7 px grab area). dir 'row' sets them side by side, 'col' stacks them. sizes are fractions
     (defaults), min is px (one number, or one per child). a drag never takes a window under its min.
     sizes are remembered in localStorage (arc.bench.layout.v1) by key; double-click a gutter: that split's defaults.
     fold { i, px, below }: child i folds to a rail px wide when dragged under `below` px; split.fold(false) opens it.
     returns { key, sizes(), set(sizes), reset(), fold(on), folded() } */
  const LAYOUT = 'arc.bench.layout.v1';
  let layout = {};
  try { layout = JSON.parse(localStorage.getItem(LAYOUT) || '{}') || {}; } catch (e) { layout = {}; }
  const saveLayout = () => { try { localStorage.setItem(LAYOUT, JSON.stringify(layout)); } catch (e) { /* storage blocked: sizes last this visit */ } };
  const splits = new Map();
  const normal = (xs) => { const t = xs.reduce((a, b) => a + b, 0) || 1; return xs.map((v) => v / t); };
  const usable = (xs, n) => Array.isArray(xs) && xs.length === n && xs.every((v) => typeof v === 'number' && v > 0 && Number.isFinite(v)) ? normal(xs) : null;

  B.split = function (el, opt) {
    const across = opt.dir !== 'col', key = opt.key;
    const kids = [...el.children], n = kids.length;
    const defaults = normal(opt.sizes && opt.sizes.length === n ? opt.sizes : kids.map(() => 1));
    const mins = kids.map((k, i) => (Array.isArray(opt.min) ? opt.min[i] : opt.min) || 40);
    const fold = opt.fold || null;
    const AXIS = across ? 'width' : 'height', MIN = across ? 'minWidth' : 'minHeight', AT = across ? 'clientX' : 'clientY';
    let sizes = usable(layout[key], n) || defaults.slice();
    let folded = !!(fold && layout[key + ':fold']);
    el.classList.add('split', across ? 'split-row' : 'split-col');

    const gutters = [];
    for (let i = 1; i < n; i++) {
      const g = document.createElement('div');
      g.className = 'gutter ' + (across ? 'g-row' : 'g-col');
      g.tabIndex = 0;
      g.setAttribute('role', 'separator');
      g.setAttribute('aria-orientation', across ? 'vertical' : 'horizontal');
      g.setAttribute('aria-label', 'drag to resize. double-click: back to the default sizes');
      g.title = 'drag to resize · double-click: back to the default sizes';
      g.dataset.split = key; g.dataset.i = i;
      el.insertBefore(g, kids[i]);
      gutters.push(g);
      hands(g, i);
    }

    function apply() {
      kids.forEach((k, i) => {
        if (folded && i === fold.i) { k.style.flex = '0 0 ' + fold.px + 'px'; k.style[MIN] = '0px'; }
        else { k.style.flex = sizes[i] + ' 1 0px'; k.style[MIN] = mins[i] + 'px'; }
      });
      if (fold) {
        kids[fold.i].classList.toggle('folded', folded);
        gutters[Math.max(0, fold.i - (fold.i === n - 1 ? 1 : 0))].hidden = folded;
      }
    }
    /* move the gutter before child i by delta px, keeping both neighbours at or over their minimum */
    function move(i, delta, from) {
      const px = from.slice(), pair = px[i - 1] + px[i];
      const first = clamp(px[i - 1] + delta, mins[i - 1], Math.max(mins[i - 1], pair - mins[i]));
      px[i - 1] = first; px[i] = pair - first;
      sizes = normal(px);
      apply();
    }
    const measure = () => kids.map((k) => k.getBoundingClientRect()[AXIS]);
    function keep() { layout[key] = sizes.slice(); saveLayout(); B.set({}, 'layout'); }

    function hands(g, i) {
      let press = null;
      g.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        press = { at: e[AT], px: measure() };
        g.setPointerCapture(e.pointerId);
        g.classList.add('dragging');
        document.body.classList.add('resizing', across ? 'resizing-row' : 'resizing-col');
      });
      g.addEventListener('pointermove', (e) => {
        if (!press) return;
        const delta = e[AT] - press.at;
        // a foldable window dragged well under its minimum folds to its rail, keeping the sizes it had before the
        // drag for when it opens again
        if (fold && fold.i === i - 1 && press.px[i - 1] + delta < fold.below) { sizes = normal(press.px); end(e); api.fold(true); return; }
        move(i, delta, press.px);
      });
      const end = (e) => {
        if (!press) return;
        press = null;
        g.classList.remove('dragging');
        document.body.classList.remove('resizing', 'resizing-row', 'resizing-col');
        if (e && g.hasPointerCapture && g.hasPointerCapture(e.pointerId)) g.releasePointerCapture(e.pointerId);
        keep();
      };
      g.addEventListener('pointerup', end);
      g.addEventListener('pointercancel', end);
      g.addEventListener('dblclick', () => api.reset());
      // the keyboard: arrows move the gutter 16 px; they never reach the page's own keys
      g.addEventListener('keydown', (e) => {
        const back = across ? 'ArrowLeft' : 'ArrowUp', fwd = across ? 'ArrowRight' : 'ArrowDown';
        if (e.key !== back && e.key !== fwd) return;
        e.preventDefault(); e.stopPropagation();
        move(i, e.key === fwd ? 16 : -16, measure());
        keep();
      });
    }

    const api = {
      key, el,
      sizes: () => sizes.slice(),
      defaults: () => defaults.slice(),
      set(s) { const u = usable(s, n); if (u) { sizes = u; apply(); keep(); } },
      reset(quiet) {
        sizes = defaults.slice(); folded = false;
        delete layout[key]; delete layout[key + ':fold'];
        apply();
        if (!quiet) { saveLayout(); B.set({}, 'layout'); }
      },
      fold(on) {
        if (!fold) return;
        folded = !!on;
        if (folded) layout[key + ':fold'] = true; else delete layout[key + ':fold'];
        apply(); saveLayout(); B.set({}, 'layout');
      },
      folded: () => folded
    };
    apply();
    splits.set(key, api);
    return api;
  };
  B.splitOf = (key) => splits.get(key) || null;
  B.resetLayout = function () {
    layout = {};
    try { localStorage.removeItem(LAYOUT); } catch (e) { /* nothing stored */ }
    for (const s of splits.values()) s.reset(true);
    B.set({}, 'layout');
  };

  /* ---------------------------------------------------------------- filling
     B.fillable(panel, title): double-click the title and the panel covers its whole view (the .view it sits in);
     Escape (main.js calls B.unfill) or another double-click puts it back. one panel fills at a time.
     the panel keeps its place in the page; only its box moves, so everything inside it keeps working. */
  let filled = null, fillWatch = null;
  B.fillable = function (panel, title) {
    title.classList.add('fillable');
    title.title = (title.title ? title.title + ' · ' : '') + 'double-click: fill the view with this window. Escape puts it back';
    title.addEventListener('dblclick', (e) => {
      e.preventDefault(); e.stopPropagation();
      try { window.getSelection().removeAllRanges(); } catch (err) { /* nothing selected */ }
      if (filled === panel) B.unfill(); else fillWith(panel);
    });
  };
  function fillWith(panel) {
    B.unfill();
    const view = panel.closest('.view') || panel.parentElement;
    const place = () => {
      const r = view.getBoundingClientRect();
      Object.assign(panel.style, { top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px' });
    };
    filled = panel;
    panel.classList.add('filled');
    place();
    if (window.ResizeObserver) { fillWatch = new ResizeObserver(place); fillWatch.observe(view); }
    B.set({}, 'fill');
  }
  B.unfill = function () {
    if (!filled) return false;
    const p = filled;
    filled = null;
    p.classList.remove('filled');
    for (const k of ['top', 'left', 'width', 'height']) p.style[k] = '';
    if (fillWatch) { fillWatch.disconnect(); fillWatch = null; }
    B.set({}, 'fill');
    return true;
  };
  B.filled = () => filled;
})();

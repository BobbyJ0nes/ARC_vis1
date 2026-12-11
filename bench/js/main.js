/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* main ~ the frame: the top bar (tabs, the "?" guide, the settings drawer), the list against the views as one
   resizable split, the "?" help on each panel, the pieces every stage shares (play / pause and pace, the loop's
   progress line, the one-time hint), the keys, and showing one view at a time.
   loads last, so every view has registered by now; views mount from here, after these helpers exist.
   a mode with no registered view shows a quiet "not built yet" line.
   API:  B.helpButton(title, lines) -> a "?" button that opens a short explanation (lines: 4 to 6 strings).
         one help panel is open at a time; Escape or a click elsewhere closes it.
         B.playControl() -> play / pause and the pace slider, for the bottom right of a stage
         B.loopBar(stage) -> the loop's progress line along the stage's bottom edge
         B.stageHint(stage, key, text) -> one quiet line at the stage's bottom centre, shown until the first click,
                                          then never again in this browser (arc.bench.hints.v1, by key) */
(function () {
  const B = window.BENCH;
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sections = {};
  document.querySelectorAll('.view[data-mode]').forEach((el) => { sections[el.dataset.mode] = el; });
  const mounted = {};
  let shown = null;

  /* ---------------------------------------------------------------- help: one floating panel, many "?" buttons */
  const help = document.createElement('div');
  help.className = 'pop help-pop';
  help.setAttribute('role', 'dialog');
  help.hidden = true;
  document.body.append(help);
  let helpFrom = null;                  // the button that opened it
  function closeHelp() {
    if (help.hidden) return false;
    help.hidden = true;
    if (helpFrom) helpFrom.setAttribute('aria-expanded', 'false');
    helpFrom = null;
    return true;
  }
  function openHelp(btn, title, lines) {
    const head = make('div', 'pop-head'), h = make('h2', null, 'how to read ' + title), list = make('ul', 'help-lines');
    head.append(h);
    for (const line of lines) list.append(make('li', null, line));
    help.replaceChildren(head, list);
    help.setAttribute('aria-label', 'how to read ' + title);
    help.hidden = false;
    helpFrom = btn; btn.setAttribute('aria-expanded', 'true');
    // under the button, kept inside the window; above it when there is no room below
    const r = btn.getBoundingClientRect(), w = help.offsetWidth, hgt = help.offsetHeight;
    help.style.left = Math.max(8, Math.min(r.left - 8, innerWidth - w - 8)) + 'px';
    help.style.top = (r.bottom + 6 + hgt > innerHeight - 8 ? Math.max(8, r.top - 6 - hgt) : r.bottom + 6) + 'px';
  }
  B.helpButton = function (title, lines) {
    const b = make('button', 'help', '?');
    b.type = 'button';
    b.title = 'how to read ' + title;
    b.setAttribute('aria-label', 'how to read ' + title);
    b.setAttribute('aria-expanded', 'false');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const again = helpFrom === b;
      closePops();
      if (!again) openHelp(b, title, lines);
    });
    return b;
  };
  $('help-deliveries').append(B.helpButton('deliveries', [
    'one row per delivery: its number, session type, recorded release speed in mph, and how many jumps the rule finds in its second.',
    'a quoted line is the coach\'s note. a coloured square is one of your tags: filled when sure, outline when unsure.',
    'session type is context, not a label. the pad sessions were mostly onto the pads, and were bowled slower (median about 44 mph, against 53).',
    'the speed band keeps like with like: empty boxes mean no limit.',
    'click a row to open it. the up and down arrow keys move through the rows on show.'
  ]));

  /* ---------------------------------------------------------------- what every stage shares */
  const PACES = { '-2': '¼×', '-1': '½×', '0': '1×', '1': '2×', '2': '4×' };
  B.playControl = function () {
    const root = make('div', 'playc');
    const btn = make('button', 'btn play');
    btn.type = 'button';
    btn.title = 'play / pause the loop (space). the needle steps from sample to sample';
    const pace = make('label', 'pace');
    pace.title = 'pace: how fast the loop plays. at 1× one pass takes 2.5 s for a short stretch, up to 8 s for a long one';
    const input = make('input');
    input.type = 'range'; input.min = '-2'; input.max = '2'; input.step = '1';
    input.setAttribute('aria-label', 'pace');
    const out = make('output');
    pace.append(make('span', 'pace-name', 'pace'), input, out);
    root.append(btn, pace);
    const say = () => {
      const s = B.state, v = String(Math.round(Math.log2(s.pace)));
      btn.textContent = s.playing ? 'pause' : 'play';
      btn.setAttribute('aria-pressed', String(s.playing));
      if (document.activeElement !== input) input.value = v;
      out.textContent = PACES[v] || s.pace + '×';
    };
    btn.addEventListener('click', () => B.toggle());
    input.addEventListener('input', () => B.setPace(Math.pow(2, +input.value)));
    B.on((s, why) => { if (why === 'play' || why === 'pace') say(); });
    say();
    return root;
  };
  B.loopBar = function (stage) {
    const bar = make('div', 'loopbar'), fill = make('i');
    bar.setAttribute('aria-hidden', 'true');
    bar.append(fill);
    stage.append(bar);
    const say = () => {
      const L = B.state.loop, p = Math.floor(B.state.pos);
      const inside = !!L && p >= L.s0 && p <= L.s1;
      fill.style.width = inside ? ((p - L.s0) / Math.max(1, L.s1 - L.s0) * 100).toFixed(2) + '%' : '0';
    };
    B.on((s, why) => { if (why === 'pos' || why === 'loop' || why === 'delivery' || why === 'mode') say(); });
    say();
    return bar;
  };
  const HINTS = 'arc.bench.hints.v1';
  let hintsSeen = {};
  try { hintsSeen = JSON.parse(localStorage.getItem(HINTS) || '{}') || {}; } catch (e) { hintsSeen = {}; }
  B.stageHint = function (stage, key, text) {
    if (hintsSeen[key]) return null;
    const p = make('p', 'stage-hint', text);
    stage.append(p);
    const down = () => {
      if (!p.isConnected || p.offsetParent === null) return;      // its view is not on show: wait for a click there
      p.remove();
      hintsSeen[key] = true;
      try { localStorage.setItem(HINTS, JSON.stringify(hintsSeen)); } catch (e) { /* it stays gone for this visit */ }
      document.removeEventListener('pointerdown', down, true);
    };
    document.addEventListener('pointerdown', down, true);
    return p;
  };

  /* ---------------------------------------------------------------- the list against the views */
  /* the list folds to a thin rail when its divider is dragged far left; a click on the rail opens it again */
  const frame = B.split($('body'), { dir: 'row', key: 'frame', sizes: [0.2, 0.8], min: [262, 640], fold: { i: 0, px: 30, below: 160 } });
  $('list-unfold').addEventListener('click', () => frame.fold(false));
  document.querySelector('#body > .gutter').title = 'drag to resize · drag far left to fold the list to a rail · double-click: back to the default sizes';

  /* ---------------------------------------------------------------- views */
  function mount(name) {
    const el = sections[name], view = B.views[name];
    if (!el || mounted[name]) return;
    el.replaceChildren();
    if (view && view.mount) { view.mount(el); mounted[name] = true; }
    else el.append(make('p', 'unbuilt', 'not built yet'));
  }
  B.mountView = (name) => { mount(name); if (B.state.mode === name) { shown = null; showMode(); } };

  function showMode() {
    const mode = B.state.mode;
    document.querySelectorAll('.modes button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    if (shown === mode) return;
    B.unfill();
    const was = shown && B.views[shown];
    if (was && was.hide && mounted[shown]) was.hide();
    for (const [name, el] of Object.entries(sections)) el.hidden = name !== mode;
    shown = mode;
    const view = B.views[mode];
    if (view && view.show && mounted[mode]) view.show();
  }

  document.querySelectorAll('.modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  function setMode(mode) { if (mode !== B.state.mode) B.set({ mode }, 'mode'); }

  /* ---------------------------------------------------------------- small panels: the guide, the list's filter */
  const pops = [...document.querySelectorAll('[data-pop]')];
  function openPop(btn, open) {
    $('pop-' + btn.dataset.pop).hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  }
  function closePops() {
    let any = closeHelp();
    for (const b of pops) if (b.getAttribute('aria-expanded') === 'true') { openPop(b, false); any = true; }
    if (drawerOpen()) { openDrawer(false); any = true; }
    return any;
  }
  pops.forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = b.getAttribute('aria-expanded') !== 'true';
    closePops();
    openPop(b, open);
  }));
  // a press anywhere else closes them. a "?" button toggles its own panel on click
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.popper, .help-pop, button.help, .drawer, #settings-open')) closePops(); });

  /* ---------------------------------------------------------------- the settings drawer */
  const drawer = $('drawer'), opener = $('settings-open');
  const drawerOpen = () => !drawer.hidden;
  function openDrawer(open) {
    drawer.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
  }
  opener.addEventListener('click', () => { const open = !drawerOpen(); closePops(); openDrawer(open); });
  $('drawer-close').addEventListener('click', () => openDrawer(false));

  /* how it reads: the two numbers of the rule, and what they give */
  const calm = $('calm'), brk = $('brk');
  function sayRule() {
    const r = B.rule;
    calm.value = r.calm; brk.value = r.brk;
    $('calm-out').textContent = B.fmt.rule(r.calm) + '  (' + B.fmt.g(r.calm, true) + ')';
    $('brk-out').textContent = B.fmt.rule(r.brk) + '  (' + B.fmt.g(r.brk, true) + ')';
    $('rule-warn').hidden = !(r.brk < r.calm);
    let jumps = 0, firsts = 0;
    for (const d of B.list) { jumps += d.read.jumps.length; if (d.read.first >= 0) firsts++; }
    $('count-jumps').textContent = jumps.toLocaleString('en-GB');
    $('count-first').textContent = firsts + ' of ' + B.list.length;
  }
  calm.addEventListener('input', () => B.setRule({ calm: +calm.value }));
  brk.addEventListener('input', () => B.setRule({ brk: +brk.value }));
  $('rule-reset').addEventListener('click', () => B.setRule({ calm: 0.10, brk: 0.30 }));

  /* other readers: two layers, off until asked for */
  const tracker = $('layer-tracker'), sound = $('layer-sound');
  function sayLayers() { tracker.checked = B.state.layers.tracker; sound.checked = B.state.layers.sound; }
  tracker.addEventListener('change', () => B.set({ layers: Object.assign({}, B.state.layers, { tracker: tracker.checked }) }, 'layers'));
  sound.addEventListener('change', () => B.set({ layers: Object.assign({}, B.state.layers, { sound: sound.checked }) }, 'layers'));
  if (!B.others || !B.others.loaded()) {
    for (const box of [tracker, sound]) { box.disabled = true; box.closest('.layer').title = 'data/others.js is missing, so there is nothing to show'; }
  }

  /* your tags: how many, export, import */
  function sayTags() {
    const all = B.tags.all(), found = all.filter((r) => B.tags.find(r)).length;
    $('tag-count').textContent = all.length
      ? all.length + (all.length === 1 ? ' jump tagged' : ' jumps tagged') + (found < all.length ? ' · ' + (all.length - found) + ' not found under the current rule' : '')
      : 'no jumps tagged yet. tag one from the card in view one.';
    $('tags-export').disabled = !all.length;
  }
  $('tags-export').addEventListener('click', () => { B.tags.download(); $('tags-said').textContent = 'saved as a .json file.'; });
  $('tags-import').addEventListener('click', () => $('tags-file').click());
  $('tags-file').addEventListener('change', () => {
    const file = $('tags-file').files[0];
    if (!file) return;
    B.tags.import(file)
      .then((n) => { $('tags-said').textContent = n + (n === 1 ? ' tag' : ' tags') + ' read from ' + file.name + '.'; })
      .catch(() => { $('tags-said').textContent = file.name + ' is not a bench tags file.'; })
      .finally(() => { $('tags-file').value = ''; });
  });

  /* view options: kept in B.state.opts for the views that read them */
  const twoAxes = $('opt-two-axes'), near = $('opt-near');
  function sayOpts() {
    twoAxes.checked = !!B.state.opts.twoAxes;
    if (document.activeElement !== near) near.value = B.state.opts.near.toFixed(1);
  }
  const setOpt = (patch) => B.set({ opts: Object.assign({}, B.state.opts, patch) }, 'opts');
  twoAxes.addEventListener('change', () => setOpt({ twoAxes: twoAxes.checked }));
  function takeNear(final) {
    const v = parseFloat(near.value);
    if (!Number.isFinite(v)) { if (final) sayOpts(); return; }
    const n = Math.round(Math.min(4, Math.max(1.5, v)) * 10) / 10;
    if (final) near.value = n.toFixed(1);
    if (n !== B.state.opts.near && (final || (v >= 1.5 && v <= 4))) setOpt({ near: n });
  }
  near.addEventListener('input', () => takeNear(false));
  near.addEventListener('change', () => takeNear(true));

  $('layout-reset').addEventListener('click', () => B.resetLayout());

  /* ---------------------------------------------------------------- keys
     1 2 3 modes; up / down delivery; space play / pause; Escape closes a panel, else puts a filled window back,
     else clears the isolated part. everything else goes to the view on show (left / right, j / k, t in view one). */
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    // a slider (pace, the rule) keeps its arrows, but space still plays and pauses
    if (t && t.type === 'range' && e.key === ' ') { B.toggle(); e.preventDefault(); return; }
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) {
      // typing stays in the field; Escape leaves it, and closes the panel it sits in
      if (e.key === 'Escape') { if (t.blur) t.blur(); if (t.closest('.pop, .drawer')) closePops(); }
      return;
    }
    const view = B.views[B.state.mode];
    const used = () => !!(view && view.key && view.key(e));
    if (e.key === '1' || e.key === '2' || e.key === '3') setMode(['one', 'two', 'all'][+e.key - 1]);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') B.listStep(e.key === 'ArrowUp' ? -1 : 1);
    else if (e.key === 'Escape') {
      if (closePops()) { /* closing the panel is enough */ }
      else if (B.unfill()) { /* the window goes back */ }
      else if (used()) { /* the view used it */ }
      else if (B.state.pick) B.set({ pick: null }, 'pick');
    } else if (e.key === ' ') { if (!used()) B.toggle(); }
    else if (!used()) return;
    e.preventDefault();
  });

  /* ---------------------------------------------------------------- open */
  B.on((s, why) => {
    if (why === 'mode') showMode();
    if (why === 'rule') sayRule();
    if (why === 'layers') sayLayers();
    if (why === 'opts') sayOpts();
    if (why === 'tags' || why === 'rule') sayTags();
  });
  for (const name of Object.keys(sections)) mount(name);
  sayRule(); sayLayers(); sayTags(); sayOpts();
  showMode();
  document.title = 'bench ~ what touched the ball';
  B.ready = true;
  B.set({}, 'ready');           // tells the views the page is up, and starts the loop's clock when it plays
})();

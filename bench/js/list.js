/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* list ~ the deliveries down the left (filter, sort, choose one; in two mode, send a delivery's jump 1 to A or B),
   and the two small tag parts every view shares: a colour swatch and the tag control.
   v2: the header is one line (the count, "filter", the sort menu). the filters open from "filter"; those in force
   show as small chips under the header, each removed with a click. A / B show on a row under the pointer, in two mode.
   the list redraws itself from B.on when the filter, sort, rule, tags, mode or delivery change.

   API:
     B.swatch(tag) -> <span>       a tag's colour: filled when sure, outline when unsure. text stays neutral
     B.tagControl(d, jump, { compact }) -> element
                                   compact: one <select> (for table rows). full: what / sure or unsure / note.
                                   keeps itself in step with B.tags; stops listening once it leaves the page
     B.listVisible() -> [di]       deliveries on show, in list order
     B.listPasses(d) -> bool       the one filter test the list uses (session, coach note, tagged, speed band).
                                   call it to follow the list's filter without depending on listener order
     B.listStep(dir)               move the delivery on show to the next (+1) or previous (-1) visible row */
(function () {
  const B = window.BENCH;
  const $ = (id) => document.getElementById(id);
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  /* ---------------------------------------------------------------- swatch */
  B.swatch = function (tag) {
    const s = make('span', 'swatch' + (tag.sure ? '' : ' unsure'));
    const ink = B.tags.ink(tag.what);
    s.style.background = ink; s.style.color = ink;
    s.title = tag.what + (tag.sure ? ', sure' : ', unsure') + (tag.note ? ': ' + tag.note : '') + ' (yours)';
    return s;
  };

  /* ---------------------------------------------------------------- the tag control */
  B.tagControl = function (d, jump, opt) {
    const compact = !!(opt && opt.compact);
    const root = make('span', 'tagc' + (compact ? ' compact' : ''));
    root.addEventListener('click', (e) => e.stopPropagation());       // a click here never isolates the row under it
    root.addEventListener('keydown', (e) => e.stopPropagation());     // typing a note never drives the page
    const now = () => B.tags.get(d, jump);
    const put = (rec) => B.tags.set(d, jump, rec);
    let refresh;

    if (compact) {
      const sw = make('span', 'swatch');
      const sel = make('select');
      sel.title = 'your tag for ' + B.jumpLabel(d, jump);
      sel.setAttribute('aria-label', sel.title);
      sel.append(new Option('untagged', ''));
      for (const w of B.tags.WHAT) { sel.append(new Option(w + ', sure', w + ':1')); sel.append(new Option(w + ', unsure', w + ':0')); }
      sel.addEventListener('change', () => {
        if (!sel.value) return put(null);
        const [what, sure] = sel.value.split(':'), old = now();
        put({ what, sure: sure === '1', note: old ? old.note : '' });
      });
      refresh = () => {
        const t = now();
        sel.value = t ? t.what + ':' + (t.sure ? 1 : 0) : '';
        sw.style.visibility = t ? 'visible' : 'hidden';
        if (t) { sw.className = 'swatch' + (t.sure ? '' : ' unsure'); sw.style.background = sw.style.color = B.tags.ink(t.what); }
      };
      root.append(sw, sel);
    } else {
      const whatSeg = make('span', 'seg'), sureSeg = make('span', 'seg');
      for (const w of B.tags.WHAT) {
        const b = make('button');
        b.type = 'button'; b.dataset.what = w; b.title = 'tag this jump: ' + w;
        const sw = make('span', 'swatch'); sw.style.background = B.tags.ink(w);
        b.append(sw, document.createTextNode(w));
        b.addEventListener('click', () => { const t = now(); put({ what: w, sure: t ? t.sure : false, note: t ? t.note : note.value }); });
        whatSeg.append(b);
      }
      for (const [label, val] of [['sure', true], ['unsure', false]]) {
        const b = make('button', null, label);
        b.type = 'button'; b.dataset.sure = String(val);
        b.addEventListener('click', () => { const t = now(); if (t) put({ what: t.what, sure: val, note: t.note }); });
        sureSeg.append(b);
      }
      const note = make('input');
      note.type = 'text'; note.placeholder = 'a short note'; note.maxLength = 240;
      note.setAttribute('aria-label', 'note for ' + B.jumpLabel(d, jump));
      const saveNote = () => { const t = now(); if (t && t.note !== note.value) put({ what: t.what, sure: t.sure, note: note.value }); };
      note.addEventListener('change', saveNote);
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter') { saveNote(); note.blur(); } if (e.key === 'Escape') note.blur(); });
      const clear = make('button', 'btn', 'clear');
      clear.type = 'button'; clear.title = 'remove your tag from this jump';
      clear.addEventListener('click', () => put(null));
      const stamp = make('i', 'stamp', 'yours');
      refresh = () => {
        const t = now();
        whatSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(!!t && t.what === b.dataset.what)));
        sureSeg.querySelectorAll('button').forEach((b) => { b.disabled = !t; b.setAttribute('aria-pressed', String(!!t && String(t.sure) === b.dataset.sure)); });
        clear.disabled = !t;
        note.disabled = !t;
        if (document.activeElement !== note) note.value = t ? t.note : '';
      };
      root.append(whatSeg, sureSeg, note, clear, stamp);
    }
    refresh();
    const off = B.on((s, why) => {
      if (!root.isConnected && root.dataset.placed) { off(); return; }
      if (why === 'tags') refresh();
    });
    requestAnimationFrame(() => { root.dataset.placed = '1'; });
    root.refresh = refresh;
    return root;
  };

  /* ---------------------------------------------------------------- the list */
  const el = $('list');
  let visible = [];

  /* the one test the list uses. views that follow the list's filter call it too (B.listPasses) */
  function passes(d) {
    const f = B.state.filter, band = f.speed || {};
    if (f.session !== 'all' && d.session !== f.session) return false;
    if (f.noted && !d.note) return false;
    if (f.tagged !== 'any' && (f.tagged === 'yes') !== B.tags.forDelivery(d).length > 0) return false;
    // a speed band: a delivery with no recorded speed cannot be said to fall inside one
    if (band.lo != null || band.hi != null) {
      if (d.speed == null) return false;
      if (band.lo != null && d.speed < band.lo) return false;
      if (band.hi != null && d.speed > band.hi) return false;
    }
    return true;
  }
  B.listPasses = passes;
  /* missing values sort last, whichever way */
  const SORTS = {
    number: (d) => d.id,
    speed: (d) => (d.speed == null ? null : -d.speed),
    gap: (d) => d.sum.gap12,
    jumps: (d) => -d.sum.jumps
  };
  function order() {
    const key = SORTS[B.state.sort] || SORTS.number;
    visible = B.list.map((d, i) => i).filter((i) => passes(B.list[i]));
    visible.sort((p, q) => {
      const a = key(B.list[p]), b = key(B.list[q]);
      if (a == null || b == null) return a == null && b == null ? B.list[p].id - B.list[q].id : a == null ? 1 : -1;
      return a - b || B.list[p].id - B.list[q].id;
    });
  }

  function row(di) {
    const d = B.list[di], s = B.state;
    const li = make('li');
    li.dataset.di = di;
    li.setAttribute('aria-current', String(di === s.di));
    li.title = 'delivery ' + d.id + ' · ' + d.session + ' session';
    const no = make('span', 'no', String(d.id));
    const chip = make('span', 'chip', d.session);
    chip.title = 'session type: context, not a label of what touched the ball';
    const facts = make('span', 'facts');
    const sp = make('b', null, B.fmt.num(d.speed, 1));
    const jn = make('b', null, String(d.sum.jumps));
    facts.append(sp, ' mph · ', jn, d.sum.jumps === 1 ? ' jump' : ' jumps');
    facts.title = 'release speed (mph) · jumps in the delivery\'s second (0.25 s before jump 1 to 0.75 s after), under the current rule';
    const end = make('span', 'end');
    for (const { tag } of B.tags.forDelivery(d)) end.append(B.swatch(tag));
    if (s.mode === 'two') {
      for (const ab of ['a', 'b']) {
        const b = make('button', 'btn ab', ab.toUpperCase());
        b.type = 'button';
        b.dataset.ab = ab;
        const clip = B.clipOfJump1(di);
        b.disabled = !clip;
        b.title = clip ? 'load ' + clip.label + ' into ' + ab.toUpperCase() : 'no jump 1 found in this delivery';
        b.setAttribute('aria-pressed', String(!!s[ab] && s[ab].di === di));
        end.append(b);
      }
    }
    li.append(no, chip, facts, end);
    const bits = [];
    if (d.note) { const n = make('span', 'note', '“' + d.note + '”'); n.title = 'coach note'; bits.push(n); }
    if (s.sort === 'gap') bits.push(make('span', null, (bits.length ? ' · ' : '') + 'jump 1 to 2: ' + B.fmt.ms(d.sum.gap12, true)));
    if (bits.length) { const sub = make('span', 'sub'); sub.append(...bits); li.append(sub); }
    return li;
  }

  function render() {
    order();
    el.replaceChildren(...visible.map(row));
    if (!visible.length) el.append(make('li', 'empty', 'no delivery passes these filters.'));
    $('list-count').textContent = '· ' + (visible.length === B.list.length ? String(visible.length) : visible.length + ' of ' + B.list.length);
    press();
    chips();
  }

  /* the filters in force, one small chip each; a click on a chip removes that filter */
  function chips() {
    const f = B.state.filter, band = f.speed || {}, out = [];
    const chip = (text, patch) => {
      const b = make('button', 'fchip');
      b.type = 'button';
      b.append(make('span', null, text), make('span', 'x', '×'));
      b.title = 'remove this filter';
      b.setAttribute('aria-label', 'remove the filter: ' + text);
      b.addEventListener('click', () => B.set({ filter: Object.assign({}, B.state.filter, patch) }, 'filter'));
      out.push(b);
    };
    if (f.session !== 'all') chip(f.session + ' sessions', { session: 'all' });
    if (f.noted) chip('with a coach note', { noted: false });
    if (f.tagged !== 'any') chip(f.tagged === 'yes' ? 'tagged' : 'not tagged', { tagged: 'any' });
    if (band.lo != null || band.hi != null) {
      const text = band.lo != null && band.hi != null ? band.lo + ' to ' + band.hi + ' mph' : band.lo != null ? 'from ' + band.lo + ' mph' : 'up to ' + band.hi + ' mph';
      chip(text, { speed: { lo: null, hi: null } });
    }
    const host = $('filter-chips');
    host.replaceChildren(...out);
    host.hidden = !out.length;
    $('filter-open').classList.toggle('on', out.length > 0);
    $('filter-open').textContent = out.length ? 'filter · ' + out.length : 'filter';
  }
  function mark(block) {
    el.querySelectorAll('li[data-di]').forEach((li) => li.setAttribute('aria-current', String(+li.dataset.di === B.state.di)));
    const cur = el.querySelector('li[aria-current="true"]');
    if (!cur) return;
    if (window.top === window) { cur.scrollIntoView({ block: block || 'nearest' }); return; }
    // rendered inside another page (the overview's hover window): move this list only, never the page around it
    const box = cur.closest('.rows');
    if (box) box.scrollTop += cur.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - cur.offsetHeight) / 2;
  }
  /* show the filter buttons as pressed, and the sort menu, to match the state */
  function press() {
    const s = B.state;
    const want = { session: s.filter.session, tagged: s.filter.tagged };
    $('list-sort').value = s.sort;
    document.querySelectorAll('.filters .seg').forEach((seg) => seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === want[seg.dataset.key]))));
    $('filter-noted').setAttribute('aria-pressed', String(s.filter.noted));
    const band = s.filter.speed || {};
    for (const [id, v] of [['speed-lo', band.lo], ['speed-hi', band.hi]]) {
      const box = $(id);
      if (document.activeElement !== box) box.value = v == null ? '' : String(v);
    }
  }

  B.listVisible = () => visible.slice();
  B.listStep = function (dir) {
    if (!visible.length) return;
    const i = visible.indexOf(B.state.di);
    const next = i < 0 ? visible[0] : visible[Math.max(0, Math.min(visible.length - 1, i + dir))];
    if (next !== B.state.di) B.choose(next);
  };

  /* ---------------------------------------------------------------- hands */
  el.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-di]');
    if (!li) return;
    const di = +li.dataset.di, ab = e.target.closest('button[data-ab]');
    if (ab) { const clip = B.clipOfJump1(di); if (clip) B.set({ [ab.dataset.ab]: clip }, ab.dataset.ab); return; }
    if (di !== B.state.di) B.choose(di);
  });
  document.querySelectorAll('.filters .seg').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    B.set({ filter: Object.assign({}, B.state.filter, { [seg.dataset.key]: b.dataset.value }) }, 'filter');
  }));
  $('list-sort').addEventListener('change', () => { B.set({ sort: $('list-sort').value }, 'sort'); $('list-sort').blur(); });
  $('filter-noted').addEventListener('click', () => B.set({ filter: Object.assign({}, B.state.filter, { noted: !B.state.filter.noted }) }, 'filter'));
  /* the speed band: empty means no limit on that side */
  const mph = (box) => { const t = box.value.trim(), v = t === '' ? null : +t; return v == null || !Number.isFinite(v) ? null : v; };
  for (const id of ['speed-lo', 'speed-hi']) {
    $(id).addEventListener('input', () => {
      const speed = { lo: mph($('speed-lo')), hi: mph($('speed-hi')) };
      const was = B.state.filter.speed || {};
      if (speed.lo !== was.lo || speed.hi !== was.hi) B.set({ filter: Object.assign({}, B.state.filter, { speed }) }, 'filter');
    });
  }

  B.on((s, why) => {
    if (why === 'delivery') mark();
    else if (['filter', 'sort', 'rule', 'tags', 'mode', 'a', 'b'].includes(why)) { render(); mark(); }
  });
  render();
  requestAnimationFrame(() => mark('center'));     // on opening, the delivery on show sits mid-list
})();

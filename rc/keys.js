/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.

   keys ~ the controller as a page's own keys.
   for the pages with no controller code of their own (the overview, needle, bench): what the hands do is
   turned into the key presses those pages already answer. nothing in them changes, and the keyboard stays
   the reference for what each control does.

     left dial      left / right arrow   one sample at a time. pushed further, faster. let go and it stops
     C2, C1         the next, previous jump where the page has jumps (bench: j, k)
                    held, or where there are no jumps: the next, previous delivery
     pause          space                play, pause
     record         the page's views, in turn (bench: 1 2 3. the overview: v)

   a page says which keys it has on the script tag:
     <script src="../rc/keys.js" data-jump-next="j" data-jump-prev="k" data-next="ArrowDown" data-prev="ArrowUp" data-lens="1 2 3">
     data-list="<selector>"   no keys for next and previous: click the item after or before the one marked aria-current

   pitch does not use this. it reads the sticks and dials itself (pitch/js/main.js).
   needs rc.js first. it draws nothing and does nothing until the controller's frames arrive. */
(function () {
  const RC = window.RC, me = document.currentScript;
  if (!RC || !me) return;
  const has = me.dataset;
  const lens = (has.lens || '').split(' ').filter(Boolean);
  const HANDS = { cinema: 0.35, normal: 1, sport: 2.2 };       // the C · N · S switch: how fast the dial acts

  function key(k, shift) {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: !!shift, bubbles: true, cancelable: true }));
  }
  function along(dir) {                       // the next or previous delivery
    if (has.list) {
      const items = [...document.querySelectorAll(has.list)], at = items.findIndex((el) => el.getAttribute('aria-current') === 'true');
      const to = items[at < 0 ? 0 : at + dir];
      if (to) { to.click(); if (to.scrollIntoView) to.scrollIntoView({ block: 'nearest' }); }
    } else if (dir > 0 ? has.next : has.prev) key(dir > 0 ? has.next : has.prev);
  }

  let view = 0;
  RC.on('press', (name) => {
    if (name === 'c2' || name === 'c1') {
      const dir = name === 'c2' ? 1 : -1, k = dir > 0 ? has.jumpNext : has.jumpPrev;
      if (k) key(k); else along(dir);
    } else if (name === 'rth') key(' ');
    else if (name === 'record' && lens.length) { view = (view + 1) % lens.length; key(lens[view]); }
  });
  RC.on('hold', (name) => { if (name === 'c2') along(1); else if (name === 'c1') along(-1); });

  /* the left dial is a rate: so many samples a second, held until the next frame, eased off when the
     controller goes quiet (it sends about 9 frames a second, and now and then none for half a second) */
  let acc = 0, last = performance.now();
  function tick(t) {
    const dt = Math.min(0.1, (t - last) / 1000), r = RC.state;
    last = t;
    if (r.live && r.lw) {
      const age = RC.age(), ease = age < 250 ? 1 : Math.exp(-(age - 250) / 180);
      acc += (4 + 116 * Math.abs(r.lw)) * (HANDS[r.mode] || 1) * ease * dt;
      const k = r.lw > 0 ? 'ArrowRight' : 'ArrowLeft';
      while (acc >= 10) { key(k, true); acc -= 10; }
      while (acc >= 1) { key(k, false); acc -= 1; }
    } else acc = 0;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  /* a small mark, bottom right, only while the controller is sending */
  const mark = document.createElement('div');
  mark.textContent = '● controller';
  mark.setAttribute('aria-hidden', 'true');
  mark.style.cssText = 'position:fixed;right:10px;bottom:8px;z-index:50;font:11px Consolas,ui-monospace,monospace;color:#3fbf6a;opacity:.85;pointer-events:none;display:none';
  const place = () => document.body.appendChild(mark);
  if (document.body) place(); else document.addEventListener('DOMContentLoaded', place);
  RC.on('live', (on) => { mark.style.display = on ? 'block' : 'none'; });

  if (RC.wanted()) RC.connect(RC.asked());
})();

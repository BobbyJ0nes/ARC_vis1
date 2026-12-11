/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26. not Bobby's code. */
/* boxview ~ the needle box (N.drawBox from ../needle/js/box.js) on a canvas of its own, for any view.
   every BoxView shares one camera (N.view), so all boxes on show turn together. the hands are the needle
   page's: drag turns (it coasts a little when let go), wheel goes closer, double-click glides home.

   API:
     const bv = B.BoxView(el)          el: a <canvas>, or a container that a canvas is put into
     bv.set({ items })                 queues a redraw. items, drawn in order in one box:
        { d, k0, k1,                   a prepared delivery and the rows to draw
          now: { k, missing } | null,  the needle on row k (missing = that slot itself was lost); null: no needle
          focus: [k0, k1] | null,      rows outside are drawn dim (the isolated part)
          ink: 'recorded' | 'a' | 'b', the needle page's greens, or the two clips' inks in two mode
          turn: null | [9 numbers] }   rotation matrix (row-major) applied to each reading first
       a second item is drawn over the first in the same box; the walls, axes and 1 g ring are drawn once.
     bv.draw()                         draw now;  bv.canvas
     B.camera.setTurning(on)           a slow turn of every box;  B.camera.turning;  B.camera.home() glides home */
(function () {
  const B = window.BENCH, N = window.NEEDLE;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* inks for drawBox's opt.ink. 'recorded' passes none, so the box looks exactly as on the needle page */
  const INKS = {
    recorded: null,
    a: { reached: '#e6ece8', ahead: '#7d8a83', tail: '#e6ece8', needle: '#ffffff' },
    b: { reached: '#e24d8b', ahead: '#8a2f57', tail: '#e24d8b', needle: '#f4b3cd' }
  };
  B.BOX_INKS = INKS;

  /* ---------------------------------------------------------------- the shared camera */
  const live = new Set();
  const cam = (B.camera = { turning: false });
  let running = false, last = 0, dragging = false;
  let coast = { yaw: 0, tilt: 0 };       // what is left of the last drag, radians a second
  let ease = null;                       // a glide back to the starting view

  const shown = (v) => v.canvas.isConnected && v.canvas.offsetParent !== null;
  function drawAll() { for (const v of live) if (shown(v)) v.draw(); }
  function queueAll() { for (const v of live) if (shown(v)) B.schedule(v, v.draw); }

  function tick(t) {
    const dt = Math.min(0.1, Math.max(0, (t - last) / 1000)); last = t;
    const v = N.view;
    let moved = false;
    if (ease) {
      ease.t = Math.min(1, ease.t + dt / 0.4);
      const u = 1 - Math.pow(1 - ease.t, 3);
      v.yaw = ease.from.yaw + (N.home.yaw - ease.from.yaw) * u;
      v.tilt = ease.from.tilt + (N.home.tilt - ease.from.tilt) * u;
      v.zoom = ease.from.zoom * Math.pow(N.home.zoom / ease.from.zoom, u);
      if (ease.t >= 1) ease = null;
      moved = true;
    } else if (!dragging) {
      if (cam.turning) { v.yaw += dt * 0.22; moved = true; }
      if (Math.abs(coast.yaw) + Math.abs(coast.tilt) > 0.02) {
        v.yaw += coast.yaw * dt; v.tilt = clamp(v.tilt + coast.tilt * dt, -1.5, 1.5);
        const keep = Math.exp(-dt * 5); coast.yaw *= keep; coast.tilt *= keep;
        moved = true;
      }
    }
    if (moved) drawAll();
    const coasting = !dragging && Math.abs(coast.yaw) + Math.abs(coast.tilt) > 0.02;
    if (cam.turning || ease || coasting) requestAnimationFrame(tick); else running = false;
  }
  function kick() {
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick); }
  }
  cam.setTurning = function (on) { cam.turning = !!on; kick(); };
  cam.home = function () {
    const turns = Math.round((N.view.yaw - N.home.yaw) / (2 * Math.PI));        // glide home the short way round
    coast = { yaw: 0, tilt: 0 };
    ease = { t: 0, from: { yaw: N.view.yaw - turns * 2 * Math.PI, tilt: N.view.tilt, zoom: N.view.zoom } };
    kick();
  };

  /* ---------------------------------------------------------------- one box */
  B.BoxView = function (el) {
    const canvas = el.tagName === 'CANVAS' ? el : el.appendChild(document.createElement('canvas'));
    if (canvas !== el) B.fillHost(el, canvas);
    canvas.style.cursor = 'grab'; canvas.style.touchAction = 'none';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'the sensor box: each recorded reading as a point, the needle on now');
    let items = [];
    const cache = [];                    // per item: { key, marks }

    const view = {
      canvas,
      set(o) { if (o && o.items) items = o.items.filter(Boolean); B.schedule(view, view.draw); },
      draw() {
        const c = B.fit(canvas), ctx = c.ctx;
        ctx.fillStyle = B.INK.surface; ctx.fillRect(0, 0, c.w, c.h);
        N.aim();
        const half = Math.min(c.w, c.h) / 2;
        if (!items.length) { N.drawBox(ctx, c.w / 2, c.h / 2, half, null, 1, 0, [], null, true); return; }
        items.forEach((it, i) => {
          const key = it.d.id + ':' + it.d.n + ':' + it.k0 + ':' + it.k1;
          if (!cache[i] || cache[i].key !== key) cache[i] = { key, marks: it.k1 >= it.k0 ? N.marks(it.d, it.k0, it.k1) : [] };
          const now = it.now && it.now.k >= it.k0 && it.now.k <= it.k1 ? it.now : null;
          N.drawBox(ctx, c.w / 2, c.h / 2, half, it.d, it.k0, it.k1, cache[i].marks, now, true,
            { ink: INKS[it.ink] || null, bare: i > 0, focus: it.focus || null, turn: it.turn || null });
        });
      }
    };
    live.add(view);

    /* hands: the same as the needle page */
    let grab = null;
    canvas.addEventListener('pointerdown', (e) => {
      grab = { x: e.clientX, y: e.clientY, t: performance.now() };
      dragging = true; ease = null; coast = { yaw: 0, tilt: 0 };
      canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing';
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!grab) return;
      const t = performance.now(), dt = Math.max(0.008, (t - grab.t) / 1000);
      const dyaw = (e.clientX - grab.x) * 0.008, dtilt = (e.clientY - grab.y) * 0.008;
      N.view.yaw += dyaw;
      N.view.tilt = clamp(N.view.tilt + dtilt, -1.5, 1.5);
      coast = { yaw: clamp(dyaw / dt, -6, 6), tilt: clamp(dtilt / dt, -6, 6) };
      grab = { x: e.clientX, y: e.clientY, t };
      queueAll();
    });
    const drop = () => {
      if (!grab) return;
      if (performance.now() - grab.t > 90) coast = { yaw: 0, tilt: 0 };      // held still before letting go: no coasting
      grab = null; dragging = false; canvas.style.cursor = 'grab'; kick();
    };
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault(); ease = null;
      N.view.zoom = clamp(N.view.zoom * Math.exp(-e.deltaY * 0.0012), 0.6, 16);
      queueAll();
    }, { passive: false });
    canvas.addEventListener('dblclick', () => cam.home());
    if (window.ResizeObserver) new ResizeObserver(() => { if (shown(view)) B.schedule(view, view.draw); }).observe(canvas);
    return view;
  };
})();

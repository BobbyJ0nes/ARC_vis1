/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26 (v2: 11.12.26). not Bobby's code. */
/* place ~ where the ball was: the pitch side on, in true proportion (one metre is the same length both ways),
   as on the needle page. one delivery, or two overlaid in the A and B inks. each jump's number sits where the
   ball was when that jump began. tracked height reads high near the ground (about 0.2 to 0.4 m at a bounce).

   API:
     const pl = B.Place(el, { onRow(ti, k), onJump(ti, i), title })
                                                   el: a container; onRow: a click, the row of track ti nearest it;
                                                   onJump: a click on a jump's number (i in d.read.jumps); without
                                                   onJump that click goes to onRow. title: false when the page puts
                                                   its own "place" title over the left margin
     pl.numbers()                                  the jump numbers as last drawn: [{ ti, i, x0, x1, y0, y1 }] (css px)
     pl.set({ tracks })                            queues a redraw. tracks:
        [{ d, k0, k1,                              the stretch on show (rows); the rest of the recording is faint
           now: { k, missing } | null,             now, as a ring
           focus: [k0, k1] | null,                 the isolated part, drawn bright; the stretch dims
           ink: 'recorded' | 'a' | 'b', label,     label names the track in the readout when there are several
           jumps: true }]                          write the jump numbers (default true)
     pl.draw();  pl.canvas */
(function () {
  const B = window.BENCH;
  const TAU = Math.PI * 2;
  const P = { L: 98, R: 14, B: 18, far: 21.5, behind: -3.5 };    // metres on show: 21.5 out to 3.5 behind the stumps
  const crisp = (v) => Math.round(v) + 0.5;
  const INKS = {
    recorded: { rest: 'rgba(42,154,69,.22)', ahead: 'rgba(52,140,74,.8)', passed: 'rgba(88,206,120,.95)' },
    a: { rest: 'rgba(230,236,232,.16)', ahead: 'rgba(230,236,232,.45)', passed: 'rgba(230,236,232,.9)' },
    b: { rest: 'rgba(226,77,139,.2)', ahead: 'rgba(226,77,139,.5)', passed: 'rgba(226,77,139,.95)' }
  };

  B.Place = function (el, config) {
    config = config || {};
    const canvas = el.appendChild(document.createElement('canvas'));
    B.fillHost(el, canvas);
    canvas.style.cursor = 'crosshair';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'where the ball was: the pitch side on');
    let tracks = [], w = 1, h = 1, hover = null, placed = [];       // hover: { ti, k }; placed: the numbers drawn
    const top = 6;
    const ppm = () => (w - P.L - P.R) / (P.far - P.behind);
    const X = (x) => P.L + (P.far - x) * ppm(), Y = (y) => h - P.B - y * ppm();
    const roof = () => (h - P.B - top) / ppm();

    function draw() {
      const c = B.fit(canvas), ctx = c.ctx;
      w = c.w; h = c.h;
      ctx.fillStyle = B.INK.surface; ctx.fillRect(0, 0, w, h);
      ctx.lineWidth = 1; ctx.setLineDash([]);
      placed = [];
      ground(ctx);
      tracks.forEach((tr) => path(ctx, tr));
      tracks.forEach((tr, ti) => numbers(ctx, tr, ti));
      tracks.forEach((tr) => nowRing(ctx, tr));
      readout(ctx);
    }

    function ground(ctx) {
      const line = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
      ctx.strokeStyle = 'rgba(163,179,169,.5)'; line(P.L, crisp(Y(0)), w - P.R, crisp(Y(0)));
      ctx.font = '10.5px ' + B.FONT; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center'; ctx.fillStyle = B.INK.text2;
      for (const m of [20, 15, 10, 5]) { line(crisp(X(m)), Y(0), crisp(X(m)), Y(0) + 3); ctx.fillText(m + ' m', X(m), h - 4); }
      ctx.fillText('stumps', X(0), h - 4);
      ctx.strokeStyle = 'rgba(230,236,232,.75)'; line(crisp(X(0)), Y(0), crisp(X(0)), Y(0.71));      // a stump is 0.71 m tall
      ctx.strokeStyle = B.INK.hair; line(P.L, crisp(top), w - P.R, crisp(top));
      ctx.textAlign = 'left'; ctx.font = '12px ' + B.FONT_D; ctx.fillStyle = B.INK.text;
      if (config.title !== false) ctx.fillText('place', 8, top + 12);
      ctx.font = '11px ' + B.FONT_D; ctx.fillStyle = B.INK.faint;
      // with the page's own title above them, the two small lines sit just under it, as far as the panel allows
      // (the left margin is free all the way down: the metre labels start right of it)
      const y1 = config.title === false ? top + 31 : top + 27;
      if (y1 <= h - 3) ctx.fillText('side on, to scale', 8, y1);
      if (y1 + 14 <= h - 3) ctx.fillText(roof().toFixed(1) + ' m high', 8, y1 + 14);
    }

    /* one dot per recorded sample; nothing joins them */
    function dot(ctx, d, k, r) {
      const x = X(d.x[k]);
      if (x < P.L - 2 || x > w - P.R + 2) return;
      if (d.y[k] > roof()) { ctx.rect(x - 0.5, top, 1, 3); return; }           // above the panel: a tick on its top line
      const y = Y(d.y[k]);
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
    }
    function dots(ctx, d, ink, from, to, r, keep) {
      ctx.fillStyle = ink; ctx.beginPath();
      for (let k = from; k <= to; k++) if (!keep || keep(k)) dot(ctx, d, k, r);
      ctx.fill();
    }
    function path(ctx, tr) {
      const d = tr.d, ink = INKS[tr.ink] || INKS.recorded, k0 = tr.k0, k1 = tr.k1;
      const nowK = tr.now ? tr.now.k : k1;
      dots(ctx, d, ink.rest, 0, d.n - 1, 0.9, (k) => k < k0 || k > k1);
      if (k1 < k0) return;
      if (tr.focus) {
        dots(ctx, d, ink.rest, k0, k1, 1.2);
        const f0 = Math.max(0, tr.focus[0]), f1 = Math.min(d.n - 1, tr.focus[1]);
        dots(ctx, d, 'rgba(11,16,13,1)', f0, f1, 3.6);                       // a surface ring keeps them apart
        dots(ctx, d, tr.ink === 'b' ? '#e24d8b' : B.INK.now, f0, f1, 2.4);
      } else {
        dots(ctx, d, ink.ahead, k0, k1, 1.2, (k) => k > nowK);
        dots(ctx, d, ink.passed, k0, Math.min(k1, nowK), 1.3);
      }
    }
    /* each jump's number where the ball was at its start. a number that would cover another steps down a row
       (or two) when there is room; only then is it left out */
    function numbers(ctx, tr, ti) {
      if (tr.jumps === false || !tr.d.read) return;
      const d = tr.d, mine = [];
      ctx.font = '10.5px ' + B.FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const J of d.read.jumps) {
        if (J.k0 + 1 < tr.k0 || J.k0 + 1 > tr.k1) continue;
        const x = X(J.place.x), y0 = Math.max(top + 8, Y(Math.min(J.place.y, roof())) - 13);
        if (x < P.L || x > w - P.R) continue;
        const text = B.jumpNo(J.no), tw = ctx.measureText(text).width + 8;
        const free = (y) => !mine.some((p) => Math.abs(p.x - x) < (p.w + tw) / 2 + 1 && Math.abs(p.y - y) < 13);
        const y = [y0, y0 + 13, y0 + 26].find((v) => v <= h - P.B - 7 && free(v));
        if (y == null) continue;
        mine.push({ x, y, w: tw });
        placed.push({ ti, i: J.i, x0: x - tw / 2, x1: x + tw / 2, y0: y - 6, y1: y + 6 });
        const lit = tr.focus && J.k0 + 1 >= tr.focus[0] && J.k1 <= tr.focus[1];
        ctx.strokeStyle = 'rgba(230,236,232,.35)'; ctx.beginPath(); ctx.moveTo(crisp(x), y + 6); ctx.lineTo(crisp(x), Y(Math.min(J.place.y, roof())) - 2); ctx.stroke();
        ctx.fillStyle = lit ? B.INK.now : '#18231d'; ctx.fillRect(Math.round(x - tw / 2), Math.round(y - 6), Math.round(tw), 12);
        ctx.strokeStyle = lit ? B.INK.now : 'rgba(230,236,232,.55)'; ctx.strokeRect(crisp(x - tw / 2), crisp(y - 6), Math.round(tw) - 1, 11);
        ctx.fillStyle = lit ? B.INK.surface : B.INK.text; ctx.fillText(text, x, y + 0.5);
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    function nowRing(ctx, tr) {
      if (!tr.now) return;
      const d = tr.d, k = tr.now.k, x = X(d.x[k]), y = Y(Math.min(d.y[k], roof()));
      if (x < P.L - 4 || x > w - P.R + 4) return;
      ctx.strokeStyle = 'rgba(230,236,232,.25)'; ctx.beginPath(); ctx.moveTo(crisp(x), top); ctx.lineTo(crisp(x), Y(0)); ctx.stroke();
      ctx.fillStyle = tr.now.missing ? 'rgba(230,236,232,.5)' : tr.ink === 'b' ? '#e24d8b' : B.INK.now;
      ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(230,236,232,.8)'; ctx.beginPath(); ctx.arc(x, y, 6, 0, TAU); ctx.stroke();
    }
    /* the place in words: under the pointer if it is over the pitch, else now */
    function readout(ctx) {
      let ti = -1, k = -1, lead = 'now';
      if (hover) { ti = hover.ti; k = hover.k; lead = 'pointer'; }
      else { ti = tracks.findIndex((t) => t.now); if (ti >= 0) k = tracks[ti].now.k; }
      if (ti < 0 || k < 0) return;
      const tr = tracks[ti], d = tr.d;
      if (hover) {
        const x = X(d.x[k]), y = Y(Math.min(d.y[k], roof()));
        ctx.strokeStyle = B.INK.text; ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.stroke();
      }
      const who = tracks.length > 1 ? (tr.label || '') + ' · ' : '';
      const text = who + lead + ' · ' + B.fmt.m(d.x[k], true) + ' from the stumps · ' + B.fmt.m(d.y[k], true) + ' up · ' + B.fmt.m(d.z[k], true, true) + ' across';
      ctx.font = '11px ' + B.FONT; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width;
      // top right, as on the needle page; in a thin strip the jump numbers near the stumps sit there too, so the
      // words move to the far end of the pitch, where the ball is high above the strip's roof
      const x0 = h < 100 ? P.L + 4 : w - P.R - tw - 8;
      ctx.fillStyle = B.INK.surface; ctx.fillRect(x0, top + 3, tw + 8, 16);
      ctx.fillStyle = B.INK.text; ctx.textAlign = 'left'; ctx.fillText(text, x0 + 4, top + 11);
      ctx.textBaseline = 'alphabetic';
    }

    /* the row nearest the pointer, on screen, among each track's stretch. the ball often sits in one place for
       many rows, so near-ties go to the row closest in time to now (a small cost per row away from it) */
    function nearest(px, py) {
      let best = null, score = 18 * 18;
      tracks.forEach((tr, ti) => {
        const d = tr.d, nowK = tr.now ? tr.now.k : tr.k0;
        for (let k = Math.max(0, tr.k0); k <= Math.min(d.n - 1, tr.k1); k++) {
          const dx = X(d.x[k]) - px, dy = Y(Math.min(d.y[k], roof())) - py, g = dx * dx + dy * dy;
          if (g > 18 * 18) continue;
          const s = g + 0.05 * Math.abs(k - nowK);
          if (s < score) { score = s; best = { ti, k }; }
        }
      });
      return best;
    }
    const pointer = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    /* the jump number under the pointer (2 px of slack), when numbers can be clicked */
    const numberAt = (p) => (config.onJump ? placed.find((b) => p.x >= b.x0 - 2 && p.x <= b.x1 + 2 && p.y >= b.y0 - 2 && p.y <= b.y1 + 2) || null : null);
    canvas.addEventListener('pointermove', (e) => {
      const p = pointer(e), n = nearest(p.x, p.y);
      canvas.style.cursor = numberAt(p) ? 'pointer' : 'crosshair';
      if ((n && hover && n.ti === hover.ti && n.k === hover.k) || (!n && !hover)) return;
      hover = n; B.schedule(view, draw);
    });
    canvas.addEventListener('pointerleave', () => { if (hover) { hover = null; B.schedule(view, draw); } });
    canvas.addEventListener('click', (e) => {
      const p = pointer(e), num = numberAt(p);
      if (num) { config.onJump(num.ti, num.i); return; }
      const n = nearest(p.x, p.y);
      if (n && config.onRow) config.onRow(n.ti, n.k);
    });
    if (window.ResizeObserver) new ResizeObserver(() => B.schedule(view, draw)).observe(canvas);

    const view = {
      canvas,
      set(o) { if (o && o.tracks) tracks = o.tracks.filter(Boolean); B.schedule(view, draw); },
      draw,
      numbers: () => placed.map((b) => Object.assign({}, b))
    };
    return view;
  };
})();

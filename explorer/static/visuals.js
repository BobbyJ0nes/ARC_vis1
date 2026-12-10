/* =========================================================================
   ARC / FIELDNOTES — explorer/static/visuals.js
   High-DPI Canvas 2D visualisers for raw ball tracking + sensor signals.

   Public API (exact shared contract):
     import { createTrajectory, createSignals } from './visuals.js'
     createTrajectory(canvas, onSeek) -> setEvent/setRange/setTime/setView/resize/destroy
     createSignals(canvas, onSeek)    -> setEvent/setRange/setTime/setMode/resize/destroy

   Design rules honoured here:
     - Only valid location samples are drawn; links break on invalid samples
       and on time gaps > 50 ms. No interpolation and no invented movement.
     - Invalid-location outliers never drive spatial scaling.
     - The current marker is a real recorded sample; across gaps / invalid
       location it dims to a ghost and is labelled "no observation".
     - Signals keep raw sensor readings even when location is invalid, but
       never bridge missing sensor samples across > 50 ms gaps.
     - Both canvases own their DPR backing store and ResizeObserver; the
       parent owns CSS dimensions. Intrinsic resizing never feeds back to CSS.
     - No dependencies, no external assets, no model training.
   ========================================================================= */
'use strict';

export const GAP_MS = 50;
export const GAP_S = GAP_MS / 1000;
export const CLIP_HI = 1.9921875;
export const CLIP_LO = -2;
export const RAW_PER_G = 8; // accelerometer reads ~0.125 per g

/* ------------------------------------------------- perspective camera */
// Stable, data-centred orbit defaults. Kept in one place so resetCamera()
// and the parent's reset button always return to the same framing.
const CAM_DEFAULT = { yaw: -0.62, pitch: 0.40, zoom: 1 };
const PITCH_MIN = -1.45;
const PITCH_MAX = 1.45;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 8;
const ORBIT_SPEED = 0.008;   // radians per pixel
const WHEEL_SPEED = 0.0015;  // zoom exponent per wheel delta unit

/* ------------------------------------------------------------------ theme */
const C = {
  stage: '#0e1418',
  stage2: '#131b20',
  rule: 'rgba(232,236,236,0.09)',
  ruleStrong: 'rgba(232,236,236,0.20)',
  ink: '#e8ecec',
  inkSoft: '#9aa6ab',
  inkFaint: '#69747a',
  teal: '#3ec9bb',
  tealDeep: '#0f7d78',
  tealSoft: 'rgba(62,201,187,0.20)',
  orange: '#ef8f4e',
  orangeSoft: 'rgba(239,143,78,0.20)',
  gold: '#e6b64c',
  violet: '#a99cf0',
  steel: '#7fb2d6',
  red: '#e0685b',
  ghost: 'rgba(154,166,171,0.55)',
  gap: 'rgba(239,143,78,0.13)',
  gapLine: 'rgba(239,143,78,0.42)',
  invalid: 'rgba(127,178,214,0.12)',
  invalidLine: 'rgba(127,178,214,0.40)',
  panel: 'rgba(255,255,255,0.02)'
};

const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

const PAD_TRAJ = { l: 54, r: 18, t: 34, b: 64 };
const PAD_SIG = { l: 62, r: 20, t: 36, b: 30 };

/* --------------------------------------------------------------- helpers */
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lowerBound(arr, t) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; }
  return lo;
}
function sensorMag(s) {
  if (isNum(s.mag)) return s.mag;
  if (isNum(s.ax) && isNum(s.ay) && isNum(s.az)) return Math.hypot(s.ax, s.ay, s.az);
  return NaN;
}
function axisClipped(ax, ay, az) {
  return (isNum(ax) && (ax <= CLIP_LO || ax >= CLIP_HI)) ||
         (isNum(ay) && (ay <= CLIP_LO || ay >= CLIP_HI)) ||
         (isNum(az) && (az <= CLIP_LO || az >= CLIP_HI));
}
function domainOf(arr, fallback) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (isNum(v)) { if (v < mn) mn = v; if (v > mx) mx = v; }
  }
  if (!isNum(mn) || !isNum(mx)) return fallback ? fallback.slice() : [0, 1];
  if (mx - mn < 1e-9) { const p = Math.max(0.5, Math.abs(mn) * 0.1); return [mn - p, mx + p]; }
  return [mn, mx];
}
function padDomain(d, frac) {
  let a = d[0], b = d[1];
  if (!isNum(a) || !isNum(b)) { a = 0; b = 1; }
  if (b < a) { const t = a; a = b; b = t; }
  let span = b - a;
  if (!(span > 1e-9)) { const p = Math.max(0.5, Math.abs(a) * 0.1); a -= p; b += p; span = b - a; }
  return [a - span * frac, b + span * frac];
}
function niceStep(span, target) {
  target = Math.max(1, target || 5);
  const raw = span / target;
  if (!(raw > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  let m;
  if (n < 1.5) m = 1; else if (n < 3) m = 2; else if (n < 7) m = 5; else m = 10;
  return m * mag;
}
function niceTicks(min, max, target) {
  if (!isNum(min) || !isNum(max)) return [];
  if (max < min) { const t = min; min = max; max = t; }
  if (max - min < 1e-12) return [min];
  const step = niceStep(max - min, target);
  const start = Math.ceil((min - 1e-9) / step) * step;
  const out = [];
  for (let v = start, guard = 0; v <= max + step * 1e-6 && guard < 2000; v += step, guard++) {
    out.push(step < 1 ? +v.toFixed(6) : Math.round(v / step) * step);
  }
  return out;
}
function decimalsForStep(step) {
  if (!(step > 0)) return 0;
  return clamp(Math.ceil(-Math.log10(step)), 0, 3);
}
function fmtValue(v, step) {
  if (!isNum(v)) return '—';
  const d = decimalsForStep(step);
  return v.toFixed(d);
}
function fmtTimeTick(v, step) {
  if (Math.abs(v) < step * 1e-6) return '0s';
  return v.toFixed(decimalsForStep(step)) + 's';
}
function fmtSeconds(v, d) {
  if (!isNum(v)) return '—';
  const dd = d === undefined ? 2 : d;
  return (v < 0 ? '-' : '') + Math.abs(v).toFixed(dd) + 's';
}
function fmtMetres(v, d) {
  if (!isNum(v)) return '—';
  return v.toFixed(d === undefined ? 2 : d) + ' m';
}
function mergeIntervals(list) {
  if (!list.length) return list;
  list.sort((a, b) => a[0] - b[0]);
  const out = [list[0].slice(0, 2)];
  for (let i = 1; i < list.length; i++) {
    const c = list[i], last = out[out.length - 1];
    if (c[0] <= last[1] + 1e-9) { if (c[1] > last[1]) last[1] = c[1]; }
    else out.push(c.slice(0, 2));
  }
  return out;
}
function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
function labelBox(ctx, text, x, y, opts) {
  const o = opts || {};
  const font = (o.font || ('600 11px ' + FONT_SANS)).replace(/([\d.]+)px/, (_, size) => Math.max(11, Number(size)) + 'px');
  ctx.save();
  ctx.font = font;
  const padX = o.padX === undefined ? 5 : o.padX;
  const padY = o.padY === undefined ? 3 : o.padY;
  const tw = ctx.measureText(text).width;
  const th = o.height || 11;
  let bx = x, by = y;
  if (o.align === 'right') bx = x - tw - padX * 2;
  else if (o.align === 'center') bx = x - tw / 2 - padX;
  const cssWidth = ctx.canvas?.clientWidth || Infinity;
  bx = clamp(bx, 6, Math.max(6, cssWidth - tw - padX * 2 - 6));
  if (o.baseline === 'middle') by = y - th / 2 - padY;
  else if (o.baseline === 'bottom') by = y - th - padY * 2;
  roundRectPath(ctx, bx, by, tw + padX * 2, th + padY * 2, 4);
  ctx.fillStyle = o.bg || 'rgba(14,20,24,0.82)';
  ctx.fill();
  if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = 1; ctx.stroke(); }
  ctx.fillStyle = o.color || C.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx + padX, by + (th + padY * 2) / 2 + 0.5);
  ctx.restore();
}

/* --------------------------------------------------------- event modelling */
function prepareEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const ref = event.reference && isNum(event.reference.t_ms) ? event.reference.t_ms : null;
  const rawSamples = Array.isArray(event.samples) ? event.samples : [];
  const samples = new Array(rawSamples.length);
  const byIdx = new Map();
  for (let i = 0; i < rawSamples.length; i++) {
    const s = rawSamples[i] || {};
    let t = isNum(s.t) ? s.t : NaN;
    if (!isNum(t)) t = isNum(s.t_ms) ? (ref !== null ? (s.t_ms - ref) / 1000 : s.t_ms / 1000) : NaN;
    const x = isNum(s.x) ? s.x : NaN;
    const y = isNum(s.y) ? s.y : NaN;
    const z = isNum(s.z) ? s.z : NaN;
    const ax = isNum(s.ax) ? s.ax : NaN;
    const ay = isNum(s.ay) ? s.ay : NaN;
    const az = isNum(s.az) ? s.az : NaN;
    let valid = typeof s.valid === 'boolean' ? s.valid : (isNum(x) && isNum(y) && isNum(z));
    if (valid && !(isNum(x) && isNum(y) && isNum(z))) valid = false;
    const clipped = typeof s.clipped === 'boolean' ? s.clipped : axisClipped(ax, ay, az);
    const p = {
      idx: isNum(s.idx) ? s.idx : i,
      t,
      t_ms: isNum(s.t_ms) ? s.t_ms : NaN,
      seq: isNum(s.seq) ? s.seq : i,
      x, y, z, ax, ay, az,
      mag: sensorMag({ mag: s.mag, ax, ay, az }),
      variance: isNum(s.variance) ? s.variance : NaN,
      valid,
      clipped,
      gapBefore: s.gapBefore === true,
      raw: s
    };
    samples[i] = p;
    if (!byIdx.has(p.idx)) byIdx.set(p.idx, i);
  }
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (!samples[i].gapBefore && isNum(dt) && dt > GAP_S) samples[i].gapBefore = true;
  }
  const order = [];
  for (let i = 0; i < samples.length; i++) if (isNum(samples[i].t)) order.push(i);
  order.sort((a, b) => samples[a].t - samples[b].t || a - b);
  const sortT = new Float64Array(order.length);
  const sortIdx = new Int32Array(order.length);
  for (let k = 0; k < order.length; k++) { sortT[k] = samples[order[k]].t; sortIdx[k] = order[k]; }
  const validOrder = order.filter((i) => samples[i].valid);
  return {
    raw: event,
    dataset: event.dataset || '',
    id: event.id,
    title: event.title || '',
    reference: event.reference || null,
    meta: event.meta || {},
    samples,
    byIdx,
    sortT,
    sortIdx,
    order,
    validOrder,
    markers: Array.isArray(event.markers) ? event.markers : [],
    quality: event.quality || null,
    range: Array.isArray(event.range) ? event.range.slice(0, 2) : null,
    focusRange: Array.isArray(event.focusRange) ? event.focusRange.slice(0, 2) : null
  };
}
function findObservation(prep, t) {
  if (!prep || !prep.samples.length || !isNum(t)) return { index: -1, gap: true, outside: true, valid: false };
  const T = prep.sortT, n = T.length;
  if (!n) return { index: -1, gap: true, outside: true, valid: false };
  const hi = lowerBound(T, t);
  if (hi < n && Math.abs(T[hi] - t) < 1e-9) {
    const preferred = prep.byIdx.get(prep.selectedSampleIdx);
    const i = preferred != null && Math.abs(prep.samples[preferred].t - t) < 1e-9 ? preferred : prep.sortIdx[hi];
    return { index: i, gap: false, outside: false, valid: !!prep.samples[i].valid };
  }
  let gap;
  if (hi <= 0) gap = (T[0] - t) > GAP_S;
  else if (hi >= n) gap = (t - T[n - 1]) > GAP_S;
  else gap = (T[hi] - T[hi - 1]) > GAP_S;
  let best = -1, bd = Infinity;
  if (hi > 0) { const d = Math.abs(T[hi - 1] - t); if (d < bd) { bd = d; best = prep.sortIdx[hi - 1]; } }
  if (hi < n) { const d = Math.abs(T[hi] - t); if (d < bd) { bd = d; best = prep.sortIdx[hi]; } }
  if (bd > GAP_S) gap = true;
  if (best < 0) return { index: -1, gap: true, outside: true, valid: false };
  return { index: best, gap, outside: false, valid: !!prep.samples[best].valid };
}
function lastValidBefore(prep, t) {
  const v = prep.validOrder;
  let lo = 0, hi = v.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (prep.samples[v[m]].t <= t) lo = m + 1; else hi = m; }
  return lo > 0 ? v[lo - 1] : -1;
}
function resolveRange(userRange, prep) {
  let a = NaN, b = NaN;
  const pick = (r) => {
    if (Array.isArray(r) && r.length >= 2) {
      const x = Number(r[0]), y = Number(r[1]);
      if (isNum(x) && isNum(y)) { a = x; b = y; return true; }
    }
    return false;
  };
  if (!pick(userRange) && !(prep && pick(prep.range))) {
    if (prep && prep.samples.length) {
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i < prep.samples.length; i++) {
        const t = prep.samples[i].t;
        if (isNum(t)) { if (t < mn) mn = t; if (t > mx) mx = t; }
      }
      if (!isNum(mn)) {
        if (prep.focusRange && pick(prep.focusRange)) { /* use focus */ }
        else { a = 0; b = 1; }
      } else { a = mn; b = mx; }
    } else if (prep && pick(prep.focusRange)) { /* use focus */ }
    else { a = 0; b = 1; }
  }
  if (!isNum(a) || !isNum(b)) { a = 0; b = 1; }
  if (b < a) { const t = a; a = b; b = t; }
  if (!(b > a)) { const p = Math.max(0.5, Math.abs(a) * 0.1); a -= p; b += p; }
  return [a, b];
}

/* ------------------------------------------------------------ base canvas */
class CanvasStage {
  constructor(canvas) {
    if (!canvas || typeof canvas.getContext !== 'function') throw new Error('visuals: a canvas element is required');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this._raf = 0;
    this._destroyed = false;
    this._w = 0; this._h = 0; this._dpr = 1;
    this._onWinResize = () => this._schedule();
    this._ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._schedule());
      this._ro.observe(canvas);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onWinResize);
    }
    try {
      if (canvas.style && !canvas.style.cursor) canvas.style.cursor = 'crosshair';
      if (canvas.style && !canvas.style.touchAction) canvas.style.touchAction = 'none';
    } catch (_) { /* ignore */ }
    this._schedule();
  }
  _schedule() {
    if (this._destroyed || this._raf) return;
    const raf = (typeof requestAnimationFrame === 'function')
      ? requestAnimationFrame
      : (cb) => setTimeout(cb, 16);
    this._raf = raf(() => {
      this._raf = 0;
      if (this._destroyed) return;
      try { this._resizeIfNeeded(); this._draw(); }
      catch (error) { console.error('Unable to draw data view:', error); }
    });
  }
  _measure() {
    const c = this.canvas;
    let w = c.clientWidth || 0, h = c.clientHeight || 0;
    if ((!w || !h) && typeof c.getBoundingClientRect === 'function') {
      const r = c.getBoundingClientRect();
      w = w || r.width; h = h || r.height;
    }
    if ((!w || !h) && c.parentElement) {
      w = w || c.parentElement.clientWidth || 0;
      h = h || c.parentElement.clientHeight || 0;
    }
    return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  }
  _resizeIfNeeded() {
    const win = typeof window !== 'undefined' ? window : null;
    const raw = win && win.devicePixelRatio ? win.devicePixelRatio : 1;
    const dpr = Math.min(Math.max(raw, 1), 3);
    const sz = this._measure();
    const w = sz[0], h = sz[1];
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (w === this._w && h === this._h && dpr === this._dpr &&
        this.canvas.width === bw && this.canvas.height === bh) return false;
    this._w = w; this._h = h; this._dpr = dpr;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._afterResize();
    this._rebuild();
    return true;
  }
  _afterResize() {}
  _rebuild() {}
  _draw() {}
  _computePlotRect(pad) {
    return {
      x: pad.l,
      y: pad.t,
      w: Math.max(1, this._w - pad.l - pad.r),
      h: Math.max(1, this._h - pad.t - pad.b)
    };
  }
  _drawStage(ctx, w, h) {
    if (!this._bg || this._bgKey !== (w + 'x' + h)) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, C.stage2);
      g.addColorStop(1, C.stage);
      this._bg = g;
      this._bgKey = w + 'x' + h;
    }
    ctx.fillStyle = this._bg;
    ctx.fillRect(0, 0, w, h);
  }
  _fillHatch(ctx, x, y, w, h, alpha) {
    if (w <= 0 || h <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    let pat = this._hatch;
    if (pat === undefined) {
      pat = null;
      if (typeof document !== 'undefined' && document.createElement) {
        const pc = document.createElement('canvas');
        pc.width = 8; pc.height = 8;
        const g = pc.getContext('2d');
        if (g) {
          g.strokeStyle = 'rgba(239,143,78,0.85)';
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(-2, 10); g.lineTo(10, -2);
          g.moveTo(2, 10); g.lineTo(10, 2);
          g.stroke();
          pat = ctx.createPattern(pc, 'repeat');
        }
      }
      this._hatch = pat;
    }
    if (pat) {
      ctx.globalAlpha = alpha === undefined ? 1 : alpha;
      ctx.fillStyle = pat;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    } else {
      ctx.globalAlpha = alpha === undefined ? 0.5 : alpha * 0.5;
      ctx.fillStyle = '#ef8f4e';
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  resize() { this._resizeIfNeeded(); this._schedule(); }
  destroy() {
    this._destroyed = true;
    if (this._raf) {
      const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
      caf(this._raf);
      this._raf = 0;
    }
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (typeof window !== 'undefined') window.removeEventListener('resize', this._onWinResize);
    if (this._unbindInput) { this._unbindInput(); this._unbindInput = null; }
  }
}

/* ----------------------------------------------------- trajectory (ball) */
class TrajectoryView extends CanvasStage {
  constructor(canvas, onSeek) {
    super(canvas);
    this.onSeek = typeof onSeek === 'function' ? onSeek : null;
    this._prep = null;
    this._userRange = null;
    this._range = [0, 1];
    this._time = 0;
    this._view = 'side';
    this._cam = { yaw: CAM_DEFAULT.yaw, pitch: CAM_DEFAULT.pitch, zoom: CAM_DEFAULT.zoom, panX: 0, panY: 0 };
    this._sceneCenter = [0, 0, 0];
    this._sceneRadius = 1;
    this._perspBaseScale = 1;
    this._sceneIdx = [];
    this._plotRect = null;
    this._trailPath = null;
    this._ptsIdx = [];
    this._ptsRun = [];
    this._ptsOfSample = null;
    this._px = null;
    this._py = null;
    this._hoverIdx = -1;
    this._drag = null;
    this._prepareCanvasA11y();
    this._bindInput();
    this._syncCameraAttrs();
  }
  /* -- contract methods -- */
  setEvent(event) {
    this._prep = prepareEvent(event);
    this._userRange = null;
    this._range = resolveRange(null, this._prep);
    this._hoverIdx = -1;
    this._rebuild();
    this._schedule();
  }
  setRange(range) {
    this._userRange = Array.isArray(range) ? range : null;
    this._range = resolveRange(this._userRange, this._prep);
    this._rebuild();
    this._schedule();
  }
  setTime(t, sampleIdx) {
    this._time = isNum(t) ? t : 0;
    if (this._prep) this._prep.selectedSampleIdx = sampleIdx;
    this._schedule();
  }
  setView(view) {
    if (view !== 'side' && view !== 'top' && view !== 'perspective') return;
    this._view = view;
    this._updateA11y();
    this._syncCameraAttrs();
    this._rebuild();
    this._schedule();
  }
  /* -- camera -- */
  // Optional public hook so a parent reset button can restore framing.
  resetCamera() {
    this._cam.yaw = CAM_DEFAULT.yaw;
    this._cam.pitch = CAM_DEFAULT.pitch;
    this._cam.zoom = CAM_DEFAULT.zoom;
    this._cam.panX = 0;
    this._cam.panY = 0;
    this._applyCamera();
    this._schedule();
  }
  _applyCamera() {
    this._refreshScale();
    this._syncCameraAttrs();
    // The perspective projection reads live camera state, so the cached screen
    // geometry (trail / hit points / markers) must be reprojected. Camera moves
    // never touch the timeline: no seek is emitted here.
    if (this._view === 'perspective' && this._prep && this._prep.samples.length) {
      this._projectGeometry();
    }
  }
  _refreshScale() {
    if (this._view === 'perspective' && this._perspBaseScale) {
      this._scale = this._perspBaseScale * this._cam.zoom;
    }
  }
  _clampPan() {
    const span = Math.max(this._w, this._h) || 1000;
    this._cam.panX = clamp(this._cam.panX, -span * 2, span * 2);
    this._cam.panY = clamp(this._cam.panY, -span * 2, span * 2);
  }
  _projPersp(x, y, z) {
    const c0 = this._sceneCenter || [0, 0, 0];
    const cam = this._cam;
    const dx = x - c0[0], dy = y - c0[1], dz = z - c0[2];
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const rx = cy * dx - sy * dz;
    const rz = sy * dx + cy * dz;
    const up = cp * dy - sp * rz;
    const s = (this._perspBaseScale || 1) * cam.zoom;
    const R = this._plotRect || (this._plotRect = this._computePlotRect(PAD_TRAJ));
    return [R.x + R.w / 2 + rx * s + cam.panX, R.y + R.h / 2 - up * s + cam.panY];
  }
  _prepareCanvasA11y() {
    const c = this.canvas;
    if (!c) return;
    try {
      // Focusable so the perspective orbit keys work; global timeline keys are
      // only intercepted for keys we handle in perspective (see _handleKey).
      if (c.tabIndex < 0) c.tabIndex = 0;
      if (c.getAttribute && !c.getAttribute('role')) c.setAttribute('role', 'img');
    } catch (_) { /* ignore */ }
    this._updateA11y();
  }
  _updateA11y() {
    const c = this.canvas;
    if (!c || !c.setAttribute) return;
    let desc;
    if (this._view === 'perspective') {
      desc = 'Ball trajectory, movable perspective view. ' +
        'Drag to orbit, shift-drag or right-drag to pan, wheel or + and - to zoom, ' +
        'double-click or 0 to reset. Arrow keys orbit when the canvas is focused. ' +
        'Click a recorded sample or drag the time rail to seek the timeline.';
    } else if (this._view === 'top') {
      desc = 'Ball trajectory, top view over the ground plane. ' +
        'Click a recorded sample or drag the time rail to seek the timeline.';
    } else {
      desc = 'Ball trajectory, side view. ' +
        'Click a recorded sample or drag the time rail to seek the timeline.';
    }
    try {
      c.setAttribute('aria-label', desc);
      c.title = desc;
    } catch (_) { /* ignore */ }
  }
  // Non-visual diagnostics so browser tests can assert camera state.
  _syncCameraAttrs() {
    const c = this.canvas;
    if (!c || !c.setAttribute) return;
    const cam = this._cam;
    try {
      c.setAttribute('data-view', this._view);
      c.setAttribute('data-yaw', cam.yaw.toFixed(4));
      c.setAttribute('data-pitch', cam.pitch.toFixed(4));
      c.setAttribute('data-zoom', cam.zoom.toFixed(4));
      c.setAttribute('data-pan-x', cam.panX.toFixed(2));
      c.setAttribute('data-pan-y', cam.panY.toFixed(2));
    } catch (_) { /* ignore */ }
  }
  _handleKey(e) {
    if (!e || e.ctrlKey || e.metaKey || e.altKey || this._view !== 'perspective') return; // keep browser shortcuts; side/top keys fall through
    const step = e.shiftKey ? 0.12 : 0.06;
    const cam = this._cam;
    switch (e.key) {
      case 'ArrowLeft': cam.yaw += step; break;
      case 'ArrowRight': cam.yaw -= step; break;
      case 'ArrowUp': cam.pitch = clamp(cam.pitch + step, PITCH_MIN, PITCH_MAX); break;
      case 'ArrowDown': cam.pitch = clamp(cam.pitch - step, PITCH_MIN, PITCH_MAX); break;
      case '+': case '=': cam.zoom = clamp(cam.zoom * 1.15, ZOOM_MIN, ZOOM_MAX); break;
      case '-': case '_': cam.zoom = clamp(cam.zoom / 1.15, ZOOM_MIN, ZOOM_MAX); break;
      case '0': case 'Home':
        e.preventDefault();
        e.stopPropagation();
        this.resetCamera();
        return;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    this._applyCamera();
    this._schedule();
  }
  /* -- input -- */
  _bindInput() {
    const c = this.canvas;
    const isPerspective = () => this._view === 'perspective';
    const inRail = (x, y) => {
      const R = this._plotRect || this._computePlotRect(PAD_TRAJ);
      const railY = R.y + R.h + 34;
      return Math.abs(y - railY) <= 16 && x >= R.x - 8 && x <= R.x + R.w + 8;
    };
    const down = (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const rail = inRail(x, y);
      if (rail) {
        // Time-rail scrubbing is unchanged and always wins.
        this._drag = { mode: 'rail', moved: false, x0: x, y0: y };
        this._seekFromX(x);
      } else if (isPerspective() && (e.button === 2 || e.shiftKey)) {
        this._drag = { mode: 'pan', moved: false, x0: x, y0: y, panX0: this._cam.panX, panY0: this._cam.panY };
      } else if (isPerspective() && e.button === 0) {
        // Left press becomes orbit; a short press with no movement still seeks.
        this._drag = { mode: 'orbit', moved: false, x0: x, y0: y, yaw0: this._cam.yaw, pitch0: this._cam.pitch };
      } else {
        this._drag = { mode: 'click', moved: false, x0: x, y0: y };
      }
      try { if (c.setPointerCapture) c.setPointerCapture(e.pointerId); } catch (_) {}
      if (isPerspective() && !rail) { try { c.focus({ preventScroll: true }); } catch (_) {} }
      this._schedule();
    };
    const move = (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (this._drag) {
        const dx = x - this._drag.x0, dy = y - this._drag.y0;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this._drag.moved = true;
        if (this._drag.mode === 'rail') {
          this._seekFromX(x);
        } else if (this._drag.mode === 'orbit' && this._drag.moved) {
          this._cam.yaw = this._drag.yaw0 - dx * ORBIT_SPEED;
          this._cam.pitch = clamp(this._drag.pitch0 + dy * ORBIT_SPEED, PITCH_MIN, PITCH_MAX);
          this._applyCamera();
        } else if (this._drag.mode === 'pan' && this._drag.moved) {
          this._cam.panX = this._drag.panX0 + dx;
          this._cam.panY = this._drag.panY0 + dy;
          this._clampPan();
          this._applyCamera();
        }
      } else if (this._w > 0) {
        this._hoverIdx = this._hitSample(x, y);
      }
      this._schedule();
    };
    const up = (e) => {
      if (this._drag && !this._drag.moved &&
          (this._drag.mode === 'click' || this._drag.mode === 'orbit')) {
        const rect = c.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        const idx = this._hitSample(x, y, 20);
        if (idx >= 0) this._emitSeek(this._prep.samples[idx].t);
      }
      this._drag = null;
      try { if (c.releasePointerCapture) c.releasePointerCapture(e.pointerId); } catch (_) {}
      this._schedule();
    };
    const cancel = () => { this._drag = null; this._schedule(); };
    const leave = () => { this._hoverIdx = -1; this._schedule(); };
    const contextmenu = (e) => { if (isPerspective()) e.preventDefault(); };
    const wheel = (e) => {
      if (!isPerspective() || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      this._cam.zoom = clamp(this._cam.zoom * Math.exp(-e.deltaY * WHEEL_SPEED), ZOOM_MIN, ZOOM_MAX);
      this._applyCamera();
      this._schedule();
    };
    const dblclick = () => { if (isPerspective()) this.resetCamera(); };
    const keydown = (e) => this._handleKey(e);
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', cancel);
    c.addEventListener('pointerleave', leave);
    c.addEventListener('contextmenu', contextmenu);
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('dblclick', dblclick);
    c.addEventListener('keydown', keydown);
    this._unbindInput = () => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', cancel);
      c.removeEventListener('pointerleave', leave);
      c.removeEventListener('contextmenu', contextmenu);
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('dblclick', dblclick);
      c.removeEventListener('keydown', keydown);
    };
  }
  _emitSeek(t) {
    if (!isNum(t)) return;
    this._time = t;
    if (this.onSeek) { try { this.onSeek(t); } catch (_) {} }
    this._schedule();
  }
  _seekFromX(x) {
    const R = this._plotRect;
    if (!R || R.w <= 1 || !this._prep) return;
    const [t0, t1] = this._range;
    const t = t0 + ((x - R.x) / R.w) * (t1 - t0);
    this._emitSeek(clamp(t, t0, t1));
  }
  _hitSample(x, y, radius) {
    const rad = radius || 14;
    if (!this._prep || !this._ptsIdx.length) return -1;
    let best = -1, bd = rad * rad;
    for (let k = 0; k < this._ptsIdx.length; k++) {
      const i = this._ptsIdx[k];
      const dx = this._px[i] - x, dy = this._py[i] - y;
      const d = dx * dx + dy * dy;
      if (d <= bd) { bd = d; best = i; }
    }
    return best;
  }
  /* -- geometry -- */
  _rebuild() {
    this._trailPath = null;
    this._ptsIdx = [];
    this._ptsRun = [];
    this._ptsOfSample = null;
    this._px = null;
    this._py = null;
    this._sceneIdx = [];
    const prep = this._prep;
    this._plotRect = this._computePlotRect(PAD_TRAJ);
    this._syncCameraAttrs();
    if (!prep || !prep.samples.length) return;
    const n = prep.samples.length;
    const [t0, t1] = this._range;
    const R = this._plotRect;
    const idxs = [];
    const xs = [], ys = [], zs = [];
    for (let i = 0; i < n; i++) {
      const s = prep.samples[i];
      if (!isNum(s.t) || s.t < t0 - 1e-9 || s.t > t1 + 1e-9) continue;
      if (!s.valid || !isNum(s.x) || !isNum(s.y) || !isNum(s.z)) continue;
      idxs.push(i); xs.push(s.x); ys.push(s.y); zs.push(s.z);
    }
    let proj, scale, domX, domY, domZ;
    // Catch data has a site frame, not pitch-centred z=0. This is a
    // schematic reference only; no human position is measured.
    const lateral = zs.slice().sort((a, b) => a - b);
    this._contextZ = prep.dataset === 'catches' && lateral.length ? lateral[Math.floor(lateral.length / 2)] : 0;
    const view = this._view;
    if (view === 'top') {
      domX = padDomain(domainOf(xs, [0, 1]), 0.1);
      domZ = padDomain(domainOf(zs, [0, 1]), 0.1);
      const spanX = Math.max(1e-6, domX[1] - domX[0]);
      const spanZ = Math.max(1e-6, domZ[1] - domZ[0]);
      scale = Math.min(R.w / spanX, R.h / spanZ);
      const ox = R.x + R.w / 2 - ((domX[0] + domX[1]) / 2) * scale;
      const oz = R.y + R.h / 2 - ((domZ[0] + domZ[1]) / 2) * scale;
      proj = (x, y, z) => [ox + x * scale, oz + z * scale];
    } else if (view === 'perspective') {
      // Rotation-independent, data-centred scene bounds. The orbit camera
      // projects these with a fixed scale, so framing no longer re-fits every
      // frame as yaw/pitch change. Invalid locations never drive scaling.
      const bx = padDomain(domainOf(xs, [0, 1]), 0.15);
      const by = padDomain(domainOf(ys, [0, 1]), 0.15);
      const bz = padDomain(domainOf(zs, [0, 1]), 0.15);
      const ctxZ = this._contextZ;
      const ctxPts = [
        [0, 0, ctxZ - 0.11], [0, 0, ctxZ + 0.11],
        [0, 0.711, ctxZ - 0.11], [0, 0.711, ctxZ + 0.11],
        [0, 0, ctxZ]
      ];
      for (const p of ctxPts) {
        if (p[0] < bx[0]) bx[0] = p[0]; else if (p[0] > bx[1]) bx[1] = p[0];
        if (p[1] < by[0]) by[0] = p[1]; else if (p[1] > by[1]) by[1] = p[1];
        if (p[2] < bz[0]) bz[0] = p[2]; else if (p[2] > bz[1]) bz[1] = p[2];
      }
      const hx = (bx[1] - bx[0]) / 2, hy = (by[1] - by[0]) / 2, hz = (bz[1] - bz[0]) / 2;
      this._sceneCenter = [(bx[0] + bx[1]) / 2, (by[0] + by[1]) / 2, (bz[0] + bz[1]) / 2];
      this._sceneRadius = Math.max(1e-6, Math.hypot(hx, hy, hz));
      this._perspBaseScale = (Math.min(R.w, R.h) * 0.5 / this._sceneRadius) * 0.9;
      scale = this._perspBaseScale * this._cam.zoom;
      domX = bx; domY = by; domZ = bz;
      proj = (x, y, z) => this._projPersp(x, y, z);
    } else { // side
      domX = padDomain(domainOf(xs, [0, 1]), 0.1);
      domY = domainOf(ys, [0, 1]);
      domY[0] = Math.min(domY[0], 0);
      domY[1] = Math.max(domY[1], 0);
      domY = padDomain(domY, 0.1);
      const spanX = Math.max(1e-6, domX[1] - domX[0]);
      const spanY = Math.max(1e-6, domY[1] - domY[0]);
      scale = Math.min(R.w / spanX, R.h / spanY);
      const ox = R.x + R.w / 2 - ((domX[0] + domX[1]) / 2) * scale;
      const oy = R.y + R.h / 2 + ((domY[0] + domY[1]) / 2) * scale;
      proj = (x, y, z) => [ox + x * scale, oy - y * scale];
    }
    this._proj = proj;
    this._scale = scale;
    this._domX = domX;
    this._domZ = domZ;
    this._domY = domY;
    this._sceneIdx = idxs;
    this._projectGeometry();
    this._refreshScale();
    this._syncCameraAttrs();
  }
  // Re-derive cached screen geometry from the current projection. Called on
  // event/range rebuild and whenever the perspective camera moves. Runs are
  // still broken on invalid samples, original-index jumps and > 50 ms gaps.
  _projectGeometry() {
    const prep = this._prep;
    const proj = this._proj;
    const idxs = this._sceneIdx || [];
    if (!prep || typeof proj !== 'function' || !prep.samples.length) {
      this._trailPath = null;
      this._runs = [];
      return;
    }
    const n = prep.samples.length;
    if (!this._px || this._px.length !== n) {
      this._px = new Float64Array(n);
      this._py = new Float64Array(n);
      this._ptsOfSample = new Int32Array(n);
    }
    this._px.fill(NaN);
    this._py.fill(NaN);
    this._ptsOfSample.fill(-1);
    this._ptsIdx = [];
    this._ptsRun = [];
    const trail = new Path2D();
    const runs = [];
    let run = null;
    let prevT = NaN;
    let prevIndex = -1;
    let connected = false;
    for (let k = 0; k < idxs.length; k++) {
      const i = idxs[k];
      const s = prep.samples[i];
      const dt = connected ? s.t - prevT : Infinity;
      const startNew = !connected || i !== prevIndex + 1 || s.gapBefore || dt > GAP_S || dt < 0;
      const p = proj(s.x, s.y, s.z);
      this._px[i] = p[0];
      this._py[i] = p[1];
      this._ptsOfSample[i] = this._ptsIdx.length;
      this._ptsIdx.push(i);
      if (startNew) {
        run = [i];
        runs.push(run);
        trail.moveTo(p[0], p[1]);
      } else {
        run.push(i);
        trail.lineTo(p[0], p[1]);
      }
      this._ptsRun.push(runs.length - 1);
      connected = true;
      prevT = s.t;
      prevIndex = i;
    }
    this._trailPath = trail;
    this._runs = runs;
  }
  /* -- drawing -- */
  _draw() {
    const ctx = this.ctx, w = this._w, h = this._h;
    if (!w || !h) return;
    this._refreshScale();
    this._drawStage(ctx, w, h);
    const R = this._plotRect || (this._plotRect = this._computePlotRect(PAD_TRAJ));
    this._drawHeader(ctx, w);
    if (!this._prep || !this._prep.samples.length) { this._drawEmpty(ctx, R); return; }
    this._drawGround(ctx, R);
    this._drawTrail(ctx);
    this._drawComet(ctx);
    this._drawContext(ctx);
    this._drawEventMarkers(ctx, R);
    this._drawObservation(ctx, R);
    this._drawRail(ctx, R);
    this._drawScaleBar(ctx, R);
  }
  _drawHeader(ctx, w) {
    const prep = this._prep;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = '700 12px ' + FONT_SANS;
    ctx.fillStyle = C.ink;
    ctx.fillText((prep && prep.title) ? prep.title : 'ARC / Fieldnotes', 14, 20);
    ctx.font = '600 10.5px ' + FONT_MONO;
    ctx.fillStyle = C.inkFaint;
    const ds = prep && prep.dataset === 'lbw' ? 'BAT & PAD' : (prep && prep.dataset ? prep.dataset.toUpperCase() : 'TRACKING');
    ctx.fillText(ds, 14, 31);
    ctx.textAlign = 'right';
    ctx.fillStyle = C.inkSoft;
    const vlabel = this._view === 'side' ? 'Side  x / y' : (this._view === 'top' ? 'Top  x / z' : 'Perspective');
    ctx.fillText(vlabel, w - 16, 20);
    ctx.restore();
  }
  _drawEmpty(ctx, R) {
    ctx.save();
    ctx.fillStyle = C.inkFaint;
    ctx.font = '13px ' + FONT_SANS;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No recorded samples in this window.', R.x + R.w / 2, R.y + R.h / 2);
    ctx.restore();
  }
  _drawGround(ctx, R) {
    const view = this._view;
    if (view === 'top') {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.015)';
      ctx.fillRect(R.x, R.y, R.w, R.h);
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 1;
      for (const xv of niceTicks(this._domX[0], this._domX[1], Math.max(3, Math.round(R.w / 70)))) {
        const a = this._proj(xv, 0, this._domZ[0]);
        const b = this._proj(xv, 0, this._domZ[1]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      for (const zv of niceTicks(this._domZ[0], this._domZ[1], Math.max(3, Math.round(R.h / 60)))) {
        const a = this._proj(this._domX[0], 0, zv);
        const b = this._proj(this._domX[1], 0, zv);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      // axis labels
      ctx.fillStyle = C.inkFaint;
      ctx.font = '9.5px ' + FONT_MONO;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const xv of niceTicks(this._domX[0], this._domX[1], Math.max(3, Math.round(R.w / 70)))) {
        if (Math.abs(xv) < 1e-9) continue;
        const a = this._proj(xv, 0, this._domZ[1]);
        if (a[0] > R.x + 12 && a[0] < R.x + R.w - 12) ctx.fillText(xv.toFixed(1) + 'm', a[0], a[1] + 3);
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const zv of niceTicks(this._domZ[0], this._domZ[1], Math.max(3, Math.round(R.h / 60)))) {
        if (Math.abs(zv) < 1e-9) continue;
        const a = this._proj(this._domX[0], 0, zv);
        if (a[1] > R.y + 10 && a[1] < R.y + R.h - 10) ctx.fillText(zv.toFixed(1) + 'm', R.x - 6, a[1]);
      }
      ctx.restore();
    } else if (view === 'perspective') {
      ctx.save();
      const c0 = this._proj(this._domX[0], 0, this._domZ[0]);
      const c1 = this._proj(this._domX[1], 0, this._domZ[0]);
      const c2 = this._proj(this._domX[1], 0, this._domZ[1]);
      const c3 = this._proj(this._domX[0], 0, this._domZ[1]);
      ctx.beginPath();
      ctx.moveTo(c0[0], c0[1]); ctx.lineTo(c1[0], c1[1]);
      ctx.lineTo(c2[0], c2[1]); ctx.lineTo(c3[0], c3[1]); ctx.closePath();
      ctx.fillStyle = 'rgba(62,201,187,0.045)';
      ctx.fill();
      ctx.strokeStyle = C.ruleStrong;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.strokeStyle = C.rule;
      for (const xv of niceTicks(this._domX[0], this._domX[1], 5)) {
        const a = this._proj(xv, 0, this._domZ[0]);
        const b = this._proj(xv, 0, this._domZ[1]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      for (const zv of niceTicks(this._domZ[0], this._domZ[1], 5)) {
        const a = this._proj(this._domX[0], 0, zv);
        const b = this._proj(this._domX[1], 0, zv);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
      ctx.restore();
    } else { // side
      ctx.save();
      const g = this._proj(0, 0, 0);
      const gy = clamp(g[1], R.y, R.y + R.h);
      ctx.fillStyle = 'rgba(62,201,187,0.05)';
      ctx.fillRect(R.x, gy, R.w, R.y + R.h - gy);
      const stepX = niceStep(this._domX[1] - this._domX[0], Math.max(3, Math.round(R.w / 80)));
      const stepY = niceStep(this._domY[1] - this._domY[0], Math.max(3, Math.round(R.h / 60)));
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 1;
      ctx.font = '9.5px ' + FONT_MONO;
      ctx.fillStyle = C.inkFaint;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const yv of niceTicks(this._domY[0], this._domY[1], Math.max(3, Math.round(R.h / 60)))) {
        const a = this._proj(this._domX[0], yv, 0);
        if (a[1] < R.y || a[1] > R.y + R.h) continue;
        ctx.beginPath(); ctx.moveTo(R.x, a[1]); ctx.lineTo(R.x + R.w, a[1]); ctx.stroke();
        ctx.fillText(fmtValue(yv, stepY) + 'm', R.x - 6, a[1]);
      }
      for (const xv of niceTicks(this._domX[0], this._domX[1], Math.max(3, Math.round(R.w / 80)))) {
        const a = this._proj(xv, 0, 0);
        if (a[0] < R.x || a[0] > R.x + R.w) continue;
        ctx.beginPath(); ctx.moveTo(a[0], R.y); ctx.lineTo(a[0], R.y + R.h); ctx.stroke();
      }
      // ground axis (y = 0)
      ctx.strokeStyle = 'rgba(232,236,236,0.38)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(R.x, gy); ctx.lineTo(R.x + R.w, gy); ctx.stroke();
      ctx.restore();
      // x axis labels beneath plot
      ctx.save();
      ctx.fillStyle = C.inkFaint;
      ctx.font = '9.5px ' + FONT_MONO;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const xv of niceTicks(this._domX[0], this._domX[1], Math.max(3, Math.round(R.w / 80)))) {
        const a = this._proj(xv, 0, 0);
        ctx.fillText(fmtValue(xv, stepX) + 'm', a[0], R.y + R.h + 5);
      }
      ctx.restore();
    }
  }
  _drawTrail(ctx) {
    if (!this._trailPath) return;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(62,201,187,0.30)';
    ctx.lineWidth = 1.6;
    ctx.stroke(this._trailPath);
    ctx.restore();
  }
  _drawComet(ctx) {
    if (!this._prep || !this._ptsIdx.length) return;
    const obs = findObservation(this._prep, this._time);
    if (obs.index < 0) return;
    const pos = this._ptsOfSample[obs.index];
    if (pos < 0 || obs.gap) return;
    const window = 0.45;
    const tHead = this._prep.samples[obs.index].t;
    const pts = [];
    let p = pos;
    pts.push(obs.index);
    while (p > 0 && this._ptsRun[p - 1] === this._ptsRun[p]) {
      const q = p - 1;
      const qi = this._ptsIdx[q];
      if (tHead - this._prep.samples[qi].t > window) break;
      pts.push(qi);
      p = q;
    }
    if (pts.length < 2) return;
    const head = pts[0], tail = pts[pts.length - 1];
    const hx = this._px[head], hy = this._py[head];
    const tx = this._px[tail], ty = this._py[tail];
    const grad = ctx.createLinearGradient(hx, hy, tx, ty);
    grad.addColorStop(0, C.orange);
    grad.addColorStop(0.55, C.teal);
    grad.addColorStop(1, 'rgba(62,201,187,0.05)');
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = grad;
    ctx.shadowColor = 'rgba(62,201,187,0.55)';
    ctx.shadowBlur = 10;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    for (let k = 1; k < pts.length; k++) ctx.lineTo(this._px[pts[k]], this._py[pts[k]]);
    ctx.stroke();
    ctx.restore();
  }
  _drawContext(ctx) {
    const lbw = this._prep && this._prep.dataset === 'lbw';
    if (lbw) this._drawWicket(ctx);
    else this._drawCatcher(ctx);
  }
  _drawWicket(ctx) {
    const proj = this._proj, scale = this._scale || 1;
    const lw = clamp(0.055 * scale, 1.4, 3.5);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(232,236,236,0.62)';
    ctx.lineWidth = lw;
    for (const z of [-0.11, 0, 0.11]) {
      const a = proj(0, 0, z), b = proj(0, 0.711, z);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    }
    const ba = proj(0, 0.735, -0.11), bb = proj(0, 0.735, 0.11);
    ctx.lineWidth = Math.max(1, lw * 0.7);
    ctx.beginPath(); ctx.moveTo(ba[0], ba[1]); ctx.lineTo(bb[0], bb[1]); ctx.stroke();
    const g = proj(0, 0, 0);
    ctx.fillStyle = 'rgba(232,236,236,0.75)';
    ctx.beginPath(); ctx.arc(g[0], g[1], 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    labelBox(ctx, 'stumps  x≈0', g[0] + 6, g[1] + 2, { align: 'left', baseline: 'top', color: C.inkSoft, font: '600 9.5px ' + FONT_SANS, bg: 'rgba(14,20,24,0.7)' });
  }
  _drawCatcher(ctx) {
    const p = this._proj(0, 0, this._contextZ || 0);
    const x = p[0], y = p[1];
    const hpx = clamp(1.0 * (this._scale || 1), 16, 34);
    ctx.save();
    ctx.fillStyle = 'rgba(239,143,78,0.12)';
    ctx.beginPath(); ctx.arc(x, y, Math.max(9, hpx * 0.42), Math.PI, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(239,143,78,0.82)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.arc(x, y - hpx * 0.78, hpx * 0.16, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - hpx * 0.62); ctx.lineTo(x, y - hpx * 0.18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - hpx * 0.3, y - hpx * 0.5); ctx.lineTo(x + hpx * 0.3, y - hpx * 0.5); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y - hpx * 0.18); ctx.lineTo(x - hpx * 0.22, y);
    ctx.moveTo(x, y - hpx * 0.18); ctx.lineTo(x + hpx * 0.22, y);
    ctx.stroke();
    ctx.restore();
    labelBox(ctx, 'catcher  x≈0', x + 7, y + 2, { align: 'left', baseline: 'top', color: C.orange, font: '600 9.5px ' + FONT_SANS, bg: 'rgba(14,20,24,0.7)' });
  }
  _drawEventMarkers(ctx, R) {
    if (!this._prep || !this._prep.markers.length) return;
    const [t0, t1] = this._range;
    const items = [];
    for (const mk of this._prep.markers) {
      if (!isNum(mk.t) || mk.t < t0 - 1e-9 || mk.t > t1 + 1e-9) continue;
      items.push(mk);
    }
    if (!items.length) return;
    items.sort((a, b) => {
      const ai = this._prep.byIdx.get(a.idx), bi = this._prep.byIdx.get(b.idx);
      return (this._px[ai] || 0) - (this._px[bi] || 0);
    });
    const laneEnds = [-1e9, -1e9, -1e9];
    const laneStep = 17;
    for (const mk of items) {
      let i = -1;
      if (isNum(mk.idx) && this._prep.byIdx.has(mk.idx)) i = this._prep.byIdx.get(mk.idx);
      else i = findObservation(this._prep, mk.t).index;
      if (i < 0) continue;
      const px = this._px[i], py = this._py[i];
      if (!isNum(px) || !isNum(py)) continue;
      const col = markerColor(mk.type);
      ctx.save();
      ctx.fillStyle = col;
      ctx.strokeStyle = 'rgba(14,20,24,0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py - 5); ctx.lineTo(px + 5, py); ctx.lineTo(px, py + 5); ctx.lineTo(px - 5, py);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      if (!['release', 'bounce', 'contact'].includes(mk.type)) continue;
      let lane = 0;
      for (; lane < 3; lane++) if (px > laneEnds[lane] + 56) break;
      if (lane >= 3) lane = 2;
      laneEnds[lane] = px;
      const ly = R.y + 12 + lane * laneStep;
      const label = (mk.label && String(mk.label).length <= 18) ? String(mk.label) : String(mk.type || 'event');
      labelBox(ctx, label, px, ly, { align: 'center', baseline: 'top', color: col, font: '600 9.5px ' + FONT_SANS, bg: 'rgba(14,20,24,0.78)', stroke: 'rgba(232,236,236,0.09)' });
    }
  }
  _drawObservation(ctx, R) {
    if (!this._prep) return;
    const [t0, t1] = this._range;
    const obs = findObservation(this._prep, this._time);
    if (obs.index < 0) return;
    const s = this._prep.samples[obs.index];
    if (obs.gap || !s.valid) {
      const kind = obs.gap ? 'no observation' : 'no location';
      const gi = lastValidBefore(this._prep, this._time);
      if (gi >= 0 && isNum(this._px[gi]) && isNum(this._py[gi]) &&
          this._px[gi] >= R.x - 4 && this._px[gi] <= R.x + R.w + 4 &&
          this._py[gi] >= R.y - 4 && this._py[gi] <= R.y + R.h + 4) {
        const g = this._prep.samples[gi];
        const gx = this._px[gi], gy = this._py[gi];
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = C.ghost;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (this._view === 'perspective') {
          ctx.arc(gx, gy, 9, 0, Math.PI * 2);
        } else {
          ctx.arc(gx, gy, 7, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = C.ghost;
        ctx.beginPath(); ctx.arc(gx, gy, 2, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        labelBox(ctx, kind + ' · last ' + fmtSeconds(g.t, 2), gx + 9, gy - 10, {
          align: 'left', baseline: 'bottom', color: C.inkSoft, font: '600 9.5px ' + FONT_SANS,
          bg: 'rgba(14,20,24,0.8)', stroke: 'rgba(232,236,236,0.12)'
        });
      } else {
        labelBox(ctx, kind, R.x + R.w / 2, R.y + 10, { align: 'center', baseline: 'top', color: C.inkSoft, font: '600 10px ' + FONT_SANS });
      }
      return;
    }
    const px = this._px[obs.index], py = this._py[obs.index];
    if (!isNum(px) || !isNum(py)) return;
    const halo = 12;
    const grad = ctx.createRadialGradient(px, py, 1, px, py, halo);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.28, C.teal);
    grad.addColorStop(0.62, 'rgba(62,201,187,0.35)');
    grad.addColorStop(1, 'rgba(62,201,187,0)');
    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(px, py, halo, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // hover readout for a nearby sample
    if (this._hoverIdx >= 0 && this._hoverIdx !== obs.index) {
      const hs = this._prep.samples[this._hoverIdx];
      const hx = this._px[this._hoverIdx], hy = this._py[this._hoverIdx];
      if (isNum(hx) && hs.valid) {
        ctx.save();
        ctx.strokeStyle = 'rgba(232,236,236,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(hx, hy, 5, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
    const text = 't ' + fmtSeconds(s.t, 2) + ' · y ' + fmtMetres(s.y, 2) + ' · idx ' + s.idx;
    labelBox(ctx, text, px, py - 15, { align: 'center', baseline: 'bottom', color: C.ink, font: '600 10px ' + FONT_MONO, bg: 'rgba(14,20,24,0.84)', stroke: 'rgba(232,236,236,0.12)' });
  }
  _drawRail(ctx, R) {
    const [t0, t1] = this._range;
    const y = R.y + R.h + 34;
    ctx.save();
    ctx.strokeStyle = C.ruleStrong;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); ctx.stroke();
    const ticks = niceTicks(t0, t1, Math.max(2, Math.round(R.w / 90)));
    const step = niceStep(Math.max(1e-6, t1 - t0), Math.max(2, Math.round(R.w / 90)));
    ctx.fillStyle = C.inkFaint;
    ctx.font = '9.5px ' + FONT_MONO;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const tv of ticks) {
      const x = this._railX(tv, R);
      ctx.strokeStyle = C.rule;
      ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x, y + 3); ctx.stroke();
      if (x > R.x + 8 && x < R.x + R.w - 8) ctx.fillText(fmtTimeTick(tv, step), x, y + 6);
    }
    const cx = clamp(this._railX(this._time, R), R.x, R.x + R.w);
    const active = findObservation(this._prep, this._time);
    ctx.fillStyle = active.gap ? C.orange : C.teal;
    ctx.beginPath(); ctx.arc(cx, y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(14,20,24,0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
  _railX(t, R) {
    const [t0, t1] = this._range;
    const span = Math.max(1e-9, t1 - t0);
    return R.x + ((t - t0) / span) * R.w;
  }
  _drawScaleBar(ctx, R) {
    if (this._view === 'perspective') {
      labelBox(ctx, 'ground grid = physical metres', R.x + R.w - 6, R.y + R.h - 8, {
        align: 'right', baseline: 'bottom', color: C.inkFaint, font: '600 9.5px ' + FONT_SANS, bg: 'rgba(14,20,24,0.7)'
      });
      return;
    }
    const scale = this._scale || 1;
    const candidates = [0.5, 1, 2, 5, 10];
    let len = candidates[0];
    for (const cnd of candidates) { if (cnd * scale <= Math.min(120, R.w * 0.28)) len = cnd; }
    const px = len * scale;
    const x0 = R.x + 12, y0 = R.y + R.h - 16;
    ctx.save();
    ctx.strokeStyle = C.inkSoft;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x0 + px, y0);
    ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0 + 4);
    ctx.moveTo(x0 + px, y0 - 4); ctx.lineTo(x0 + px, y0 + 4);
    ctx.stroke();
    ctx.fillStyle = C.inkSoft;
    ctx.font = '600 9.5px ' + FONT_MONO;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText((len < 1 ? len.toFixed(1) : String(len)) + ' m', x0 + px + 6, y0 + 4);
    ctx.restore();
  }
}

/* ------------------------------------------------------------ signals */
const SERIES = {
  height: { key: 'y', label: 'height y', unit: 'm', color: C.teal, accel: false, requiresValid: true, fallback: [0, 1] },
  ax: { key: 'ax', label: 'ax', unit: 'raw', color: C.teal, accel: true, fallback: [-1, 1] },
  ay: { key: 'ay', label: 'ay', unit: 'raw', color: C.orange, accel: true, fallback: [-1, 1] },
  az: { key: 'az', label: 'az', unit: 'raw', color: C.violet, accel: true, fallback: [-1, 1] },
  mag: { key: 'mag', label: '|a|', unit: 'raw', color: C.gold, accel: true, fallback: [-1, 1] }
};
function seriesValue(s, key) {
  if (key === 'y') return s.y;
  if (key === 'mag') return sensorMag(s);
  return s[key];
}

class SignalView extends CanvasStage {
  constructor(canvas, onSeek) {
    super(canvas);
    this.onSeek = typeof onSeek === 'function' ? onSeek : null;
    this._prep = null;
    this._userRange = null;
    this._range = [0, 1];
    this._time = 0;
    this._mode = 'overview';
    this._plotRect = null;
    this._rows = [];
    this._gapBands = [];
    this._invalidBands = [];
    this._timeTicks = [];
    this._timeStep = 1;
    this._hoverT = null;
    this._drag = false;
    this._bindInput();
  }
  setEvent(event) {
    this._prep = prepareEvent(event);
    this._userRange = null;
    this._range = resolveRange(null, this._prep);
    this._hoverT = null;
    this._rebuild();
    this._schedule();
  }
  setRange(range) {
    this._userRange = Array.isArray(range) ? range : null;
    this._range = resolveRange(this._userRange, this._prep);
    this._rebuild();
    this._schedule();
  }
  setTime(t, sampleIdx) {
    this._time = isNum(t) ? t : 0;
    if (this._prep) this._prep.selectedSampleIdx = sampleIdx;
    this._schedule();
  }
  setMode(mode) {
    if (mode !== 'overview' && mode !== 'axes') return;
    this._mode = mode;
    this._rebuild();
    this._schedule();
  }
  _bindInput() {
    const c = this.canvas;
    const tAt = (e) => {
      const rect = c.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const R = this._plotRect || this._computePlotRect(PAD_SIG);
      const [t0, t1] = this._range;
      const t = t0 + ((x - R.x) / Math.max(1, R.w)) * (t1 - t0);
      return clamp(t, t0, t1);
    };
    const down = (e) => {
      this._drag = true;
      try { if (c.setPointerCapture) c.setPointerCapture(e.pointerId); } catch (_) {}
      this._emitSeek(tAt(e));
      this._schedule();
    };
    const move = (e) => {
      const t = tAt(e);
      if (this._drag) this._emitSeek(t);
      else this._hoverT = t;
      this._schedule();
    };
    const up = (e) => {
      this._drag = false;
      try { if (c.releasePointerCapture) c.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    const cancel = () => { this._drag = false; this._schedule(); };
    const leave = () => { this._drag = false; this._hoverT = null; this._schedule(); };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', cancel);
    c.addEventListener('pointerleave', leave);
    this._unbindInput = () => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', cancel);
      c.removeEventListener('pointerleave', leave);
    };
  }
  _emitSeek(t) {
    if (!isNum(t)) return;
    this._time = t;
    if (this.onSeek) { try { this.onSeek(t); } catch (_) {} }
    this._schedule();
  }
  _defs() {
    return this._mode === 'axes'
      ? [SERIES.ax, SERIES.ay, SERIES.az, SERIES.mag]
      : [SERIES.height, SERIES.mag];
  }
  _timeToX(t, t0, t1, R) {
    const span = Math.max(1e-9, t1 - t0);
    return R.x + ((t - t0) / span) * R.w;
  }
  _rebuild() {
    this._rows = [];
    this._gapBands = [];
    this._invalidBands = [];
    this._plotRect = this._computePlotRect(PAD_SIG);
    const prep = this._prep;
    const R = this._plotRect;
    const [t0, t1] = this._range;
    this._timeTicks = niceTicks(t0, t1, Math.max(2, Math.round(R.w / 100)));
    this._timeStep = niceStep(Math.max(1e-6, t1 - t0), Math.max(2, Math.round(R.w / 100)));
    if (!prep || !prep.samples.length) return;
    // gap intervals (> 50 ms between recorded sensor samples)
    const gaps = [];
    for (let i = 1; i < prep.samples.length; i++) {
      const s = prep.samples[i];
      if (!s.gapBefore) continue;
      const a = prep.samples[i - 1].t, b = s.t;
      if (!isNum(a) || !isNum(b) || b <= t0 || a >= t1) continue;
      gaps.push([Math.max(a, t0), Math.min(b, t1)]);
    }
    this._gapBands = mergeIntervals(gaps);
    // invalid-location intervals (sensor present, position not trustworthy)
    const inval = [];
    for (let i = 1; i < prep.samples.length; i++) {
      const s = prep.samples[i], p = prep.samples[i - 1];
      if (s.gapBefore || !isNum(s.t) || !isNum(p.t)) continue;
      if (s.t < t0 || p.t > t1) continue;
      if (!s.valid || !p.valid) {
        const a = Math.max(p.t, t0), b = Math.min(s.t, t1);
        if (b - a > 1e-9) inval.push([a, b]);
      }
    }
    this._invalidBands = mergeIntervals(inval);
    const defs = this._defs();
    const nRows = defs.length;
    const rowGap = 10;
    const rowH = Math.max(20, (R.h - rowGap * (nRows - 1)) / nRows);
    for (let r = 0; r < nRows; r++) {
      const def = defs[r];
      const top = R.y + r * (rowH + rowGap);
      const bot = top + rowH;
      const vals = [];
      for (let i = 0; i < prep.samples.length; i++) {
        const s = prep.samples[i];
        if (!isNum(s.t) || s.t < t0 - 1e-9 || s.t > t1 + 1e-9) continue;
        const v = seriesValue(s, def.key);
        if (!isNum(v)) continue;
        if (def.requiresValid && !s.valid) continue;
        vals.push(v);
      }
      const domain = padDomain(domainOf(vals, def.fallback), 0.1);
      const path = new Path2D();
      const clip = new Path2D();
      let prevX = NaN, prevY = NaN, prevI = -1, connected = false;
      for (let i = 0; i < prep.samples.length; i++) {
        const s = prep.samples[i];
        if (!isNum(s.t) || s.t < t0 - 1e-9 || s.t > t1 + 1e-9) { connected = false; prevI = -1; continue; }
        const v = seriesValue(s, def.key);
        const ok = isNum(v) && (!def.requiresValid || s.valid);
        if (!ok) { connected = false; prevI = -1; continue; }
        const x = this._timeToX(s.t, t0, t1, R);
        const y = bot - ((v - domain[0]) / Math.max(1e-9, domain[1] - domain[0])) * (bot - top);
        const prev = prevI >= 0 ? prep.samples[prevI] : null;
        const startNew = !connected || s.gapBefore || (prev && (s.t - prev.t) > GAP_S) || (prev && s.t < prev.t);
        if (startNew) {
          path.moveTo(x, y);
        } else {
          path.lineTo(x, y);
          if (def.accel && prev && (s.clipped || prev.clipped)) {
            clip.moveTo(prevX, prevY);
            clip.lineTo(x, y);
          }
        }
        prevX = x; prevY = y; prevI = i; connected = true;
      }
      this._rows.push({ def, top, bot, domain, path, clip });
    }
  }
  _draw() {
    const ctx = this.ctx, w = this._w, h = this._h;
    if (!w || !h) return;
    this._drawStage(ctx, w, h);
    const R = this._plotRect || (this._plotRect = this._computePlotRect(PAD_SIG));
    this._drawHeader(ctx, R, w);
    if (!this._prep || !this._prep.samples.length || !this._rows.length) {
      ctx.save();
      ctx.fillStyle = C.inkFaint;
      ctx.font = '13px ' + FONT_SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No recorded samples in this window.', R.x + R.w / 2, R.y + R.h / 2);
      ctx.restore();
      return;
    }
    const [t0, t1] = this._range;
    // full-height missing-sensor gap bands
    for (const b of this._gapBands) {
      const xa = this._timeToX(b[0], t0, t1, R);
      const xb = this._timeToX(b[1], t0, t1, R);
      this._fillHatch(ctx, xa, R.y, xb - xa, R.h, 0.28);
    }
    this._drawRows(ctx, R, t0, t1);
    this._drawEventMarkers(ctx, R, t0, t1);
    this._drawCursor(ctx, R, t0, t1);
    this._drawTimeAxis(ctx, R);
    this._drawHover(ctx, R, t0, t1);
  }
  _drawHeader(ctx, R, w) {
    const prep = this._prep;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.font = '700 12px ' + FONT_SANS;
    ctx.fillStyle = C.ink;
    const title = (prep && prep.title) ? prep.title : 'Signals';
    ctx.fillText(this._mode === 'axes' ? title + ' · axes' : title + ' · overview', 14, 20);
    ctx.font = '600 10px ' + FONT_MONO;
    ctx.fillStyle = C.inkFaint;
    const ds = prep && prep.dataset === 'lbw' ? 'BAT & PAD' : (prep && prep.dataset ? prep.dataset.toUpperCase() : 'TRACKING');
    ctx.fillText(ds + '  ·  accel raw ≈ ' + RAW_PER_G + '/g  ·  clips ±2', 14, 31);
    // legend
    ctx.textAlign = 'right';
    const lx = w - 16;
    let cursor = lx;
    const legend = [
      { c: C.orange, t: 'gap > 50 ms' },
      { c: C.steel, t: 'no location' },
      { c: C.red, t: 'clipped' }
    ];
    ctx.font = '600 9.5px ' + FONT_SANS;
    for (let i = legend.length - 1; i >= 0; i--) {
      const item = legend[i];
      ctx.fillStyle = C.inkSoft;
      const tw = ctx.measureText(item.t).width;
      cursor -= tw;
      ctx.fillText(item.t, cursor, 20);
      ctx.fillStyle = item.c;
      cursor -= 13;
      ctx.beginPath(); ctx.arc(cursor, 17, 3.5, 0, Math.PI * 2); ctx.fill();
      cursor -= 10;
    }
    ctx.restore();
  }
  _drawRows(ctx, R, t0, t1) {
    for (const row of this._rows) {
      const def = row.def;
      // row panel separator
      ctx.save();
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(R.x, row.bot + 4.5);
      ctx.lineTo(R.x + R.w, row.bot + 4.5);
      ctx.stroke();
      ctx.restore();
      // horizontal value ticks + labels
      const ticks = niceTicks(row.domain[0], row.domain[1], 3);
      const step = niceStep(Math.max(1e-6, row.domain[1] - row.domain[0]), 3);
      ctx.save();
      ctx.font = '9px ' + FONT_MONO;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const tv of ticks) {
        if (tv < row.domain[0] - 1e-9 || tv > row.domain[1] + 1e-9) continue;
        const y = row.bot - ((tv - row.domain[0]) / Math.max(1e-9, row.domain[1] - row.domain[0])) * (row.bot - row.top);
        ctx.strokeStyle = Math.abs(tv) < 1e-9 ? C.ruleStrong : C.rule;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); ctx.stroke();
        ctx.fillStyle = C.inkFaint;
        ctx.fillText(fmtValue(tv, step), R.x - 6, y);
      }
      ctx.restore();
      // clip rails (accel only)
      if (def.accel) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        for (const rail of [CLIP_HI, CLIP_LO]) {
          if (rail < row.domain[0] || rail > row.domain[1]) continue;
          const y = row.bot - ((rail - row.domain[0]) / Math.max(1e-9, row.domain[1] - row.domain[0])) * (row.bot - row.top);
          ctx.strokeStyle = 'rgba(224,104,91,0.42)';
          ctx.beginPath(); ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      }
      // invalid-location bands only on height row
      if (def.requiresValid) {
        ctx.save();
        ctx.beginPath(); ctx.rect(R.x, row.top, R.w, row.bot - row.top); ctx.clip();
        ctx.fillStyle = C.invalid;
        for (const b of this._invalidBands) {
          const xa = this._timeToX(b[0], t0, t1, R);
          const xb = this._timeToX(b[1], t0, t1, R);
          if (xb <= R.x || xa >= R.x + R.w) continue;
          ctx.fillRect(Math.max(R.x, xa), row.top, Math.min(R.x + R.w, xb) - Math.max(R.x, xa), row.bot - row.top);
        }
        ctx.strokeStyle = C.invalidLine;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(R.x, row.bot - 0.5); ctx.lineTo(R.x + R.w, row.bot - 0.5);
        ctx.stroke();
        ctx.restore();
      }
      // series line
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = def.color;
      ctx.lineWidth = 1.6;
      ctx.stroke(row.path);
      if (def.accel) {
        ctx.strokeStyle = C.red;
        ctx.lineWidth = 2.6;
        ctx.stroke(row.clip);
      }
      ctx.restore();
      // row label + live value
      const unit = def.unit === 'm' ? 'm' : 'raw';
      labelBox(ctx, def.label + '·' + unit, R.x + 4, row.top + 3, {
        align: 'left', baseline: 'top', color: def.color, font: '700 9.5px ' + FONT_SANS,
        bg: 'rgba(14,20,24,0.72)'
      });
      ctx.save();
      // current sample dot
      const obs = findObservation(this._prep, this._time);
      if (obs.index >= 0 && !obs.gap) {
        const s = this._prep.samples[obs.index];
        const v = seriesValue(s, def.key);
        const ok = isNum(v) && (!def.requiresValid || s.valid);
        if (ok) {
          const x = this._timeToX(s.t, t0, t1, R);
          const y = row.bot - ((v - row.domain[0]) / Math.max(1e-9, row.domain[1] - row.domain[0])) * (row.bot - row.top);
          if (x >= R.x - 1 && x <= R.x + R.w + 1) {
            ctx.fillStyle = def.color;
            ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(14,20,24,0.9)';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.font = '600 10px ' + FONT_MONO;
          ctx.fillStyle = def.color;
          ctx.fillText(fmtValue(v, step), R.x + R.w - 4, row.top + 3);
        }
      }
      ctx.restore();
    }
  }
  _drawEventMarkers(ctx, R, t0, t1) {
    if (!this._prep || !this._prep.markers.length) return;
    const items = [];
    for (const mk of this._prep.markers) {
      if (!isNum(mk.t) || mk.t < t0 - 1e-9 || mk.t > t1 + 1e-9) continue;
      items.push(mk);
    }
    // reference line at t = 0
    if (0 > t0 && 0 < t1) {
      const x = this._timeToX(0, t0, t1, R);
      ctx.save();
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = 'rgba(232,236,236,0.3)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, R.y); ctx.lineTo(x, R.y + R.h); ctx.stroke();
      ctx.restore();
      const ref = this._prep.reference;
      labelBox(ctx, 'ref ' + ((ref && ref.label) ? ref.label : 'release'), x, R.y + R.h - 4, {
        align: 'center', baseline: 'bottom', color: C.inkSoft, font: '600 9.5px ' + FONT_SANS, bg: 'rgba(14,20,24,0.75)'
      });
    }
    if (!items.length) return;
    items.sort((a, b) => a.t - b.t);
    const laneEnds = [-1e9, -1e9, -1e9];
    for (const mk of items) {
      const x = this._timeToX(mk.t, t0, t1, R);
      const col = markerColor(mk.type);
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, R.y); ctx.lineTo(x, R.y + R.h); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, R.y, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      let lane = 0;
      for (; lane < 3; lane++) if (x > laneEnds[lane] + 42) break;
      if (lane >= 3) lane = 2;
      laneEnds[lane] = x;
      const label = (mk.label && String(mk.label).length <= 16) ? String(mk.label) : String(mk.type || 'event');
      labelBox(ctx, label, x, R.y + 4 + lane * 13, {
        align: 'center', baseline: 'top', color: col, font: '600 9.5px ' + FONT_SANS,
        bg: 'rgba(14,20,24,0.8)', stroke: 'rgba(232,236,236,0.08)'
      });
    }
  }
  _drawCursor(ctx, R, t0, t1) {
    const obs = findObservation(this._prep, this._time);
    const x = this._timeToX(this._time, t0, t1, R);
    if (x < R.x - 1 || x > R.x + R.w + 1) return;
    ctx.save();
    ctx.strokeStyle = obs.gap ? C.orange : C.teal;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x, R.y); ctx.lineTo(x, R.y + R.h); ctx.stroke();
    ctx.restore();
    const txt = (obs.gap ? 'no observation · ' : '') + fmtSeconds(this._time, 3);
    const at = clamp(x, R.x + 30, R.x + R.w - 30);
    labelBox(ctx, txt, at, R.y + R.h - 2, {
      align: 'center', baseline: 'bottom', color: obs.gap ? C.orange : C.ink,
      font: '600 10px ' + FONT_MONO, bg: 'rgba(14,20,24,0.86)', stroke: 'rgba(232,236,236,0.12)'
    });
  }
  _drawTimeAxis(ctx, R) {
    const y = R.y + R.h;
    ctx.save();
    ctx.strokeStyle = C.ruleStrong;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(R.x, y); ctx.lineTo(R.x + R.w, y); ctx.stroke();
    ctx.font = '9px ' + FONT_MONO;
    ctx.fillStyle = C.inkFaint;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lastX = -1e9;
    for (const tv of this._timeTicks) {
      const x = this._timeToX(tv, this._range[0], this._range[1], R);
      if (x < R.x - 1 || x > R.x + R.w + 1) continue;
      if (x - lastX < 42) continue;
      lastX = x;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 3); ctx.stroke();
      ctx.fillText(fmtTimeTick(tv, this._timeStep), x, y + 6);
    }
    ctx.restore();
  }
  _drawHover(ctx, R, t0, t1) {
    if (!isNum(this._hoverT) || this._drag) return;
    const x = this._timeToX(this._hoverT, t0, t1, R);
    if (x < R.x || x > R.x + R.w) return;
    const obs = findObservation(this._prep, this._hoverT);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(232,236,236,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, R.y); ctx.lineTo(x, R.y + R.h); ctx.stroke();
    ctx.restore();
    if (obs.index < 0) return;
    const s = this._prep.samples[obs.index];
    const lines = ['t ' + fmtSeconds(s.t, 3)];
    for (const row of this._rows) {
      const v = seriesValue(s, row.def.key);
      if (!isNum(v)) { lines.push(row.def.label + ' —'); continue; }
      if (row.def.requiresValid && !s.valid) { lines.push(row.def.label + ' no location'); continue; }
      lines.push(row.def.label + ' ' + fmtValue(v, niceStep(row.domain[1] - row.domain[0], 3)) + (row.def.unit === 'm' ? ' m' : ''));
    }
    const boxW = 132;
    const boxH = 14 + lines.length * 12;
    const bx = clamp(x + 10, R.x + 4, R.x + R.w - boxW - 4);
    const by = R.y + 6;
    ctx.save();
    roundRectPath(ctx, bx, by, boxW, boxH, 5);
    ctx.fillStyle = 'rgba(14,20,24,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232,236,236,0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = '600 9.5px ' + FONT_MONO;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let i = 0; i < lines.length; i++) {
      ctx.fillStyle = i === 0 ? C.ink : C.inkSoft;
      ctx.fillText(lines[i], bx + 8, by + 6 + i * 12);
    }
    ctx.restore();
  }
}

function markerColor(type) {
  switch (type) {
    case 'release':
    case 'throw': return C.teal;
    case 'bounce':
    case 'bounce_after': return C.orange;
    case 'contact': return C.red;
    case 'hit_net':
    case 'post_hit_net': return C.steel;
    case 'hit_wicket':
    case 'post_hit_wicket': return C.gold;
    default: return C.inkSoft;
  }
}

/* ------------------------------------------------------------- factories */
export function createTrajectory(canvas, onSeek) {
  const view = new TrajectoryView(canvas, onSeek);
  return {
    setEvent: (event) => view.setEvent(event),
    setRange: (range) => view.setRange(range),
    setTime: (t, sampleIdx) => view.setTime(t, sampleIdx),
    setView: (v) => view.setView(v),
    resetCamera: () => view.resetCamera(),
    resize: () => view.resize(),
    destroy: () => view.destroy()
  };
}
export function createSignals(canvas, onSeek) {
  const view = new SignalView(canvas, onSeek);
  return {
    setEvent: (event) => view.setEvent(event),
    setRange: (range) => view.setRange(range),
    setTime: (t, sampleIdx) => view.setTime(t, sampleIdx),
    setMode: (mode) => view.setMode(mode),
    resize: () => view.resize(),
    destroy: () => view.destroy()
  };
}

export default { createTrajectory, createSignals };

/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.
   after contact ~ what does the ball do, in position, after the contact near the batter?
   prints one row per delivery, then medians and quartiles by session type, and again inside one band of
   bowling speed (45 to 56 mph). the numbers in the top README come from here.   run: node bench/tools/after_contact.cjs
   raw rows only for the measures; session type, coach notes, tracker marks and clip sound are printed beside
   them as context, never used to compute anything. */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const at = (p) => path.join(ROOT, p);
global.window = global;
require(at('needle/data/raw.js'));
require(at('needle/js/rows.js'));
require(at('bench/js/read.js'));
require(at('bench/data/others.js'));
require(at('bench/js/others.js'));
const N = window.NEEDLE, B = window.BENCH;
const list = window.ARC_RAW.deliveries.map(N.prep);
B.readAll(list);

const MPH = 2.23694, DEG = 180 / Math.PI, NEAR = 2.6;
const med = (xs) => { const s = xs.filter((v) => v != null && isFinite(v)).sort((a, b) => a - b); if (!s.length) return null; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const q = (xs, p) => { const s = xs.filter((v) => v != null && isFinite(v)).sort((a, b) => a - b); if (!s.length) return null; const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
const f = (v, n = 1) => (v == null || !isFinite(v) ? '   ·' : v.toFixed(n));

function fit(d, i0, i1) {          // least squares of position on the slot clock; returns velocity and the line
  const m = i1 - i0 + 1; if (m < 6) return null;
  let st = 0, sx = 0, sy = 0, sz = 0;
  for (let k = i0; k <= i1; k++) { st += d.slot[k]; sx += d.x[k]; sy += d.y[k]; sz += d.z[k]; }
  const tm = st / m, xm = sx / m, ym = sy / m, zm = sz / m;
  let uu = 0, ux = 0, uy = 0, uz = 0;
  for (let k = i0; k <= i1; k++) { const u = d.slot[k] - tm; uu += u * u; ux += u * d.x[k]; uy += u * d.y[k]; uz += u * d.z[k]; }
  if (!(uu > 0)) return null;
  const v = [ux / uu / 0.005, uy / uu / 0.005, uz / uu / 0.005];
  let ss = 0;
  for (let k = i0; k <= i1; k++) { const u = (d.slot[k] - tm) * 0.005; ss += (d.x[k] - xm - v[0] * u) ** 2 + (d.y[k] - ym - v[1] * u) ** 2 + (d.z[k] - zm - v[2] * u) ** 2; }
  return { v, speed: Math.hypot(...v), rms: Math.sqrt(ss / m), rows: m, at: (s) => { const u = (s - tm) * 0.005; return [xm + v[0] * u, ym + v[1] * u, zm + v[2] * u]; } };
}
function nearJump(d) { const R = d.read; if (R.first < 0) return null; for (let i = R.first; i < R.jumps.length; i++) if (R.jumps[i].place.x <= NEAR) return R.jumps[i]; return null; }
function rowsIn(d, s0, s1) { const a = N.rowFrom(d, s0), b = N.rowAt(d, s1); return d.slot[a] >= s0 && d.slot[b] <= s1 && b >= a ? [a, b] : null; }
function medPos(d, a, b) { const xs = [], ys = [], zs = []; for (let k = a; k <= b; k++) { xs.push(d.x[k]); ys.push(d.y[k]); zs.push(d.z[k]); } return [med(xs), med(ys), med(zs)]; }

const out = [];
for (const d of list) {
  const R = d.read, C = nearJump(d);
  const row = { id: d.id, session: d.session, note: d.note || '', mph: d.speed };
  out.push(row);
  if (!C) { row.none = true; continue; }
  const t0 = d.slot[C.k0 + 1];
  row.no = C.no; row.when = C.when; row.inside = C.inside; row.ms = C.ms;
  row.x = C.place.x; row.y = C.place.y; row.z = C.place.z;
  row.tracker = B.others.nameFor(d, C).join('+');
  // every jump that starts within 120 ms of this one: the contact episode
  const ep = R.jumps.filter((J) => d.slot[J.k0 + 1] >= t0 && d.slot[J.k0 + 1] <= t0 + 24);
  row.njumps = ep.length;
  row.epMs = (d.slot[ep[ep.length - 1].k1] - d.slot[C.k0]) * 5;
  row.gaps = ep.slice(1).map((J, i) => (d.slot[J.k0] - d.slot[ep[i].k1]) * 5).join(',');
  row.peak = Math.max(...ep.map((J) => J.peak));
  row.wallRows = ep.reduce((s, J) => s + J.wallRows, 0);
  let heard = null;
  for (const J of ep) { const h = B.others.heard(d, J); if (h && (!heard || h.level > heard.level)) heard = h; }
  const snd = B.others.sound(d);
  row.clip = snd ? (snd.has_clip ? 1 : 0) : 0;
  row.heard = heard ? heard.level : null; row.hz = heard ? heard.hz : null;
  // in: the hold before the contact jump
  const hb = C.holdBefore >= 0 ? R.holds[C.holdBefore] : null;
  const fin = hb ? fit(d, Math.max(hb.k0, hb.k1 - 19), hb.k1) : null;
  // out: every row from 60 to 260 ms after the contact starts, whatever the reading does
  const w = rowsIn(d, t0 + 12, t0 + 52);
  const fout = w ? fit(d, w[0], w[1]) : null;
  row.vin = fin ? fin.speed : null; row.vout = fout ? fout.speed : null;
  row.kept = fin && fout ? fout.speed / fin.speed : null;
  row.outRows = fout ? fout.rows : 0; row.outRms = fout ? fout.rms : null;
  if (fin && fout) {
    const a = fin.v, b = fout.v;
    row.deflect = Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (fin.speed * fout.speed)))) * DEG;
    row.vxOut = b[0]; row.vyOut = b[1]; row.vzOut = b[2]; row.vxIn = a[0]; row.vyIn = a[1]; row.vzIn = a[2];
  }
  // carry: straight distance from where the ball was at the contact to where it is 200 ms later
  const p0 = fin ? fin.at(t0) : [d.x[C.k0], d.y[C.k0], d.z[C.k0]];
  const w2 = rowsIn(d, t0 + 38, t0 + 42);
  if (w2) { const p = medPos(d, w2[0], w2[1]); row.carry = Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]); row.dx = p[0] - p0[0]; row.dy = p[1] - p0[1]; row.dz = p[2] - p0[2]; }
  row.sizeB = C.sizeBefore / 0.125; row.sizeA = ep[ep.length - 1].sizeAfter / 0.125; row.turn = C.turn;
}

const pad = (s, n) => String(s).padStart(n);
console.log('  id ses    mph note          J  when  in  ms  nJ gaps      x     y     z   vin  vout kept  defl carry    dx    dy    dz  peak wallR  g_b  g_a  heard    hz tracker');
for (const r of out) {
  if (r.none) { console.log(pad(r.id, 4), r.session.padEnd(6), f(r.mph).padStart(5), 'no jump near the batter'); continue; }
  console.log(pad(r.id, 4), r.session.padEnd(6), f(r.mph).padStart(5), r.note.padEnd(12).slice(0, 12), pad(r.no, 2), pad(r.when, 5), pad(r.inside, 3), pad(r.ms, 3), pad(r.njumps, 3), String(r.gaps).padEnd(6).slice(0, 6),
    f(r.x, 2).padStart(5), f(r.y, 2).padStart(5), f(r.z, 2).padStart(5), f(r.vin * MPH).padStart(5), f(r.vout * MPH).padStart(5), f(r.kept, 2).padStart(4), f(r.deflect, 0).padStart(5), f(r.carry, 2).padStart(5),
    f(r.dx, 2).padStart(5), f(r.dy, 2).padStart(5), f(r.dz, 2).padStart(5), f(r.peak, 2).padStart(5), pad(r.wallRows, 5), f(r.sizeB).padStart(4), f(r.sizeA).padStart(4), f(r.heard, 0).padStart(6), f(r.hz, 0).padStart(5), r.tracker);
}

function summary(name, rows) {
  const g = (k) => rows.map((r) => r[k]);
  console.log(`\n${name}: n ${rows.length}`);
  for (const [k, label, mul, n] of [['mph', 'recorded speed mph', 1, 1], ['vin', 'speed in mph (fitted)', MPH, 1], ['vout', 'speed out mph, 60-260 ms', MPH, 1], ['kept', 'speed kept', 1, 2], ['deflect', 'deflection deg', 1, 0],
    ['carry', 'carry in 200 ms, m', 1, 2], ['dx', 'dx in 200 ms (+ = back up the pitch)', 1, 2], ['dy', 'dy in 200 ms', 1, 2], ['dz', 'dz in 200 ms', 1, 2], ['inside', 'rows inside the contact jump', 1, 0], ['njumps', 'jumps within 120 ms', 1, 0], ['epMs', 'episode length ms', 1, 0],
    ['peak', 'biggest step', 1, 2], ['wallRows', 'rows on a wall', 1, 0], ['y', 'height at contact m', 1, 2], ['x', 'x at contact m', 1, 2], ['sizeB', 'size before g', 1, 1], ['sizeA', 'size after g', 1, 1], ['turn', 'swing deg', 1, 0]]) {
    const v = g(k).map((x) => (x == null ? null : x * mul));
    console.log('  ' + label.padEnd(40), 'q1', f(q(v, 0.25), n).padStart(6), 'med', f(med(v), n).padStart(6), 'q3', f(q(v, 0.75), n).padStart(6), ' n', v.filter((x) => x != null && isFinite(x)).length);
  }
}
const have = out.filter((r) => !r.none);
summary('pad sessions', have.filter((r) => r.session === 'pad'));
summary('batpad session', have.filter((r) => r.session === 'batpad'));
// the same split, inside one speed band, to take the faster bowling out of it
const band = have.filter((r) => r.mph >= 45 && r.mph <= 56);
summary('pad sessions, 45-56 mph', band.filter((r) => r.session === 'pad'));
summary('batpad session, 45-56 mph', band.filter((r) => r.session === 'batpad'));
// by clip sound (another reader; clip clocks unverified): a sharp sound within 15 ms of the episode or not, clips only
const clips = have.filter((r) => r.clip);
summary('clip has a sharp sound at the contact (level >= 20)', clips.filter((r) => r.heard != null && r.heard >= 20));
summary('clip has no sharp sound at the contact', clips.filter((r) => r.heard == null || r.heard < 20));
console.log('\nagreement of the position-only choice with the tracker contact:', have.filter((r) => /contact/.test(r.tracker)).length, 'of', have.length, 'chosen;', out.filter((r) => r.none).length, 'with none');

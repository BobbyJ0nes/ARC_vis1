/* written by Claude (Opus 5.5) as a worker for Claude (Fable 5.2), in session with Bobby, 10.12.26. not Bobby's code. */
/* read.test ~ checks bench's reading (js/read.js) and the other readers' layer (js/others.js) in node.
   loads the needle rows and weave's signal.js the way the pages do (classic scripts writing to window),
   then prints one PASS / FAIL / NOTE line per check. exits non-zero on any FAIL.
   run from anywhere: node bench/tests/read.test.cjs */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const at = (p) => path.join(ROOT, p);

global.window = global;
require(at('needle/data/raw.js'));
require(at('needle/js/rows.js'));
require(at('bench/js/read.js'));
require(at('bench/js/others.js'));

const N = window.NEEDLE, B = window.BENCH;
let failed = 0;
function line(ok, name, detail) {
  if (ok === false) failed++;
  console.log(`${ok === null ? 'NOTE' : ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}
const near = (v, want, tol) => v != null && Math.abs(v - want) <= tol;
const f = (v, n = 2) => (v == null ? 'null' : (+v).toFixed(n));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/* 0. others is empty, not broken, before its data loads */
{
  const d = N.prep(window.ARC_RAW.deliveries[0]);
  B.read(d);
  const J = d.read.jumps[0];
  const empty = !B.others.loaded() && B.others.tracker(d).length === 0 && B.others.sound(d) === null &&
    B.others.nameFor(d, J).length === 0 && B.others.heard(d, J) === null;
  line(empty, 'others without data', `loaded ${B.others.loaded()}, tracker [], sound null, nameFor [], heard null`);
}

/* prepare and read all 68 */
const list = window.ARC_RAW.deliveries.map(N.prep);
B.readAll(list);   // warm up once, then time a fresh pass
const t0 = process.hrtime.bigint();
B.readAll(list);
const readMs = Number(process.hrtime.bigint() - t0) / 1e6;
const rows = list.reduce((s, d) => s + d.n, 0);
line(readMs < 100, 'readAll speed', `${list.length} deliveries, ${rows} rows read in ${readMs.toFixed(1)} ms`);
const byId = new Map(list.map((d) => [d.id, d]));

/* 1. jumps equal weave's seams, row for row. weave is an earlier page, kept in the private workshop and not in
      the repository: where it is not present, the count alone is checked. */
if (!require('fs').existsSync(at('analysis/weave/data/weave-data.js'))) {
  let total = 0;
  for (const d of list) total += d.read.jumps.length;
  line(total === 914 && list.length === 68, 'jumps counted', `${list.length} deliveries, ${total} jumps at calm ${B.rule.calm} brk ${B.rule.brk} (weave is not here to compare seam by seam)`);
} else {
  require(at('analysis/weave/data/weave-data.js'));
  require(at('analysis/weave/js/signal.js'));
  const ARC = window.ARC;
  let total = 0, weaveTotal = 0;
  const differ = [];
  for (const raw of window.ARC_WEAVE.deliveries) {
    const w = ARC.prep(raw);
    ARC.read(w);
    const mine = byId.get(w.id).read.jumps;
    weaveTotal += w.seams.length; total += mine.length;
    const same = mine.length === w.seams.length && mine.every((J, i) => J.k0 === w.seams[i].k0 && J.k1 === w.seams[i].k1);
    if (!same) differ.push(w.id);
  }
  line(differ.length === 0 && total === 914 && weaveTotal === 914 && window.ARC_WEAVE.deliveries.length === 68,
    'jumps = weave seams', `${window.ARC_WEAVE.deliveries.length} deliveries, bench ${total} jumps, weave ${weaveTotal} seams at calm ${B.rule.calm} brk ${B.rule.brk}; differ in [${differ.join(', ')}]`);
}

/* 2. delivery 38, coach's note 'bat then pad' */
{
  const d = byId.get(38), R = d.read, j1 = R.jumps[R.first], j2 = R.jumps[R.first + 1];
  const ok1 = j1 && j1.no === 1 && j1.inside === 0 && near(j1.turn, 38, 2) && near(j1.sizeBefore, 1.30, 0.03) && near(j1.sizeAfter, 2.04, 0.03);
  line(!!ok1, 'delivery 38 jump 1', `no ${j1 && j1.no}, inside ${j1 && j1.inside}, turn ${f(j1 && j1.turn, 1)} deg, size ${f(j1 && j1.sizeBefore)} to ${f(j1 && j1.sizeAfter)}, when ${j1 && j1.when} ms`);
  const ok2 = j2 && j2.no === 2 && j1.gapNext >= 80 && j1.gapNext <= 100 && j2.inside === 4 && near(j2.turn, 93, 3) && near(j2.sizeAfter, 0.46, 0.03);
  line(!!ok2, 'delivery 38 jump 2', `gap after jump 1 ${j1 && j1.gapNext} ms, inside ${j2 && j2.inside}, turn ${f(j2 && j2.turn, 1)} deg, size ${f(j2 && j2.sizeBefore)} to ${f(j2 && j2.sizeAfter)}`);
}

/* 3. jump 1 starts exactly at needle's zero */
{
  let zero = 0;
  const other = [];
  for (const d of list) {
    const J = d.read.jumps[d.read.first];
    if (J && J.when === 0) zero++; else other.push(`${d.id}:${J ? J.when + 'ms' : 'no jump 1'}`);
  }
  line(zero >= list.length - 5, 'jump 1 when = 0', `${zero} of ${list.length}; exceptions [${other.join(', ')}]`);
}

/* 4. speed sanity: fitted speed before jump 1 against the recorded speed (a report) */
{
  const ratios = [], missing = [];
  let within = 0;
  for (const d of list) {
    const J = d.read.jumps[d.read.first];
    if (!J || J.speedBefore == null || !(d.speed > 0)) { missing.push(d.id); continue; }
    const r = (J.speedBefore * 2.23694) / d.speed;
    ratios.push(r);
    if (Math.abs(r - 1) <= 0.2) within++;
  }
  const m = median(ratios);
  line(m >= 0.6 && m <= 1.2 ? null : false, 'speed before jump 1 vs recorded mph',
    `median ratio ${f(m, 3)} (range ${f(Math.min(...ratios), 2)} to ${f(Math.max(...ratios), 2)}), ${within} of ${list.length} within 20 percent; no fit [${missing.join(', ')}]`);
}

/* 5. one flight hold each, and d.read.flight points at it */
{
  const bad = [];
  let holds = 0;
  for (const d of list) {
    const H = d.read.holds, flights = H.filter((h) => h.isFlight);
    holds += H.length;
    if (flights.length !== 1 || d.read.flight < 0 || H[d.read.flight] !== flights[0] || flights[0].name !== 'flight') bad.push(d.id);
  }
  line(bad.length === 0, 'one flight hold', `${list.length - bad.length} of ${list.length} deliveries (${holds} holds in all); bad [${bad.join(', ')}]`);
}

/* 5b. every field of the contract is there, and partAt finds each part */
{
  const jumpKeys = ['i', 'no', 'k0', 'k1', 'inside', 'ms', 'when', 'peak', 'path', 'torn', 'wallAxes', 'wallRows', 'top', 'before', 'after',
    'sizeBefore', 'sizeAfter', 'kept', 'turn', 'place', 'speedBefore', 'speedAfter', 'keptSpeed', 'deflect', 'gapNext'];
  const holdKeys = ['i', 'k0', 'k1', 'rows', 'ms', 'vec', 'size', 'drift', 'isFlight', 'name'];
  const missing = new Set();
  let partMiss = 0, names = new Set();
  for (const d of list) {
    for (const J of d.read.jumps) {
      for (const k of jumpKeys) if (!(k in J)) missing.add('jump.' + k);
      const p = B.partAt(d, J.k1);
      if (p.kind !== 'jump' || p.i !== J.i) partMiss++;
    }
    for (const h of d.read.holds) {
      for (const k of holdKeys) if (!(k in h)) missing.add('hold.' + k);
      const p = B.partAt(d, h.k1);
      if (p.kind !== 'hold' || p.i !== h.i) partMiss++;
      names.add(h.name.replace(/-?\d+$/, 'n'));
    }
  }
  line(missing.size === 0 && partMiss === 0, 'contract fields and partAt', `missing [${[...missing].join(', ')}], partAt misses ${partMiss}, hold names seen [${[...names].join(', ')}]`);
}

/* 6. others: tracker marks, contact names a jump, clip onsets */
{
  require(at('bench/data/others.js'));
  let withMarks = 0, withContact = 0, named = 0, onsets = 0, clips = 0, heardJ1 = 0, heardContact = 0;
  const unnamed = [];
  for (const d of list) {
    const marks = B.others.tracker(d);
    if (marks.length) withMarks++;
    if (marks.some((m) => m.type === 'contact')) {
      withContact++;
      if (d.read.jumps.some((J) => B.others.nameFor(d, J).includes('contact'))) named++; else unnamed.push(d.id);
    }
    const s = B.others.sound(d);
    if (s && s.has_clip) clips++;
    if (s && s.onsets.length) onsets++;
    if (B.others.heard(d, d.read.jumps[d.read.first])) heardJ1++;
    if (d.read.jumps.some((J) => B.others.nameFor(d, J).includes('contact') && B.others.heard(d, J))) heardContact++;
  }
  line(withMarks === 68 && withContact === 64 && named === 64, 'others: tracker',
    `marks for ${withMarks} deliveries; ${named} of ${withContact} with a tracker contact have a jump it names 'contact'; not named [${unnamed.join(', ')}]`);
  line(onsets > 0 ? null : false, 'others: clip sound', `${clips} deliveries have a clip with sound, ${onsets} carry onsets; an onset within 15 ms of jump 1 in ${heardJ1}, of the jump the tracker calls contact in ${heardContact} (clip clocks unverified)`);
}

/* 7. the rule moves the reading */
{
  const count = () => list.reduce((s, d) => s + d.read.jumps.length, 0);
  const at30 = count();
  B.rule.brk = 0.60; B.readAll(list);
  const at60 = count();
  B.rule.brk = 0.30; B.readAll(list);
  line(at60 < at30 && count() === at30, 'rule changes the reading', `brk 0.30: ${at30} jumps, brk 0.60: ${at60} jumps, back at 0.30: ${count()}`);
}

/* 8. rangeStats over delivery 38's flight hold */
{
  const d = byId.get(38), h = d.read.holds[d.read.flight], j1 = d.read.jumps[d.read.first];
  const s = B.rangeStats(d, h.k0, h.k1);
  const ok = s.rows === h.rows && s.speed != null && j1.speedBefore != null && Math.abs(s.speed / j1.speedBefore - 1) <= 0.2;
  line(ok, 'rangeStats on 38 flight', `rows ${s.rows} (hold ${h.rows}), ${s.ms} ms, speed ${f(s.speed)} m/s vs jump 1 speedBefore ${f(j1.speedBefore)} m/s, travel ${f(s.travel)} m, lost ${s.lost} slots`);
}

console.log(failed ? `${failed} FAILED` : 'all checks passed');
process.exit(failed ? 1 : 0);

#!/usr/bin/env node
/* written by Claude (Fable 5.2) in session with Bobby, 11.12.26. not Bobby's code.
   after tools/rc-bridge.mjs in ANIMA.interact-rc (Claude, 10.11.26), which found this route.

   bridge ~ carries the DJI RC (RM330) into a page on this laptop.

     RM330 on the same wifi (TCP 40007)
       -> dji-rc-joystick.exe events        one line of JSON per frame the controller sends
       -> this file                         re-serves each frame as a Server-Sent Event
       -> http://127.0.0.1:5198/events      read by rc.js in the page

   node built-ins only. listens on this laptop alone (127.0.0.1). it reads the controller; it sends it nothing
   but what the CLI itself sends to keep the link open.

   it is also the one local server for the whole project: http://127.0.0.1:5198/ is the overview, and
   /needle/ /bench/ /pitch/ /rc/ are the pages, read-only. with no controller, or no CLI, it still serves them.

     node rc/bridge.mjs                  the controller at its last known address
     node rc/bridge.mjs --ip 172.20.10.3 another address
     node rc/bridge.mjs --ip auto        let the CLI look for it on the local network
     node rc/bridge.mjs --plain          the CLI's own defaults (no --handshake, one connection)
     node rc/bridge.mjs --replay f.ndjson [--once]   no controller: play back a recorded stream
     node rc/bridge.mjs --no-controller  the pages only: the controller is left alone

   anything else on the command line is handed to the CLI (for example --handshake).
   RC_BRIDGE_PORT changes the local port; DJI_RC_BIN or --bin points at another copy of the CLI. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.RC_BRIDGE_PORT || 5198);
const LAST_IP = '172.20.10.2';            // the RC's address on the phone hotspot, 10.11.26 and again 11.12.26. DHCP: it can change
const KNOWN_SHA = '09b1a394a657dacc5fd994770805afbca5e301acb4d78b384bf80e6b3ebe5ba7';   // the CLI recorded in ANIMA's DJI-RC-JOYSTICK.md
const SEEN_FILE = join(HERE, 'seen.json');
/* what is handed out, read-only, and nothing else in the repository: the four pieces from their own folders,
   and everything else from docs/ (the overview's published copy, with its events and clips). */
const REPO = resolve(HERE, '..');
const PIECES = ['needle', 'bench', 'pitch', 'rc'];
const SITE = join(REPO, 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const argv = process.argv.slice(2);
function take(name, flag) {
  const i = argv.indexOf(name);
  if (i < 0) return null;
  if (flag) { argv.splice(i, 1); return true; }
  const v = argv[i + 1]; argv.splice(i, 2); return v;
}
const replay = take('--replay'), once = take('--once', true), binArg = take('--bin'), plain = take('--plain', true), pagesOnly = take('--no-controller', true);
/* the RM330 closes each connection after about a tenth of a second and now and then accepts one and says nothing,
   which the CLI only gives up on after a full second. measured 11.12.26, 24 s each: answering the controller's
   polls (--handshake) reconnects in 10 ms where the default takes 105, and a second overlapping link covers the
   silent ones: worst gap 0.4 to 0.7 s where one link alone froze for 1.0 s. neither changes the frame rate:
   the controller sends its sticks about 9 times a second even on a link that stays open. --plain turns both off. */
if (!plain) {
  if (!argv.includes('--handshake')) argv.push('--handshake');
  if (!argv.includes('--connections')) argv.push('--connections', '2');
}
const ipArg = take('--ip') || LAST_IP;
const say = (...a) => console.error('rc-bridge:', ...a);

/* ---------------------------------------------------------------- what the controller has been seen to do
   kept in seen.json so the unknowns (which way a dial counts, what a button is called, how many frames a
   second arrive while a stick moves) can be read off after the first real use, not guessed. */
const seen = { since: new Date().toISOString(), frames: 0, axes: {}, wheelValues: { left_wheel: [], right_wheel: [] }, modes: [], buttons: [],
  shortestPressMs: null, moving: { frames: 0, seconds: 0, hz: null }, idle: { frames: 0, seconds: 0, hz: null }, longestGapMs: 0 };
try {
  // carry on from the notes of earlier runs, so a restart does not forget what the controller has shown
  const old = JSON.parse(readFileSync(SEEN_FILE, 'utf8'));
  for (const key of ['since', 'frames', 'axes', 'wheelValues', 'modes', 'buttons', 'shortestPressMs', 'moving', 'idle', 'longestGapMs']) if (old[key] != null) seen[key] = old[key];
} catch (e) { /* no notes yet */ }
let seenDirty = false, lastAt = 0, lastActive = false, downAt = new Map();
function note(state, now) {
  seen.frames++;
  for (const [k, v] of Object.entries(state.axes || {})) {
    let a = seen.axes[k];
    if (!a) { a = seen.axes[k] = { min: v, max: v }; seenDirty = true; }
    if (v < a.min) { a.min = v; seenDirty = true; }
    if (v > a.max) { a.max = v; seenDirty = true; }
    const w = seen.wheelValues[k];
    if (w && w.length < 48 && !w.includes(v)) { w.push(v); seenDirty = true; }
  }
  if (state.mode && !seen.modes.includes(state.mode)) { seen.modes.push(state.mode); seenDirty = true; }
  const down = new Set(state.buttons || []);
  for (const b of down) {
    if (!seen.buttons.includes(b)) { seen.buttons.push(b); seenDirty = true; }
    if (!downAt.has(b)) downAt.set(b, now);
  }
  for (const [b, t] of downAt) if (!down.has(b)) {
    const ms = now - t; downAt.delete(b);
    if (seen.shortestPressMs === null || ms < seen.shortestPressMs) { seen.shortestPressMs = ms; seenDirty = true; }
  }
  const active = down.size > 0 || Object.values(state.axes || {}).some((v) => v !== 0);
  if (lastAt) {
    const gap = now - lastAt;
    if (gap > seen.longestGapMs && gap < 60000) { seen.longestGapMs = gap; seenDirty = true; }
    if (gap < 2000) {
      const bin = active || lastActive ? seen.moving : seen.idle;
      bin.frames++; bin.seconds += gap / 1000; bin.hz = +(bin.frames / bin.seconds).toFixed(1);
      seenDirty = true;
    }
  }
  lastAt = now; lastActive = active;
}
setInterval(() => {
  if (!seenDirty || replay) return;
  seenDirty = false;
  try { writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 1)); } catch (e) { /* a note for later, not worth stopping for */ }
}, 2000).unref();

/* ---------------------------------------------------------------- the page's side */
const clients = new Set();
let last = null, lastStateAt = 0, n = 0;
let status = { phase: replay ? 'replay' : 'starting', links: 0, target: 0, rate: 0, errors: 0 }, info = null, cliUp = false;
const recent = [];                          // receipt times of the last two seconds of frames
function send(res, event, obj) { res.write((event ? 'event: ' + event + '\n' : '') + 'data: ' + JSON.stringify(obj) + '\n\n'); }
function all(event, obj) { for (const c of clients) send(c, event, obj); }
function statusNow() {
  const now = Date.now();
  while (recent.length && now - recent[0] > 2000) recent.shift();
  return { cli: cliUp, phase: status.phase, links: status.links, target: status.target, errors: status.errors,
    hz: +(recent.length / 2).toFixed(1), age: lastStateAt ? now - lastStateAt : null, frames: n, pages: clients.size };
}
function onState(state) {
  const now = Date.now();
  note(state, now);
  recent.push(now);
  last = { axes: state.axes || {}, mode: state.mode || '', buttons: state.buttons || [], n: ++n, t: now };
  lastStateAt = now;
  all(null, last);                          // unnamed: ANIMA's own adapter can read this stream too
}
function onLine(line) {
  let ev; try { ev = JSON.parse(line); } catch (e) { return; }
  if (ev.type === 'state' && ev.state) onState(ev.state);
  else if (ev.type === 'status' && ev.status) status = { phase: ev.status.phase, links: ev.status.connected_links, target: ev.status.target_links, rate: ev.status.rate_hz, errors: ev.status.errors };
  else if (ev.type === 'info' && ev.info) {
    const next = { name: ev.info.name || '', battery: ev.info.battery ? ev.info.battery.percent : null };
    if (!info || next.name !== info.name || next.battery !== info.battery) { info = next; all('info', info); }
  }
}
setInterval(() => all('status', statusNow()), 1000).unref();

const server = createServer((req, res) => {
  const url = (req.url || '').split('?')[0];
  if (url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    res.write('retry: 1500\n\n');
    send(res, 'status', statusNow());
    if (info) send(res, 'info', info);
    if (last && Date.now() - lastStateAt < 1000) send(res, null, last);     // only a fresh frame: a stale one would hold a stick over
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ bridge: 'arc rc', ...statusNow(), info, last, seen }, null, 1));
    return;
  }
  // the pages themselves, read-only, for a browser that will not let a page on disk talk to this laptop
  if (req.method === 'GET' && file(url, req, res)) return;
  res.writeHead(404).end();
});
function file(url, req, res) {
  let rel;
  try { rel = decodeURIComponent(url); } catch (e) { return false; }
  if (rel.endsWith('/')) rel += 'index.html';
  const piece = PIECES.find((p) => rel.startsWith('/' + p + '/'));
  const root = piece ? join(REPO, piece) : SITE;
  const at = resolve(root, '.' + (piece ? rel.slice(piece.length + 1) : rel)), type = TYPES[extname(at).toLowerCase()];
  if (!type || !at.startsWith(root + sep) || !existsSync(at) || !statSync(at).isFile()) return false;
  const size = statSync(at).size, head = { 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
  // a clip is asked for in parts (the overview seeks in its videos)
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    const a = Math.max(0, m[1] ? +m[1] : size - +m[2]), b = Math.min(size - 1, m[1] && m[2] ? +m[2] : size - 1);
    if (a > b) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end(); return true; }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
    createReadStream(at, { start: a, end: b }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'Content-Length': size });
    createReadStream(at).pipe(res);
  }
  return true;
}
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') say(`port ${PORT} is taken: a bridge is probably running already (this one, or ANIMA's). use that one, or stop it first.`);
  else say(e.message);
  process.exit(1);
});

/* ---------------------------------------------------------------- the controller's side */
let child = null, stopping = false;
function findCli() {
  const here = process.platform === 'win32' ? 'dji-rc-joystick.exe' : 'dji-rc-joystick';
  // --bin, DJI_RC_BIN, rc/bin/ (kept out of git), beside this file, then where it sits on the laptop this was built on
  const tries = [binArg, process.env.DJI_RC_BIN, join(HERE, 'bin', here), join(HERE, here),
    resolve(HERE, '../../../../ANIMA/ANIMA.interact-rc/ANIMA.interact', here)].filter(Boolean);
  return tries.find((p) => existsSync(p)) || null;
}
function startCli(bin) {
  const args = ['events', '--color', 'never', ...(ipArg === 'auto' ? [] : ['--ip', ipArg]), ...argv];
  child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  cliUp = true;
  child.on('error', (e) => { say(`could not run "${bin}": ${e.message}`); process.exit(1); });
  createInterface({ input: child.stdout }).on('line', onLine);
  child.on('exit', (code) => {
    cliUp = false; status.phase = 'stopped';
    if (stopping) return;
    say(`the CLI stopped (${code}). trying again in 2 s`);
    setTimeout(() => startCli(bin), 2000);
  });
}
function startReplay(file) {
  const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
    .filter((r) => r && r.type === 'state' && r.state);
  if (!rows.length) { say('nothing to replay in ' + file); process.exit(1); }
  let i = 0;
  const step = () => {
    onLine(JSON.stringify(rows[i]));
    const here = Date.parse(rows[i].time);
    i++;
    if (i >= rows.length) { if (once) { status.phase = 'replay ended'; return; } i = 0; setTimeout(step, 400); return; }
    const wait = Date.parse(rows[i].time) - here;
    setTimeout(step, Math.max(5, Math.min(2000, isFinite(wait) ? wait : 50)));
  };
  setTimeout(step, 300);
}

server.listen(PORT, '127.0.0.1', () => {
  if (replay) { say(`http://127.0.0.1:${PORT}/events  (replaying ${replay}${once ? ', once' : ''})`); startReplay(replay); return; }
  const bin = pagesOnly ? null : findCli();
  say(`the pages: http://127.0.0.1:${PORT}/   (overview)   /needle/ /bench/ /pitch/ /rc/`);
  if (!bin) {
    // no controller is fine: the pages are still served, and they work with mouse and keys
    status.phase = 'no cli';
    say(pagesOnly ? 'the pages only: the controller is left alone.' : 'no controller: dji-rc-joystick was not found (rc/bin/, --bin or DJI_RC_BIN). serving the pages without it.');
    return;
  }
  try {
    const sha = createHash('sha256').update(readFileSync(bin)).digest('hex');
    if (sha !== KNOWN_SHA) say('note: this CLI is not the copy recorded on 10.11.26 (its SHA-256 differs).');
  } catch (e) { /* unreadable: spawn will say so */ }
  say(`the controller: http://127.0.0.1:${PORT}/events  (at ${ipArg}, cli: ${bin})`);
  startCli(bin);
});

for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  process.on(sig, () => { stopping = true; if (child) child.kill(); process.exit(0); });
}

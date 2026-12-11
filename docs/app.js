/* =========================================================================
   ARC / FIELDNOTES — front-end controller
   Owns: library, filters, playback, video sync, readouts, provenance.
   Consumes the shared visuals module (./visuals.js) exactly per contract.
   Vanilla ES modules only — no dependencies, no bundler, offline.
   ========================================================================= */

import { createTrajectory, createSignals } from './visuals.js';
import { apiUrl, isStaticSite } from './data-source.js';

/* ---------------------------------------------------------------- constants */
const FEATURED = { catches: [27, 32, 33, 34], lbw: [36, 38] };
const DATASET_TITLES = { catches: 'Catch detection', lbw: 'Bat & pad contact' };
const REF_LABEL = { throw: 'throw', release: 'release' };

/* Accelerometer rails: clipped = any axis <= -2 or >= 1.9921875 */
const CLIP_LO = -2;
const CLIP_HI = 1.9921875;
/* README: accel reads about 0.125 per g -> g ≈ raw × 8 (approximate only). */
const G_PER_RAW = 8;

const CAMERA_LABELS = {
  iphone15: 'iPhone 15 · side-on',
  iphone17: 'iPhone 17 · side-on',
  pixel: 'Pixel',
  app_behind_bowler: 'App · behind bowler',
  video_iphone15: 'iPhone 15',
  video_iphone17: 'iPhone 17',
  video_pixel: 'Pixel',
};

const VIEW_OPTIONS = [
  { value: 'side', label: 'Side' },
  { value: 'top', label: 'Top' },
  { value: 'perspective', label: 'Perspective' },
];
const SIGNAL_OPTIONS = [
  { value: 'overview', label: 'Overview' },
  { value: 'axes', label: 'Axes' },
];

const READOUT_DEFS = [
  { key: 'time', label: 'Cursor time' },
  { key: 'x', label: 'Position x' },
  { key: 'y', label: 'Position y' },
  { key: 'z', label: 'Position z' },
  { key: 'mag', label: 'Magnitude' },
  { key: 'axes', label: 'Accel ax / ay / az', wide: true },
  { key: 'clipped', label: 'Clipped' },
  { key: 'valid', label: 'Location' },
  { key: 'idx', label: 'Sample idx' },
  { key: 'variance', label: 'Variance' },
];

/* ---------------------------------------------------------------- helpers */
const $ = (id) => document.getElementById(id);

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, v | 0));

function fmt(v, digits = 3) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return Number(v).toFixed(digits);
}
function fmtSigned(v, digits = 3) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  return (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(digits);
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function debounce(fn, ms) {
  let id = 0;
  return (...args) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...args), ms);
  };
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function isClipped(s) {
  if (!s) return false;
  if (typeof s.clipped === 'boolean') return s.clipped;
  return s.ax <= CLIP_LO || s.ax >= CLIP_HI
    || s.ay <= CLIP_LO || s.ay >= CLIP_HI
    || s.az <= CLIP_LO || s.az >= CLIP_HI;
}

/* ---------------------------------------------------------------- state */
const state = {
  catalog: null,
  dataset: 'catches',
  eventId: null,
  event: null,
  samples: [],
  sorted: [],
  times: [],
  fullRange: [0, 1],
  focusRange: [0, 1],
  window: 'focus',
  time: 0,
  sampleIndex: -1,
  playing: false,
  rate: 1,
  view: 'side',
  signalMode: 'overview',
  filters: { search: '', label: 'all', withVideo: false },
  videos: [],
  videoIndex: 0,
  videoOffsets: new Map(), // key -> manual offset seconds
  videoFollow: true,
  videoLoadTimer: 0,
  fetchToken: 0,
  abort: null,
  raf: 0,
  lastFrame: 0,
  loaded: false,
};

let trajectory = null;
let signals = null;
let readoutEls = null;

/* ---------------------------------------------------------------- ranges */
function activeRange() {
  return state.window === 'focus' ? state.focusRange : state.fullRange;
}
function normalizeRange(r) {
  if (!Array.isArray(r) || r.length < 2) return null;
  const a = Number(r[0]);
  const b = Number(r[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [Math.min(a, b), Math.max(a, b)];
}

/* ---------------------------------------------------------------- health */
function setHealth(kind, text) {
  const dot = $('healthDot');
  dot.dataset.state = kind;
  $('healthText').textContent = text || (
    kind === 'ok'
      ? (isStaticSite ? 'Browser edition ready' : 'Local server online')
      : kind === 'bad'
        ? (isStaticSite ? 'Exported data unavailable' : 'Server offline')
        : (isStaticSite ? 'Loading exported data…' : 'Connecting…')
  );
}
async function checkHealth() {
  setHealth('pending');
  try {
    const res = await fetch(apiUrl('health'), { cache: 'no-store' });
    if (!res.ok) throw new Error('bad status');
    const json = await res.json();
    setHealth(json && json.ok ? 'ok' : 'bad');
  } catch {
    setHealth('bad');
  }
}

/* ---------------------------------------------------------------- banner */
function showBanner(kind, html, allowRetry) {
  const b = $('globalBanner');
  b.hidden = false;
  b.dataset.kind = kind;
  b.textContent = '';
  const span = document.createElement('span');
  span.innerHTML = html;
  b.appendChild(span);
  if (allowRetry) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = 'Retry';
    btn.style.marginLeft = '10px';
    btn.addEventListener('click', () => { clearBanner(); loadCatalog(); });
    b.appendChild(btn);
  }
}
function clearBanner() {
  const b = $('globalBanner');
  b.hidden = true;
  b.textContent = '';
}
function showLoading(on, text) {
  $('loadingOverlay').hidden = !on;
  if (text) $('loadingText').textContent = text;
}

/* ---------------------------------------------------------------- catalog */
function eventsFor(dataset) {
  return (state.catalog && state.catalog.events && state.catalog.events[dataset]) || [];
}

async function loadCatalog() {
  setHealth('pending');
  $('libraryStatus').textContent = 'Loading library…';
  $('libraryStatus').dataset.kind = '';
  try {
    const res = await fetch(apiUrl('catalog'), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    state.catalog = await res.json();
    setHealth('ok');
    buildDatasetTabs();
    const fromHash = parseHash();
    const cat = eventsFor('catches');
    const lbw = eventsFor('lbw');
    if (fromHash && eventsFor(fromHash.dataset).some((e) => e.id === fromHash.id)) {
      switchDataset(fromHash.dataset, { silent: true });
      selectEvent(fromHash.dataset, fromHash.id);
    } else if (cat.some((e) => e.id === 27)) {
      switchDataset('catches', { silent: true });
      selectEvent('catches', 27);
    } else if (cat[0]) {
      switchDataset('catches', { silent: true });
      selectEvent('catches', cat[0].id);
    } else if (lbw[0]) {
      switchDataset('lbw', { silent: true });
      selectEvent('lbw', lbw[0].id);
    } else {
      $('libraryStatus').textContent = 'No events in this dataset.';
    }
  } catch (err) {
    setHealth('bad');
    $('libraryStatus').textContent = 'Library unavailable.';
    $('libraryStatus').dataset.kind = 'error';
    $('eventCount').textContent = '—';
    showBanner(
      'error',
      isStaticSite
        ? 'Could not load the exported data files. Check that the <code>data/</code> folder was published next to this page, then retry.'
        : 'Could not reach the local server. Start it from the repository root with <code>python explorer/server.py</code>, then retry.',
      true,
    );
  }
}

function parseHash() {
  const m = (location.hash || '').match(/#\/?(catches|lbw)\/(\d+)/);
  return m ? { dataset: m[1], id: Number(m[2]) } : null;
}

function buildDatasetTabs() {
  const wrap = $('datasetTabs');
  wrap.textContent = '';
  const datasets = (state.catalog && state.catalog.datasets) || [];
  datasets.forEach((ds) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.dataset = ds.id;
    b.setAttribute('aria-pressed', String(ds.id === state.dataset));
    b.append(document.createTextNode(ds.title || DATASET_TITLES[ds.id] || ds.id));
    const c = document.createElement('span');
    c.className = 'seg-count';
    c.textContent = ds.count;
    b.appendChild(c);
    b.addEventListener('click', () => switchDataset(ds.id));
    wrap.appendChild(b);
  });
}

function updateDatasetTabs() {
  document.querySelectorAll('#datasetTabs button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.dataset === state.dataset));
  });
}

function switchDataset(id, opts = {}) {
  if (!state.catalog) return;
  if (state.dataset === id && !opts.force) {
    if (!opts.silent) return;
  }
  state.dataset = id;
  state.filters.label = 'all';
  state.filters.search = '';
  $('searchInput').value = '';
  updateDatasetTabs();
  renderFilterPills();
  renderFeatured();
  renderEventList();
  if (!opts.silent) {
    const list = eventsFor(id);
    const preferred = id === 'catches' ? 27 : 36;
    const first = list.find(e => e.id === preferred && e.videoCount > 0) || list.find(e => e.videoCount > 0) || list[0];
    if (first) selectEvent(id, first.id);
  }
}

/* ---------------------------------------------------------------- filters */
function filterOptions() {
  const list = eventsFor(state.dataset);
  if (state.dataset === 'catches') {
    const counts = {};
    list.forEach((e) => { const k = e.label || 'unlabelled'; counts[k] = (counts[k] || 0) + 1; });
    return ['catch', 'bounce', 'unsure', 'unlabelled']
      .filter((k) => counts[k])
      .map((k) => ({ value: k, label: cap(k), count: counts[k] }));
  }
  const counts = {};
  list.forEach((e) => { const k = e.sessionType || 'unknown'; counts[k] = (counts[k] || 0) + 1; });
  return Object.keys(counts).sort().map((k) => ({ value: k, label: cap(k), count: counts[k] }));
}

function renderFilterPills() {
  const wrap = $('filterPills');
  wrap.textContent = '';
  const list = eventsFor(state.dataset);
  const makePill = (value, label, count) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill';
    b.dataset.value = value;
    b.setAttribute('aria-pressed', String(state.filters.label === value));
    b.textContent = `${label} ${count}`;
    b.addEventListener('click', () => {
      state.filters.label = value;
      renderFilterPills();
      renderEventList();
    });
    wrap.appendChild(b);
  };
  makePill('all', 'All', list.length);
  filterOptions().forEach((o) => makePill(o.value, o.label, o.count));

  $('filterNote').textContent = state.dataset === 'catches'
    ? 'Labels are spoken calls heard in the nets — not measured outcomes.'
    : 'Session type is context for these deliveries, not contact truth.';
  const filmed = list.filter(e => e.videoCount > 0).length;
  $('videoCoverage').textContent = `${filmed} of ${list.length} events have supplied video.`;
}

function filteredEvents() {
  const q = state.filters.search.trim().toLowerCase();
  return eventsFor(state.dataset).filter((e) => {
    if (state.filters.withVideo && !e.videoCount) return false;
    if (state.filters.label !== 'all') {
      if (state.dataset === 'catches') {
        if ((e.label || 'unlabelled') !== state.filters.label) return false;
      } else if ((e.sessionType || 'unknown') !== state.filters.label) {
        return false;
      }
    }
    if (q) {
      const hay = [e.id, e.title, e.label, e.note, e.sessionType, String(e.id)]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/* ---------------------------------------------------------------- featured */
function renderFeatured() {
  const block = $('featuredBlock');
  const wrap = $('featured');
  wrap.textContent = '';
  const list = eventsFor(state.dataset);
  const ids = (FEATURED[state.dataset] || []).filter((id) => list.some((e) => e.id === id));
  if (!ids.length) { block.hidden = true; return; }
  block.hidden = false;
  ids.forEach((id) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'featured-btn';
    b.dataset.id = id;
    b.textContent = `${state.dataset === 'catches' ? 'Catch' : 'LBW'} ${id}`;
    b.setAttribute('aria-current', String(id === state.eventId));
    b.addEventListener('click', () => selectEvent(state.dataset, id));
    wrap.appendChild(b);
  });
}

/* ---------------------------------------------------------------- event list */
function badge(text, cls) {
  const s = document.createElement('span');
  s.className = 'badge ' + cls;
  s.textContent = text;
  return s;
}

function eventCard(e) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'event-card';
  btn.dataset.id = e.id;
  btn.setAttribute('aria-current', String(e.id === state.eventId));

  const parts = [`Event ${e.id}: ${e.title}`];
  if (e.label) parts.push('label ' + e.label);
  else if (state.dataset === 'lbw') parts.push('no label');
  parts.push(`${e.sampleCount} samples`);
  parts.push(e.videoCount ? `${e.videoCount} video clips` : 'no video');
  btn.setAttribute('aria-label', parts.join(', '));

  const num = document.createElement('span');
  num.className = 'ev-num';
  num.textContent = e.id;

  const body = document.createElement('span');
  body.className = 'ev-body';
  const title = document.createElement('span');
  title.className = 'ev-title';
  title.textContent = e.title || `Event ${e.id}`;
  const sub = document.createElement('span');
  sub.className = 'ev-sub';
  sub.textContent = `${e.sampleCount} samples · ${fmt(e.duration, 1)} s`;
  body.append(title, sub);

  const flags = document.createElement('span');
  flags.className = 'ev-flags';
  if (state.dataset === 'catches') {
    flags.appendChild(badge(e.label || 'unlabelled', 'badge-' + (e.label || 'unlabelled')));
  } else if (e.sessionType) {
    flags.appendChild(badge(e.sessionType, 'badge-session'));
  }
  if (e.videoCount) flags.appendChild(badge(`${e.videoCount} clip${e.videoCount > 1 ? 's' : ''}`, 'badge-video'));
  else flags.appendChild(badge('No footage', 'badge-no-video'));
  if (e.gapCount) flags.appendChild(badge(`${e.gapCount} gap${e.gapCount > 1 ? 's' : ''}`, 'badge-warn'));
  else if (e.clippedCount) flags.appendChild(badge('clipped', 'badge-warn'));

  btn.append(num, body, flags);
  btn.addEventListener('click', () => selectEvent(state.dataset, e.id));
  li.appendChild(btn);
  return li;
}

function renderEventList() {
  const list = filteredEvents();
  const total = eventsFor(state.dataset).length;
  $('eventCount').textContent = `${list.length}/${total}`;
  const status = $('libraryStatus');
  if (!state.catalog) return;
  status.textContent = list.length ? '' : 'No events match these filters.';
  status.dataset.kind = '';
  const ul = $('eventList');
  ul.textContent = '';
  const frag = document.createDocumentFragment();
  list.forEach((e) => frag.appendChild(eventCard(e)));
  ul.appendChild(frag);
}

function highlightSelection() {
  document.querySelectorAll('#eventList .event-card').forEach((b) => {
    b.setAttribute('aria-current', String(Number(b.dataset.id) === state.eventId));
  });
  document.querySelectorAll('#featured .featured-btn').forEach((b) => {
    b.setAttribute('aria-current', String(Number(b.dataset.id) === state.eventId));
  });
}

/* ---------------------------------------------------------------- selection */
/* The closer pages (needle, bench, pitch) read the raw rows of the LBW deliveries only. They sit beside
   this page in the published site; ?d=<id> opens them on the delivery shown here. */
function updateCloserLinks(dataset, id) {
  const box = $('closerLinks');
  if (!box) return;
  const on = dataset === 'lbw' && Number.isFinite(Number(id));
  box.hidden = !on;
  for (const card of box.querySelectorAll('.closer-card.is-open')) closeCloserPreview(card);   // it showed the last delivery
  if (!on) return;
  for (const [el, name] of [['closerNeedle', 'needle'], ['closerBench', 'bench'], ['closerPitch', 'pitch']]) {
    const a = $(el);
    if (a) a.href = `${name}/index.html?d=${id}`;
  }
}

/* Hovering or focusing a closer card renders that page for this delivery in a small window under the card:
   the real page in an <iframe>, scaled down, and deaf to the hand controller (rc=off) so only this page answers
   it. One at a time. It is taken away when the pointer leaves, so nothing keeps running unseen. */
function closeCloserPreview(card) {
  card.classList.remove('is-open');
  const box = card.querySelector('.closer-preview');
  if (box) box.replaceChildren();
}
function openCloserPreview(card) {
  const box = card.querySelector('.closer-preview');
  if (!box) return;
  for (const other of document.querySelectorAll('.closer-card.is-open')) if (other !== card) closeCloserPreview(other);
  const href = card.getAttribute('href');
  const src = href + (href.includes('?') ? '&' : '?') + 'rc=off';
  if (!box.firstChild || box.firstChild.dataset.src !== src) {
    const frame = document.createElement('iframe');
    frame.dataset.src = src;
    frame.src = src;
    frame.tabIndex = -1;
    frame.setAttribute('scrolling', 'no');
    frame.title = card.querySelector('.closer-name').textContent + ', rendered small';
    box.replaceChildren(frame);
  }
  card.classList.add('is-open');
}
function bindCloserPreviews() {
  let timer = 0;
  for (const card of document.querySelectorAll('.closer-card')) {
    card.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'touch') return;                       // a tap opens the page; nothing to hover
      clearTimeout(timer);
      timer = setTimeout(() => openCloserPreview(card), 140);
    });
    card.addEventListener('pointerleave', () => {
      clearTimeout(timer);
      timer = setTimeout(() => closeCloserPreview(card), 200);
    });
    card.addEventListener('focus', () => openCloserPreview(card));
    card.addEventListener('blur', () => closeCloserPreview(card));
  }
}

function selectEvent(dataset, id) {
  if (state.dataset !== dataset) switchDataset(dataset, { silent: true });
  state.dataset = dataset;
  state.eventId = id;
  updateDatasetTabs();
  highlightSelection();
  try { history.replaceState(null, '', `#${dataset}/${id}`); } catch { /* ignore */ }
  updateCloserLinks(dataset, id);
  if (window.matchMedia('(max-width: 860px)').matches) {
    document.body.classList.remove('sidebar-open');
    $('sidebarToggle').setAttribute('aria-expanded', 'false');
  }
  loadEvent(dataset, id);
}

async function loadEvent(dataset, id) {
  const token = ++state.fetchToken;
  if (state.abort) state.abort.abort();
  const ctrl = new AbortController();
  state.abort = ctrl;
  pauseTimeline({ silent: true });
  clearVideo();
  showLoading(true, `Loading ${dataset === 'catches' ? 'catch' : 'LBW'} ${id}…`);
  clearBanner();
  try {
    const res = await fetch(apiUrl(`event/${dataset}/${id}`), {
      signal: ctrl.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (token !== state.fetchToken) return;
    if (!res.ok) {
      throw new Error(res.status === 404 ? 'Event not found.' : `Request failed (${res.status}).`);
    }
    const data = await res.json();
    if (token !== state.fetchToken) return; // stale response — a newer load won
    applyEvent(data);
    showLoading(false);
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    if (token !== state.fetchToken) return;
    showLoading(false);
    const sourceHint = isStaticSite ? ' from the exported data files' : '';
    showBanner('error', `Could not load ${dataset} event ${id}${sourceHint}: ${escapeHtml(err.message || 'unknown error')}.`, false);
  }
}

function applyEvent(data) {
  state.event = data;
  state.samples = Array.isArray(data.samples) ? data.samples.slice() : [];
  state.sorted = state.samples.slice().sort((a, b) => (a.t - b.t) || ((a.idx ?? 0) - (b.idx ?? 0)));
  state.times = state.sorted.map((s) => s.t);

  const fallback = state.times.length ? [state.times[0], state.times[state.times.length - 1]] : [0, 1];
  state.fullRange = normalizeRange(data.range) || fallback;
  state.focusRange = normalizeRange(data.focusRange) || state.fullRange;
  // keep focus inside full
  state.focusRange = [
    clamp(state.focusRange[0], state.fullRange[0], state.fullRange[1]),
    clamp(state.focusRange[1], state.fullRange[0], state.fullRange[1]),
  ];
  state.window = 'focus';
  const cameraOrder = ['iphone15', 'iphone17', 'pixel', 'app_behind_bowler'];
  state.videos = Array.isArray(data.videos) ? data.videos.slice().sort((a, b) => cameraOrder.indexOf(a.camera) - cameraOrder.indexOf(b.camera)) : [];
  state.videoIndex = 0;
  state.videoOffsets.clear();
  state.sampleIndex = -1;

  const [a, b] = activeRange();
  state.time = clamp(0, a, b);

  if (trajectory) { trajectory.setEvent(data); trajectory.setRange(activeRange()); trajectory.setView(state.view); }
  if (signals) { signals.setEvent(data); signals.setRange(activeRange()); signals.setMode(state.signalMode); }

  renderStory();
  updateWindowToggle();
  renderMarkers();
  setupScrubber();
  buildReadouts();
  renderReadouts();
  renderQuality();
  renderContext();
  renderVideoSelect();
  selectVideo(0, { initial: true });

  state.loaded = true;
  updateCanvasEmpties();
  setTime(state.time, { force: true });
  resizeVisuals();
  updateTrajectoryLegend();
  updateSignalsLegend();
}

function updateCanvasEmpties() {
  const noSamples = !state.sorted.length;
  const te = $('trajectoryEmpty');
  const se = $('signalsEmpty');
  te.hidden = !noSamples;
  se.hidden = !noSamples;
  if (noSamples) {
    te.textContent = 'No position samples were recorded for this event.';
    se.textContent = 'No sensor samples were recorded for this event.';
  }
}

/* ---------------------------------------------------------------- story */
function currentSummary() {
  return eventsFor(state.dataset).find((e) => e.id === state.eventId) || null;
}

function renderStory() {
  const e = state.event;
  const badgeEl = $('storyBadge');
  const titleEl = $('storyTitle');
  const subEl = $('storySubtitle');
  const metaEl = $('storyMeta');
  const chipsEl = $('provenanceChips');

  if (!e) {
    badgeEl.textContent = 'No event loaded';
    titleEl.textContent = 'Choose an event from the library';
    subEl.textContent = isStaticSite
      ? 'Pick a dataset and an event to inspect raw tracking, signals and compressed preview video together.'
      : 'Pick a dataset and an event to inspect raw tracking, signals and video together.';
    metaEl.textContent = '';
    chipsEl.textContent = '';
    return;
  }

  const ds = state.dataset;
  const meta = e.meta || {};
  const summary = currentSummary() || {};
  badgeEl.textContent = `${ds === 'catches' ? 'Catch' : 'LBW delivery'} ${e.id} · ${DATASET_TITLES[ds]}`;
  titleEl.textContent = e.title || `Event ${e.id}`;
  subEl.textContent = subtitleFor(e, ds);

  // meta grid
  metaEl.textContent = '';
  const refLabel = (e.reference && e.reference.label) || 'reference';
  const span = state.fullRange[1] - state.fullRange[0];
  const items = [
    ['t = 0 at', REF_LABEL[refLabel] || refLabel],
    ['Recorded span', fmt(span, 2) + ' s'],
    ['Samples', String((e.quality && e.quality.sampleCount) ?? e.samples.length)],
    ['Camera clips', String((e.videos || []).length)],
    ['Focus window', `${fmtSigned(state.focusRange[0], 2)} … ${fmtSigned(state.focusRange[1], 2)} s`],
  ];
  items.forEach(([k, v]) => {
    const cell = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    cell.append(dt, dd);
    metaEl.appendChild(cell);
  });

  // provenance chips
  chipsEl.textContent = '';
  const chip = (label, value, cls) => {
    const c = document.createElement('span');
    c.className = 'chip';
    const dot = document.createElement('span');
    dot.className = 'chip-dot';
    if (cls) dot.style.background = cls;
    const strong = document.createElement('strong');
    strong.textContent = value;
    c.append(dot, document.createTextNode(label + ' '), strong);
    chipsEl.appendChild(c);
  };
  if (ds === 'catches') {
    if (summary.label || meta.label) {
      chip('Spoken call:', summary.label || meta.label, '#0f7d78');
    } else {
      chip('Spoken call:', 'none heard', '#8b9298');
    }
    if (meta.label_source) chip('Heard on:', meta.label_source, '#0f7d78');
  } else {
    if (summary.sessionType || meta.session_type) {
      chip('Session:', summary.sessionType || meta.session_type, '#3f5a76');
    }
    if (summary.note || meta.notes) chip('Coach note:', summary.note || meta.notes, '#c05a1c');
  }
  chip('Reference:', REF_LABEL[refLabel] || refLabel, '#c05a1c');
  chip('Video:', `${(e.videos || []).length} clip${(e.videos || []).length === 1 ? '' : 's'}`, '#5d666d');
}

function subtitleFor(e, ds) {
  const meta = e.meta || {};
  if (ds === 'catches') {
    const label = meta.label || (currentSummary() || {}).label;
    if (label) {
      const src = meta.label_source ? `, heard on ${meta.label_source}` : '';
      return `Spoken-call label “${label}”${src}. Inspect the track, signals and any video to reason about what happened.`;
    }
    return 'No spoken call was recorded for this catch. Tracking, signals and any video remain available to inspect.';
  }
  const st = meta.session_type;
  const note = meta.notes;
  const parts = [];
  if (st) parts.push(`session type “${st}” (context only)`);
  if (note) parts.push(`coach note “${note}” (unverified)`);
  if (!parts.length) parts.push('no label supplied for this training delivery');
  return `LBW drill delivery with ${parts.join(' and ')}.`;
}

/* ---------------------------------------------------------------- context */
function renderContext() {
  const ds = state.dataset;
  const q = $('contextQuestion');
  const p = $('contextProvenance');
  const g = $('contextGeometry');
  if (ds === 'catches') {
    q.textContent = 'Did the ball end in the catcher’s hands, or bounce first? This is catching practice, so use the track, the signals and any video to reason about the outcome — the interface never decides it.';
    p.textContent = 'Any label is the word shouted in the nets, transcribed from one phone’s microphone; label_source names which phone heard it. A missing label means no call was heard — not that no catch happened.';
    g.textContent = 'Catching frame: x runs along the nets with the catcher near x ≈ 0, y is height with ground at y = 0, and z runs across. The views are relative sketches, not exact camera reconstructions.';
  } else {
    q.textContent = 'Did the ball strike pad or bat first? These deliveries were bowled at a batter. Session type and coach notes give context, but no contact truth is supplied — read the geometry and video to reason.';
    p.textContent = 'Labels are NULL for these training deliveries. session_type records which session the ball came from, and coach notes are unverified free text. Neither is treated as ground truth here.';
    g.textContent = 'Pitch frame: x runs down the pitch with the stumps at x = 0, y is height with ground at y = 0, and z is lateral. The views are relative sketches, not exact camera reconstructions.';
  }
}

/* ---------------------------------------------------------------- scrubber */
function setupScrubber() {
  const [a, b] = activeRange();
  const s = $('scrubber');
  s.min = String(a);
  s.max = String(b);
  s.step = '0.001';
  s.value = String(clamp(state.time, a, b));
  const labels = $('scrubberLabels');
  if (labels.children.length >= 2) {
    labels.children[0].textContent = fmtSigned(a, 2) + 's';
    labels.children[1].textContent = fmtSigned(b, 2) + 's';
  }
}

function renderMarkers() {
  const rail = $('markerRail');
  rail.textContent = '';
  const [a, b] = activeRange();
  const span = Math.max(b - a, 1e-9);
  const markers = (state.event && state.event.markers ? state.event.markers : []).slice();
  const ref = state.event && state.event.reference;
  if (ref && ref.label) {
    const near = markers.some((m) => m.type === ref.label && Math.abs(m.t) < 0.05);
    if (!near) markers.push({ t: 0, type: ref.label, label: ref.label, source: 'metadata' });
  }
  const seen = new Set();
  markers.forEach((m) => {
    if (typeof m.t !== 'number' || m.t < a - 1e-9 || m.t > b + 1e-9) return;
    const k = `${m.type}@${m.t}`;
    if (seen.has(k)) return;
    seen.add(k);
    const pct = ((m.t - a) / span) * 100;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'marker';
    btn.dataset.kind = m.type || 'other';
    btn.style.left = pct + '%';
    btn.title = `${m.label || m.type} · ${fmtSigned(m.t, 3)} s`;
    btn.setAttribute('aria-label', `${m.label || m.type} at ${fmtSigned(m.t, 3)} seconds`);
    const tick = document.createElement('span');
    tick.className = 'tick';
    const lab = document.createElement('span');
    lab.className = 'mk-label';
    lab.textContent = m.label || m.type;
    btn.append(tick, lab);
    btn.addEventListener('click', () => { pauseTimeline(); setTime(m.t); });
    rail.appendChild(btn);
  });
  const cursor = document.createElement('div');
  cursor.className = 'marker-cursor';
  rail.appendChild(cursor);
  updateCursorMarker();
}

function updateCursorMarker() {
  const rail = $('markerRail');
  const cursor = rail && rail.querySelector('.marker-cursor');
  if (!cursor) return;
  const [a, b] = activeRange();
  const span = Math.max(b - a, 1e-9);
  cursor.style.left = (((clamp(state.time, a, b) - a) / span) * 100) + '%';
}

/* ---------------------------------------------------------------- sample lookup */
function findIndex(t) {
  const times = state.times;
  if (!times.length) return -1;
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1; else hi = mid;
  }
  if (lo < times.length && Math.abs(times[lo] - t) < 1e-9) return lo;
  if (lo === 0) return 0;
  if (lo === times.length) return lo - 1;
  return t - times[lo - 1] <= times[lo] - t ? lo - 1 : lo;
}
function gapAt(t, i) {
  if (i < 0) return true;
  const times = state.times;
  if (Math.abs(times[i] - t) < 1e-9) return false;
  const left = times[i] < t ? i : i - 1;
  const right = left + 1;
  if (left < 0 || right >= times.length) return true;
  return times[right] - times[left] > 0.05;
}
function currentSample() {
  if (state.sampleIndex < 0 || state.gap) return null;
  return state.sorted[state.sampleIndex] || null;
}

/* ---------------------------------------------------------------- time */
function setTime(t, opts = {}) {
  const [a, b] = activeRange();
  const nt = clamp(Number.isFinite(Number(t)) ? Number(t) : a, a, b);
  state.time = nt;
  state.sampleIndex = Number.isInteger(opts.sampleIndex) ? opts.sampleIndex : findIndex(nt);
  state.gap = gapAt(nt, state.sampleIndex);

  const sc = $('scrubber');
  sc.value = String(nt);
  sc.setAttribute('aria-valuetext', `${fmtSigned(nt, 3)} seconds relative to reference`);

  renderTime();
  renderReadouts();
  updateCursorMarker();

  const selectedIdx = currentSample()?.idx;
  if (trajectory) trajectory.setTime(nt, selectedIdx);
  if (signals) signals.setTime(nt, selectedIdx);

  if (!opts.noVideo) syncVideoToCursor(Boolean(opts.force));
}

function renderTime() {
  $('timeReadout').textContent = fmtSigned(state.time, 3) + ' s';
  const ref = state.event && state.event.reference;
  const refLabel = (ref && ref.label) || 'reference';
  $('timeRef').textContent = `relative to ${REF_LABEL[refLabel] || refLabel} (t = 0)`;

  const s = currentSample();
  const note = $('cursorNote');
  if (!s) {
    note.textContent = state.gap ? 'No recorded observation at this cursor time — inside a missing-data interval.' : '';
    note.dataset.gap = state.gap ? 'true' : 'false';
    return;
  }
  const bits = [
    `nearest recorded sample idx ${s.idx ?? '—'} · seq ${s.seq ?? '—'}`,
    `sample time ${fmtSigned(s.t, 4)} s`,
    `t_ms ${fmt(s.t_ms, 3)}`,
  ];
  if (s.gapBefore) bits.push('gap before this sample');
  if (!s.valid) bits.push('location invalid');
  if (isClipped(s)) bits.push('axis clipped');
  note.textContent = bits.join('  ·  ');
  note.dataset.gap = s.gapBefore ? 'true' : 'false';
}

/* ---------------------------------------------------------------- readouts */
function buildReadouts() {
  const grid = $('readoutGrid');
  grid.textContent = '';
  readoutEls = {};
  READOUT_DEFS.forEach((def) => {
    const d = document.createElement('div');
    d.className = 'readout' + (def.wide ? ' readout-wide' : '');
    const l = document.createElement('span');
    l.className = 'ro-label';
    l.textContent = def.label;
    const v = document.createElement('span');
    v.className = 'ro-value';
    v.textContent = '—';
    const sub = document.createElement('span');
    sub.className = 'ro-sub';
    d.append(l, v, sub);
    grid.appendChild(d);
    readoutEls[def.key] = { root: d, value: v, sub };
  });
}

function renderReadouts() {
  if (!readoutEls) buildReadouts();
  const s = currentSample();
  const set = (key, value, sub, st) => {
    const el = readoutEls[key];
    if (!el) return;
    el.value.textContent = value;
    if (sub != null) el.sub.textContent = sub;
    el.root.dataset.state = st || '';
  };
  if (!s) {
    READOUT_DEFS.forEach((d) => set(d.key, '—', state.gap ? 'no observation in gap' : ''));
    set('time', fmtSigned(state.time, 3) + ' s', 'cursor time');
    return;
  }
  const clipped = isClipped(s);
  set('time', fmtSigned(state.time, 3) + ' s', 'cursor, not a sample');
  set('x', fmt(s.x, 3) + ' m', 'along net / pitch');
  set('y', fmt(s.y, 3) + ' m', 'height above ground', s.y < 0 ? 'warn' : '');
  set('z', fmt(s.z, 3) + ' m', 'lateral');
  set('mag', fmt(s.mag, 4), `raw · ≈ ${fmt(s.mag * G_PER_RAW, 3)} g (approx)`, clipped ? 'warn' : '');
  set('axes', `${fmt(s.ax, 3)} / ${fmt(s.ay, 3)} / ${fmt(s.az, 3)}`, 'raw axis readings', clipped ? 'warn' : '');
  set('clipped', clipped ? 'Yes' : 'No', clipped ? 'axis at rail' : 'within range', clipped ? 'bad' : 'ok');
  set('valid', s.valid ? 'Flagged valid' : 'Invalid', s.valid ? 'not an accuracy guarantee' : 'position excluded', s.valid ? 'ok' : 'bad');
  set('idx', String(s.idx ?? '—'), `seq ${s.seq ?? '—'}`);
  set('variance', fmt(s.variance, 3), 'tracker variance');
}

/* ---------------------------------------------------------------- quality */
function renderQuality() {
  const q = state.event && state.event.quality;
  const strip = $('qualityStrip');
  const list = $('qualityWarnings');
  strip.textContent = '';
  list.textContent = '';
  if (!q) return;

  const items = [
    { label: 'Samples', value: q.sampleCount, state: '' },
    { label: 'Gaps > 50 ms', value: q.gapCount, state: q.gapCount > 0 ? 'warn' : '' },
    { label: 'Clipped readings', value: q.clippedCount, state: q.clippedCount > 0 ? 'warn' : '' },
    { label: 'Invalid locations', value: q.invalidCount, state: q.invalidCount > 0 ? 'bad' : '' },
    { label: 'Tied timestamps', value: q.duplicateTimeCount, state: q.duplicateTimeCount > 0 ? 'warn' : '' },
    { label: 'Max gap', value: fmt(q.maxGapMs, 0) + ' ms', state: q.maxGapMs > 50 ? 'warn' : '' },
  ];
  items.forEach((it) => {
    const chip = document.createElement('span');
    chip.className = 'q-chip';
    if (it.state) chip.dataset.state = it.state;
    const label = document.createElement('span');
    label.textContent = it.label;
    const val = document.createElement('span');
    val.className = 'q-val';
    val.textContent = it.value == null ? '—' : it.value;
    chip.append(label, val);
    strip.appendChild(chip);
  });

  (q.warnings || []).forEach((w) => {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = w.code || 'warning';
    li.append(code, document.createTextNode(' — ' + (w.message || '')));
    list.appendChild(li);
  });
}

/* ---------------------------------------------------------------- video */
function videoKey(v) { return `${v.camera}::${v.url}`; }

function effectiveOffset(v) {
  if (!v) return null;
  if (v.sync === 'clock' && typeof v.offsetSeconds === 'number' && Number.isFinite(v.offsetSeconds)) {
    return v.offsetSeconds;
  }
  const m = state.videoOffsets.get(videoKey(v));
  return typeof m === 'number' && Number.isFinite(m) ? m : null;
}

function clearVideo() {
  clearTimeout(state.videoLoadTimer);
  $('videoLoading').hidden = true;
  $('videoActions').hidden = true;
  const el = $('videoEl');
  el.pause();
  el.removeAttribute('src');
  try { el.load(); } catch { /* ignore */ }
  hideVideoError();
  $('videoOutside').hidden = true;
  state.videoFollow = false;
  $('videoFollow').checked = false;
  state.videos = [];
  state.videoIndex = 0;
}

function cameraLabel(cam) {
  return CAMERA_LABELS[cam] || cam;
}

function renderVideoSelect() {
  const sel = $('videoSelect');
  const empty = $('videoEmpty');
  sel.textContent = '';
  if (!state.videos.length) {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'No video available';
    sel.appendChild(o);
    sel.disabled = true;
    empty.hidden = false;
    $('videoEmptyMessage').textContent = `No camera footage was supplied for ${state.event?.title || 'this event'}. Its tracking and sensor data are still available.`;
    $('videoAvailability').textContent = 'Tracking-only event · no clips in the supplied dataset.';
    $('videoActions').hidden = true;
    $('videoLoading').hidden = true;
    $('videoFollow').disabled = true;
    $('videoAlignRow').hidden = true;
    updateVideoBadge();
    $('videoMeta').textContent = '';
    return;
  }
  sel.disabled = false;
  $('videoFollow').disabled = false;
  empty.hidden = true;
  $('videoAvailability').textContent = `${state.videos.length} camera clip${state.videos.length === 1 ? '' : 's'} supplied for this event.`;
  $('videoActions').hidden = false;
  state.videos.forEach((v, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = cameraLabel(v.camera);
    o.dataset.camera = v.camera;
    sel.appendChild(o);
  });
}

function selectVideo(i, opts = {}) {
  const v = state.videos[i];
  if (!v) return;
  state.videoIndex = i;
  $('videoSelect').value = String(i);

  const el = $('videoEl');
  el.pause();
  hideVideoError();

  // Decide follow state from *this* clip only — never carry another camera's sync.
  const hasManual = typeof state.videoOffsets.get(videoKey(v)) === 'number';
  if (v.sync === 'clock' && typeof v.offsetSeconds === 'number') state.videoFollow = true;
  else if (hasManual) state.videoFollow = true;
  else state.videoFollow = false;

  $('videoFollow').checked = state.videoFollow;
  el.controls = !state.videoFollow;

  clearTimeout(state.videoLoadTimer);
  $('videoOutside').hidden = true;
  $('videoLoading').hidden = false;
  $('videoLoadingText').textContent = 'Loading camera frame…';
  el.preload = 'auto';
  el.src = v.url;
  $('videoOpen').href = v.url;
  $('videoOpen').title = `Open ${cameraLabel(v.camera)} clip directly`;
  try { el.load(); } catch { /* ignore */ }
  state.videoLoadTimer = setTimeout(() => {
    if (state.videos[state.videoIndex] === v && el.readyState < 2 && !el.error) {
      $('videoLoadingText').textContent = 'Still loading the clip. Try Reload clip or Open video below.';
    }
  }, 12000);

  updateVideoActions();
  updateVideoBadge();
  updateVideoAlignRow();
  updateVideoMeta();
  if (!opts.initial) syncVideoToCursor(true);
}

function updateVideoActions() {
  const el = $('videoEl');
  const button = $('videoPlayPause');
  const playing = state.videoFollow ? state.playing : !el.paused;
  button.textContent = `${playing ? 'Pause' : 'Play'} ${state.videoFollow ? 'synced replay' : 'video'}`;
  button.setAttribute('aria-label', button.textContent);
  button.disabled = !state.videos.length;
}

function refreshVideoLoading() {
  const el = $('videoEl');
  $('videoLoading').hidden = !state.videos.length || !!el.error || el.readyState >= 2;
  if (el.readyState >= 2) clearTimeout(state.videoLoadTimer);
}

function updateVideoBadge() {
  const badge = $('videoSyncBadge');
  const v = state.videos[state.videoIndex];
  if (!v) {
    badge.dataset.sync = 'none';
    badge.textContent = 'No video';
    return;
  }
  if (v.sync === 'clock' && typeof v.offsetSeconds === 'number') {
    badge.dataset.sync = 'clock';
    badge.textContent = `Tracking-clock sync · offset ${fmtSigned(v.offsetSeconds, 2)} s`;
    return;
  }
  if (v.sync === 'clock') {
    badge.dataset.sync = 'manual';
    badge.textContent = 'Tracking clock · offset unavailable';
    return;
  }
  const off = state.videoOffsets.get(videoKey(v));
  badge.dataset.sync = 'manual';
  badge.textContent = typeof off === 'number'
    ? `Manual alignment · offset ${fmtSigned(off, 2)} s`
    : 'Manual alignment · not aligned';
}

function updateVideoAlignRow() {
  const v = state.videos[state.videoIndex];
  const row = $('videoAlignRow');
  if (!v) { row.hidden = true; return; }
  row.hidden = false;
  const off = effectiveOffset(v);
  const input = $('videoOffset');
  input.value = off == null ? '' : off.toFixed(3);
  const isClock = v.sync === 'clock' && typeof v.offsetSeconds === 'number';
  input.disabled = isClock;
  const alignBtn = $('videoAlign');
  alignBtn.disabled = isClock;
  alignBtn.textContent = isClock ? 'Clock-synced' : 'Align frame to cursor';
}

function updateVideoMeta() {
  const v = state.videos[state.videoIndex];
  const el = $('videoEl');
  const parts = [];
  if (v && v.note) parts.push(v.note);
  if (v) {
    parts.push(v.sync === 'clock'
      ? 'Offset comes from the tracking clock.'
      : 'No explicit video clock — align manually, edit the offset, or play independently.');
  }
  if (v && el && Number.isFinite(el.duration) && el.duration > 0) {
    parts.push(`Clip length ${fmt(el.duration, 2)} s.`);
  }
  $('videoMeta').textContent = parts.join(' ');
}

function showVideoError() {
  const overlay = $('videoError');
  const el = $('videoEl');
  const v = state.videos[state.videoIndex];
  overlay.hidden = false;
  $('videoLoading').hidden = true;
  clearTimeout(state.videoLoadTimer);
  const codes = {
    1: 'Loading was aborted.',
    2: 'A network error stopped the clip.',
    3: 'The clip could not be decoded — this browser may lack the codec.',
    4: 'This clip format or source is not supported here.',
  };
  const code = el && el.error ? el.error.code : 0;
  $('videoErrorText').textContent = codes[code] || 'This clip could not be played in the browser.';
  const link = $('videoErrorLink');
  if (v && v.url) { link.href = v.url; link.hidden = false; } else { link.hidden = true; }
}
function hideVideoError() {
  $('videoError').hidden = true;
}

function safePlay(el) {
  const p = el.play();
  if (p && typeof p.catch === 'function') p.catch(() => { /* gesture / codec — ignore */ });
}

function syncVideoToCursor(force) {
  const v = state.videos[state.videoIndex];
  const el = $('videoEl');
  $('videoOutside').hidden = true;
  if (!v || !state.videoFollow) return;
  const off = effectiveOffset(v);
  if (off == null) return; // unaligned manual clip: never claim sync
  if (!el || el.readyState === 0) return;

  const dur = Number.isFinite(el.duration) ? el.duration : null;
  let target = state.time - off;
  if (target < 0 || (dur != null && target > dur)) {
    el.pause();
    $('videoOutside').hidden = false;
    return;
  }
  target = dur != null ? clamp(target, 0, Math.max(0, dur - 0.001)) : Math.max(0, target);
  el.playbackRate = state.rate;

  if (state.playing) {
    if (el.paused) safePlay(el);
    if (Math.abs(el.currentTime - target) > 0.22) el.currentTime = target;
  } else {
    if (!el.paused) el.pause();
    if (force || Math.abs(el.currentTime - target) > 0.02) el.currentTime = target;
  }
}

function followVideoPlay() {
  const v = state.videos[state.videoIndex];
  const el = $('videoEl');
  if (!v || !state.videoFollow || effectiveOffset(v) == null || !el) return;
  syncVideoToCursor(true);
}
function followVideoPause() {
  const v = state.videos[state.videoIndex];
  const el = $('videoEl');
  if (!v || !state.videoFollow || !el) return;
  el.pause();
  syncVideoToCursor(true);
}

/* ---------------------------------------------------------------- playback */
function playTimeline() {
  if (!state.loaded || state.playing) return;
  const [a, b] = activeRange();
  if (state.time >= b - 1e-6) { state.time = a; }
  state.playing = true;
  updatePlayUI();
  state.lastFrame = performance.now();
  state.raf = requestAnimationFrame(tick);
  followVideoPlay();
}

function pauseTimeline(opts = {}) {
  if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
  if (state.playing) state.playing = false;
  updatePlayUI();
  if (!opts.silent) followVideoPause();
}

function togglePlay() {
  if (state.playing) pauseTimeline(); else playTimeline();
}

function tick(now) {
  if (!state.playing) return;
  const dt = Math.min((now - state.lastFrame) / 1000, 0.25) * state.rate;
  state.lastFrame = now;
  const [a, b] = activeRange();
  let t = state.time + dt;
  if (t >= b) {
    t = b;
    setTime(t);
    pauseTimeline();
    return;
  }
  setTime(t);
  state.raf = requestAnimationFrame(tick);
}

function updatePlayUI() {
  updateVideoActions();
  const btn = $('playPause');
  const icon = $('playIcon');
  const label = $('playLabel');
  if (state.playing) {
    icon.textContent = '❚❚';
    btn.setAttribute('aria-label', 'Pause');
    label.textContent = 'Pause';
  } else {
    icon.textContent = '▶';
    btn.setAttribute('aria-label', 'Play');
    label.textContent = 'Play';
  }
}

function stepSample(delta) {
  if (!state.sorted.length) return;
  pauseTimeline();
  let i = (state.sampleIndex < 0 ? 0 : state.sampleIndex) + delta;
  const [a, b] = activeRange();
  while (i >= 0 && i < state.sorted.length) {
    const s = state.sorted[i];
    if (s.t >= a && s.t <= b) { setTime(s.t, { sampleIndex: i }); return; }
    i += delta;
  }
}

function updateWindowToggle() {
  const btn = $('windowToggle');
  const full = state.window === 'full';
  btn.textContent = full ? 'Full window' : 'Focus window';
  btn.setAttribute('aria-pressed', String(full));
  btn.title = full
    ? 'Showing the full recorded window'
    : 'Showing the focus window around the action';
}

function toggleWindow() {
  state.window = state.window === 'focus' ? 'full' : 'focus';
  const [a, b] = activeRange();
  if (trajectory) trajectory.setRange([a, b]);
  if (signals) signals.setRange([a, b]);
  setupScrubber();
  renderMarkers();
  setTime(clamp(state.time, a, b));
  updateWindowToggle();
}

/* ---------------------------------------------------------------- legends */
function updateTrajectoryLegend() {
  const orbit = state.view === 'perspective';
  $('resetView').hidden = !orbit;
  $('trajectoryHint').textContent = orbit
    ? 'Drag to orbit · wheel to zoom · Shift/right-drag to pan · double-click or Reset view to reset. Click a sample to seek.'
    : 'Click a visible sample to jump the shared cursor.';
  const el = $('trajectoryLegend');
  const ds = state.dataset;
  const along = ds === 'catches' ? 'x runs along the nets (catcher near x ≈ 0)' : 'x runs down the pitch (stumps at x = 0)';
  if (state.view === 'side') {
    el.innerHTML = `<span class="lg-key">Side</span> · ${along}, <span class="lg-key">y</span> is height. Ground y = 0.`;
  } else if (state.view === 'top') {
    el.innerHTML = `<span class="lg-key">Top</span> · ${along}, <span class="lg-key">z</span> is lateral.`;
  } else {
    el.innerHTML = `<span class="lg-key">Perspective</span> · relative sketch, not a camera reconstruction.`;
  }
}

function updateSignalsLegend() {
  const el = $('signalsLegend');
  if (state.signalMode === 'overview') {
    el.innerHTML = '<span class="lg-key">Overview</span> · height y (m) and magnitude.';
  } else {
    el.innerHTML = '<span class="lg-key">Axes</span> · ax, ay, az (raw, ≈0.125 per g) and magnitude.';
  }
}

/* ---------------------------------------------------------------- segmented */
function buildSegmented(container, options, isActive, onPick) {
  container.textContent = '';
  options.forEach((o) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.value = o.value;
    b.textContent = o.label;
    b.setAttribute('aria-pressed', String(isActive(o.value)));
    b.addEventListener('click', () => {
      onPick(o.value);
      Array.from(container.querySelectorAll('button')).forEach((x) => {
        x.setAttribute('aria-pressed', String(x.dataset.value === o.value));
      });
    });
    container.appendChild(b);
  });
}

function initSegmented() {
  buildSegmented($('trajectoryTabs'), VIEW_OPTIONS, (v) => v === state.view, (v) => {
    state.view = v;
    if (trajectory) trajectory.setView(v);
    updateTrajectoryLegend();
  });
  buildSegmented($('signalsTabs'), SIGNAL_OPTIONS, (v) => v === state.signalMode, (v) => {
    state.signalMode = v;
    if (signals) signals.setMode(v);
    updateSignalsLegend();
  });
}

function cycleView() {
  const idx = VIEW_OPTIONS.findIndex((o) => o.value === state.view);
  const next = VIEW_OPTIONS[(idx + 1) % VIEW_OPTIONS.length].value;
  state.view = next;
  if (trajectory) trajectory.setView(next);
  document.querySelectorAll('#trajectoryTabs button').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.value === next));
  });
  updateTrajectoryLegend();
}

/* ---------------------------------------------------------------- visuals */
function initVisuals() {
  try {
    trajectory = createTrajectory($('trajectoryCanvas'), (t) => { pauseTimeline(); setTime(t); });
    trajectory.setView(state.view);
  } catch (err) {
    console.error('trajectory init failed', err);
    trajectory = null;
  }
  try {
    signals = createSignals($('signalsCanvas'), (t) => { pauseTimeline(); setTime(t); });
    signals.setMode(state.signalMode);
  } catch (err) {
    console.error('signals init failed', err);
    signals = null;
  }
}

function resizeVisuals() {
  try { if (trajectory) trajectory.resize(); } catch { /* ignore */ }
  try { if (signals) signals.resize(); } catch { /* ignore */ }
}

/* ---------------------------------------------------------------- controls */
function bindControls() {
  $('withVideoOnly').addEventListener('change', e => {
    state.filters.withVideo = e.target.checked;
    renderEventList();
  });
  $('nextVideoEvent').addEventListener('click', () => {
    const list = eventsFor(state.dataset).filter(e => e.videoCount > 0);
    const next = list.find(e => e.id > state.eventId) || list[0];
    if (next) selectEvent(state.dataset, next.id);
  });
  $('videoPlayPause').addEventListener('click', () => {
    if (!state.videos.length) return;
    if (state.videoFollow) togglePlay();
    else {
      const el = $('videoEl');
      if (el.paused) safePlay(el); else el.pause();
    }
  });
  $('videoRetry').addEventListener('click', () => selectVideo(state.videoIndex));
  $('resetView').addEventListener('click', () => trajectory?.resetCamera?.());
  // dataset handled in buildDatasetTabs
  $('searchInput').addEventListener('input', (e) => {
    state.filters.search = e.target.value;
    renderEventList();
  });

  $('playPause').addEventListener('click', togglePlay);
  $('prevSample').addEventListener('click', () => stepSample(-1));
  $('nextSample').addEventListener('click', () => stepSample(1));
  $('rateSelect').addEventListener('change', (e) => {
    state.rate = Number(e.target.value) || 1;
    if (state.videoFollow) $('videoEl').playbackRate = state.rate;
  });
  $('windowToggle').addEventListener('click', toggleWindow);

  $('scrubber').addEventListener('input', (e) => {
    pauseTimeline();
    setTime(parseFloat(e.target.value));
  });

  $('videoSelect').addEventListener('change', (e) => {
    selectVideo(Number(e.target.value));
  });
  $('videoFollow').addEventListener('change', (e) => {
    const v = state.videos[state.videoIndex];
    const el = $('videoEl');
    // Never let "follow" imply a sync we cannot actually compute.
    if (e.target.checked && effectiveOffset(v) == null) {
      e.target.checked = false;
      state.videoFollow = false;
      el.controls = true;
      showBanner('warn', 'This clip has no video clock. Use <strong>Align frame to cursor</strong> to sync it, or keep playing independently.', false);
      return;
    }
    state.videoFollow = e.target.checked;
    el.controls = !state.videoFollow;
    updateVideoActions();
    if (state.videoFollow) {
      clearBanner();
      syncVideoToCursor(true);
    } else {
      el.pause();
      $('videoOutside').hidden = true;
    }
  });
  $('videoAlign').addEventListener('click', () => {
    const v = state.videos[state.videoIndex];
    const el = $('videoEl');
    if (!v) return;
    if (el.readyState === 0) { showBanner('warn', 'The video is not ready yet — wait for it to load, then align.', false); return; }
    const off = state.time - el.currentTime;
    state.videoOffsets.set(videoKey(v), off);
    state.videoFollow = true;
    $('videoFollow').checked = true;
    el.controls = false;
    clearBanner();
    updateVideoBadge();
    updateVideoAlignRow();
    updateVideoActions();
    syncVideoToCursor(true);
  });
  $('videoOffset').addEventListener('change', () => {
    const v = state.videos[state.videoIndex];
    if (!v || (v.sync === 'clock' && typeof v.offsetSeconds === 'number')) return;
    const val = parseFloat($('videoOffset').value);
    if (!Number.isFinite(val)) { updateVideoAlignRow(); return; }
    state.videoOffsets.set(videoKey(v), val);
    state.videoFollow = true;
    $('videoFollow').checked = true;
    $('videoEl').controls = false;
    clearBanner();
    updateVideoBadge();
    updateVideoAlignRow();
    updateVideoActions();
    syncVideoToCursor(true);
  });

  const videoEl = $('videoEl');
  videoEl.muted = true; // never autoplay with sound
  ['loadeddata', 'canplay', 'seeked', 'waiting'].forEach(name => videoEl.addEventListener(name, refreshVideoLoading));
  ['play', 'pause', 'ended'].forEach(name => videoEl.addEventListener(name, updateVideoActions));
  videoEl.addEventListener('loadedmetadata', () => {
    updateVideoMeta();
    if (state.videoFollow) syncVideoToCursor(true);
  });
  videoEl.addEventListener('error', () => {
    if (!videoEl.getAttribute('src')) return;
    showVideoError();
  });

  $('contextToggle').addEventListener('click', () => {
    const body = $('contextBody');
    const hide = !body.hidden;
    body.hidden = hide;
    $('contextToggle').textContent = hide ? 'Show' : 'Hide';
    $('contextToggle').setAttribute('aria-expanded', String(!hide));
  });

  $('sidebarToggle').addEventListener('click', () => {
    const open = document.body.classList.toggle('sidebar-open');
    $('sidebarToggle').setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!document.body.classList.contains('sidebar-open')) return;
    const sidebar = $('sidebar');
    const toggle = $('sidebarToggle');
    if (sidebar.contains(e.target) || toggle.contains(e.target)) return;
    document.body.classList.remove('sidebar-open');
    toggle.setAttribute('aria-expanded', 'false');
  });

  window.addEventListener('resize', debounce(() => {
    resizeVisuals();
    if (window.matchMedia('(min-width: 861px)').matches) {
      document.body.classList.remove('sidebar-open');
    }
  }, 120));

  window.addEventListener('hashchange', () => {
    const h = parseHash();
    if (h && (h.dataset !== state.dataset || h.id !== state.eventId)) selectEvent(h.dataset, h.id);
  });
}

/* ---------------------------------------------------------------- keyboard */
function isEditable(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}
function isButtonLike(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'BUTTON' || tag === 'A' || tag === 'OPTION';
}

function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const active = document.activeElement;
    const key = e.key;

    if (key === ' ' || key === 'Spacebar') {
      // Never hijack space while typing or while a button/link is focused.
      if (isEditable(active) || isButtonLike(active)) return;
      e.preventDefault();
      togglePlay();
      return;
    }
    if (isEditable(active)) return;

    if (key === 'ArrowLeft') { e.preventDefault(); stepSample(-1); }
    else if (key === 'ArrowRight') { e.preventDefault(); stepSample(1); }
    else if (key === 'Home') { e.preventDefault(); pauseTimeline(); setTime(activeRange()[0]); }
    else if (key === 'End') { e.preventDefault(); pauseTimeline(); setTime(activeRange()[1]); }
    else if (key === 'f' || key === 'F') { e.preventDefault(); toggleWindow(); }
    else if (key === 'v' || key === 'V') { e.preventDefault(); cycleView(); }
  });
}

/* ---------------------------------------------------------------- edition */
function applyEditionCopy() {
  const preview = $('previewNotice');
  if (preview) {
    preview.hidden = !isStaticSite;
    if (isStaticSite) {
      preview.textContent = 'Public browser preview: videos are compressed previews that preserve frame timing. Original files and full-resolution media remain local and are not published.';
    }
  }
  const foot = $('pageFoot');
  if (foot) {
    foot.textContent = isStaticSite
      ? 'Browser edition · published training samples and compressed video previews. Original databases and full-resolution media remain local. No model is trained or applied here.'
      : 'Local-only explorer. Training datasets only. No model is trained or applied here.';
  }
  document.title = isStaticSite
    ? 'ARC · Fieldnotes — browser edition'
    : 'ARC · Fieldnotes — local ball-data explorer';
  const desc = document.querySelector('meta[name="description"]');
  if (desc) {
    desc.setAttribute('content', isStaticSite
      ? 'A static browser edition of the ARC ball-data explorer connecting raw ball-tracking positions, sensor signals and compressed preview video. An understanding tool, not a classifier.'
      : 'A local, offline explorer connecting raw ball-tracking positions, sensor signals and available video. An understanding tool, not a classifier.');
  }
  const subtitle = $('storySubtitle');
  if (subtitle && !state.event) {
    subtitle.textContent = isStaticSite
      ? 'Pick a dataset and an event to inspect raw tracking, signals and compressed preview video together.'
      : 'Pick a dataset and an event to inspect raw tracking, signals and video together.';
  }
}

/* ---------------------------------------------------------------- init */
function init() {
  applyEditionCopy();
  initVisuals();
  initSegmented();
  updateTrajectoryLegend();
  updateSignalsLegend();
  bindControls();
  bindKeyboard();
  bindCloserPreviews();
  updatePlayUI();
  buildReadouts();
  checkHealth();
  loadCatalog();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}

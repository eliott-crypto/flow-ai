import { analyze } from './analysis.mjs';
import { cameras, facility, findCamera, sites, zones } from './geography.mjs';
import { CityMap } from './map.mjs';

const $ = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('en');
const num = value => fmt.format(value ?? 0);
const sec = value => Number.isFinite(value) ? value.toFixed(1) : '—';
const duration = value => value == null ? '—' : String(Math.floor(value / 60)).padStart(2, '0') + 'm ' + String(Math.floor(value % 60)).padStart(2, '0') + 's';
const escape = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const inputNumber = value => value === '' ? null : Number(value);
const modules = [
  ['overview', 'Overview'], ['traffic', 'Traffic'], ['flood', 'Flood'], ['safety', 'Safety'],
  ['rescue', 'Emergency'], ['schools', 'Schools'], ['cameras', 'Cameras'], ['lab', 'Lab'],
];
const mapLayers = [
  ['roads', 'Road network', '#9ab5b8', true], ['traffic', 'Congestion & closures', '#ffad71', true],
  ['water', 'Flood extent', '#7babff', true], ['risk', 'Motorcycle exposure', '#ff845c', false],
  ['issues', 'District issues', '#ffc478', true], ['cameras', 'Public camera pins', '#62dfd9', true],
  ['sites', 'Hospitals & schools', '#c0a8f4', true], ['vehicles', 'Simulated vehicles', '#e1eff2', false],
];
const demoTimes = [0, 124, 248, 372, 496, 552, 1012];
const worker = new Worker('/src/worker.mjs', { type: 'module' });
let map;
let earth;
let state;
let tab = 'overview';
let selectedArea = null;
let selectedRoad = null;
let scope = null;
let response = null;
let comparison = null;
let evaluating = false;
let showingCamera = null;
let toastTimer;
let school = sites.schools[0];
let origin = 14;
let hospital = 17;
let privateDetail = false;
let initialTrace = true;
let followMission = false;
let lastFollowPoint;

function send(type, options = {}) {
  if (!earth) return;
  worker.postMessage({ type, ...options });
}

function context(visible = privateDetail) {
  privateDetail = visible;
  send('context', { context: { bounds: scope, selectedRoad, details: visible && $('layer-vehicles').checked } });
}

function toast(text) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = text;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3400);
}

function setImagery(status) {
  $('imagery-status').classList.toggle('confirmed', status === 'satellite');
  $('imagery-status').innerHTML = '<i></i> ' + ({
    satellite: 'SATELLITE IMAGERY', offline: 'OFFLINE ROAD MAP', connecting: 'LOADING SATELLITE', unavailable: 'SATELLITE UNAVAILABLE',
  }[status] ?? 'MAP');
  $('imagery-credit').hidden = status === 'offline' || status === 'unavailable';
}

function setTab(next) {
  tab = next;
  if (tab === 'safety' || tab === 'cameras' || tab === 'flood') {
    const id = { safety: 'risk', cameras: 'cameras', flood: 'water' }[tab];
    $('layer-' + id).checked = true;
    map?.setLayer(id, true);
  }
  for (const button of $('tabs').querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.tab === tab);
    button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
  }
  renderDesk(true);
}

function focusArea(id, fly = true) {
  const zone = zones[id];
  if (!zone) return;
  selectedArea = id;
  selectedRoad = null;
  if (fly) map?.focus(zone, 13);
  context();
  renderDesk(true);
}

function focusRoad(id, fly = false) {
  selectedRoad = id;
  if (fly && id !== null) {
    const shape = earth?.roads[id]?.shape;
    if (shape) {
      const p = shape[Math.floor(shape.length / 2)];
      map?.focus({ lat: p[0], lon: p[1] }, 15);
    }
  }
  context();
  renderDesk(true);
}

function scopeChanged(bounds) {
  scope = bounds;
  selectedArea = null;
  $('clear-area').hidden = !bounds;
  $('area-status').textContent = bounds ? 'Selected map area' : 'Greater Bangkok';
  $('draw').textContent = 'Select map area';
  context();
}

function clearScope() {
  map?.cancelScope();
  scopeChanged(null);
}

function workspaceForSite(id) {
  if (sites.hospitals.includes(id)) {
    hospital = id;
    setTab('rescue');
  } else {
    school = id;
    setTab('schools');
  }
  map?.focus(earth.nodes[id], 14.25);
}

function metricCells(entries) {
  return '<div class="metric-grid">' + entries.map(([label, value]) =>
    '<div><b>' + escape(value) + '</b>' + escape(label) + '</div>').join('') + '</div>';
}

function button(label, action, value, primary = false) {
  return '<button class="action compact' + (primary ? ' primary' : '') + '" data-action="' + action + '"' +
    (value !== undefined ? ' data-value="' + escape(value) + '"' : '') + '>' + escape(label) + '</button>';
}

function reportCard(report) {
  if (!report) return '';
  const components = [['Queue', 38, 'queue'], ['Congestion', 22, 'congestion'], ['Road access', 24, 'access'], ['Safety', 16, 'safety']];
  const camera = findCamera(report);
  return '<section class="mini-card" id="district-detail"><div class="card-head"><h3>' + escape(report.name) +
    '</h3><span class="pill">' + report.score + '/100</span></div><p class="quiet">District pressure · ' + num(report.links) +
    ' road links in scope</p>' + metricCells([['Queued vehicles', num(report.queued)], ['Closed links', num(report.closed)],
      ['Peak road risk', report.peakRisk + '/100'], ['Wet links', num(report.wet)]]) +
    components.map(([label, max, key]) => '<div class="contribution"><span>' + label +
      '</span><div class="bar"><i style="width:' + Math.min(100, report.components[key] / max * 100) +
      '%"></i></div><span>' + report.components[key] + '</span></div>').join('') +
    '<div class="button-row">' + (report.worst >= 0 ? button('Inspect busiest link', 'road', report.worst) : '') +
    (camera ? button('Nearest camera · ' + (camera.meters / 1000).toFixed(1) + ' km', 'camera', camera.camera.id) : '') +
    '</div></section>';
}

function roadCard(road) {
  if (!road || selectedRoad !== road.id) return '';
  return '<section class="mini-card" id="road-detail"><div class="card-head"><h3>' + escape(road.name) +
    '</h3><span class="pill">' + (road.closed ? 'CLOSED' : 'OPEN') + '</span></div><p class="quiet">' + escape(road.zone) +
    ' · OSM way <a href="https://www.openstreetmap.org/way/' + road.osmWay + '" target="_blank" rel="noopener">' + road.osmWay +
    '</a> · ' + num(road.length) + ' m</p>' + metricCells([['Queued', num(road.queue)], ['Model speed', sec(road.modeledSpeed) + ' km/h'],
      ['Model risk', road.risk + '/100'], ['Lane count', road.lanes]]) +
    '<div class="button-row">' + button(road.manual ? 'Reopen link' : 'Close link', 'close', road.id) +
    button(road.obstruction ? 'Clear obstruction' : 'Add obstruction', 'obstruction', road.id) +
    button('Dispatch from here', 'road-rescue', road.from) + '</div></section>';
}

function alerts() {
  let rows = state.reports;
  const field = { traffic: 'queued', safety: 'peakRisk', flood: 'closed' }[tab];
  if (field) rows = [...rows].sort((a, b) => b[field] - a[field] || b.score - a.score);
  return '<section class="desk-section"><div class="section-label">' + ({ flood: 'ROAD ACCESS BY AREA', safety: 'MODEL RISK BY AREA',
    traffic: 'QUEUE BY AREA' }[tab] ?? 'RANKED DISTRICT ISSUES') + '</div>' +
    (rows.length ? rows.map((report, index) =>
      '<button class="list-row" data-action="area" data-value="' + report.id + '"><span class="rank">' + String(index + 1).padStart(2, '0') +
      '</span><span class="row-title">' + escape(report.name) + '<small>' + num(report.queued) + ' queued · ' + num(report.closed) +
      ' closed · risk ' + report.peakRisk + '</small></span><span class="score">' + (field ? num(report[field]) : report.score) +
      '</span><span class="chevron" aria-hidden="true">›</span></button>').join('')
      : '<p class="note">No modelled roads inside the selected area.</p>') + '</section>';
}

function slider(label, param, min, max, step, unit = '') {
  const value = state.parameters[param];
  return '<label class="field">' + label + ' <b>' + value + unit + '</b><input aria-label="' + label +
    '" type="range" data-param="' + param + '" data-unit="' + unit + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '"></label>';
}

function selectSite(label, id, selected, options) {
  return '<label class="field" for="' + id + '">' + label + '<select id="' + id + '">' +
    options.map(option => '<option value="' + option + '"' + (option === selected ? ' selected' : '') + '>' +
      escape(earth.nodes[option]?.name ?? 'Road junction') + '</option>').join('') + '</select></label>';
}

function controls() {
  if (tab === 'flood') return '<section class="mini-card"><h3>Rainfall scenario</h3>' +
    slider('Rainfall intensity', 'rain', 0, 1, 0.01) + slider('Road closure threshold', 'closure', 0.3, 0.9, 0.01) +
    '<div class="button-row">' + button('Trigger flash flood', 'rain', 0.92, true) + button('Clear rain', 'rain', 0) +
    '</div></section>';
  if (tab === 'safety') return '<section class="mini-card"><h3>Motorcycle exposure</h3><p class="quiet">Relative indicator based on density, queues, exposure to water and visibility.</p>' +
    slider('Visibility', 'visibility', 0.2, 1, 0.01) + '<div class="button-row">' + button('Apply conflict calming', 'apply', 'calm', true) + '</div></section>';
  if (tab === 'traffic') return '<section class="mini-card"><h3>Network operations</h3>' +
    metricCells([['Trips / minute', num(state.metrics.throughput)], ['Completions', num(state.metrics.completed)],
      ['Delay hours', sec(state.metrics.delay / 3600)], ['Mean travel', duration(state.metrics.meanTravel)]]) +
    '<div class="button-row">' + button('Coordinate signals', 'apply', 'traffic', true) + '</div></section>';
  if (tab === 'rescue') {
    const dispatch = state.emergency;
    const options = [...new Set([origin, ...sites.dispatchOrigins])];
    const status = dispatch ? (dispatch.arrived == null ? 'En route / awaiting entry' : 'Arrived') : 'Ready to dispatch';
    return '<section class="mini-card"><h3>Ambulance dispatch</h3>' + selectSite('Origin', 'from-select', origin, options) +
      selectSite('Hospital', 'hospital-select', hospital, sites.hospitals) +
      '<div class="button-row">' + button('Dispatch', 'dispatch', undefined, true) + button('Enable green corridor', 'apply', 'priority') +
      (dispatch?.position ? button(followMission ? 'Stop following' : 'Follow ambulance', 'follow') : '') +
      '</div><div class="desk-section"><p class="micro">' + status.toUpperCase() + '</p>' + metricCells([
        ['Baseline estimate', duration(dispatch?.estimate ?? null)], ['Actual trip', duration(state.metrics.missionSeconds)],
        ['Priority crossings', num(dispatch?.priorityCrossings)], ['Detours', num(dispatch?.reroutes)],
      ]) + '</div></section>';
  }
  if (tab === 'schools') return '<section class="mini-card"><h3>School pickup demand</h3>' +
    selectSite('School', 'school-select', school, sites.schools) + slider('Synthetic pickups', 'schoolSize', 50, 400, 10) +
    '<div class="button-row">' + button('Start pickup', 'school', undefined, true) + button('Stagger and disperse', 'apply', 'school') +
    '</div>' + metricCells([['Participants', num(state.school?.total)], ['On network / departed', num(state.school?.released)],
      ['Curb arrivals', num(state.school?.arrived)], ['Queue exposure, min', sec(state.metrics.schoolWait / 60)]]) + '</section>';
  if (tab === 'lab') return '<section class="mini-card"><h3>Scenario lab</h3>' +
    slider('Network demand', 'demand', 0.15, 2, 0.05, '×') + slider('Motorcycle share', 'motorcycle', 0, 0.8, 0.01) +
    slider('Road capacity', 'capacity', 0.5, 1.5, 0.05, '×') + slider('Signal cycle', 'cycle', 36, 120, 4, 's') +
    '<div class="button-row">' + button('Run matched trials', 'trials', undefined, true) +
    (comparison ? button('Last results', 'results') : '') + '</div></section>';
  return '';
}

function cameraDirectory() {
  return '<section class="desk-section"><div class="section-label">PUBLIC STREET CAMERAS</div>' +
    cameras.map(camera => '<button class="list-row" data-action="camera" data-value="' + camera.id +
      '"><span class="row-title">' + escape(camera.name) + '<small>' + escape(camera.kind + ' · ' + camera.provider) +
      '</small></span><span class="chevron">›</span></button>').join('') +
    '</section><p class="quiet">Camera availability and timestamps come from each publisher. Map positions are approximate.</p>';
}

function answerCard() {
  return response ? '<section class="mini-card" id="analysis-answer"><div class="card-head"><p class="micro">ANALYST ANSWER</p>' +
    '<button class="link-button" data-action="clear-answer">Clear</button></div><h3>' + escape(response.title) + '</h3>' +
    '<p class="note">' + escape(response.text) + '</p><div class="button-row">' +
    (response.road !== undefined ? button('Inspect road', 'road', response.road) : '') +
    (response.camera ? button('Open camera', 'camera', response.camera, true) : '') + '</div></section>' : '';
}

function renderDesk(force = false) {
  if (!state) return;
  if (!force && $('desk-content').contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  const report = state.reports.find(item => item.id === selectedArea);
  const body = answerCard() + roadCard(state.selectedRoad) + (tab === 'cameras' ? cameraDirectory() :
    controls() + reportCard(report) + (tab !== 'lab' && tab !== 'schools' && tab !== 'rescue' ? alerts() : ''));
  $('desk-content').innerHTML = body;
}

function modal(title, kicker, body) {
  const dialog = $('modal');
  $('dialog-body').innerHTML = '<div class="dialog-top"><div><p class="eyebrow">' + escape(kicker) + '</p><h2>' + escape(title) +
    '</h2></div><button class="action compact" data-modal="close" aria-label="Close dialog">Close</button></div><div class="dialog-content">' +
    body + '</div>';
  if (!dialog.open) dialog.showModal();
}

function showCamera(id) {
  const camera = cameras.find(candidate => candidate.id === id);
  if (!camera) return;
  showingCamera = camera;
  if (camera.lon) map?.focus(camera, 15.2);
  const video = camera.video ? '<div class="camera-player-shell" id="player-shell"><button class="action primary" data-modal="video">Play public video</button></div>'
    : id === 'doh' ? '<div class="camera-player-shell" id="player-shell"><button class="action primary" data-modal="agency">Load CCTV viewer</button></div>' : '';
  modal(camera.name, camera.kind, video + '<p class="note">' + escape(camera.provider) +
    ' · ' + escape(camera.area) + '</p><p class="quiet">' + (camera.video ? 'The embedded YouTube player connects to the publisher when you press Play.'
      : 'Camera footage and image freshness are provided by the publisher.') +
    '</p><p><a href="' + escape(camera.page) + '" target="_blank" rel="noopener">Open publisher ↗</a></p>');
}

function showSources() {
  modal('Sources and coverage', 'FLOW BANGKOK', '<section class="mini-card"><h3>Road geometry</h3><p class="note">Snapshot ' +
    escape(earth?.source.snapshot) + ' · ' + num(earth?.roads.length) +
    ' directed road segments. Arterials, tertiary roads and some local connections inside the metro extract. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a></p></section>' +
    '<section class="mini-card"><h3>Satellite and camera providers</h3><p class="note">Esri World Imagery for basemap display under <a href="https://www.esri.com/en-us/legal/terms/web-site-service" target="_blank" rel="noopener">Esri’s service terms</a>. Street video uses the publisher’s player. Agency CCTV is available through public provider directories.</p></section>' +
    '<section class="mini-card"><h3>Analysis model</h3><p class="note">Traffic, road closures, rainfall, emergency trips and school pickup are seeded simulations. The district index adds queue (38), busy roads (22), road access (24) and peak model risk (16) points. Areas group road links by geographic proximity.</p></section>' +
    '<p class="quiet">Inspired by the map-first, layered workflow in <a href="https://github.com/bilawalsidhu/gods-eye-view" target="_blank" rel="noopener">God’s Eye View</a>.</p>');
}

function showResults(data = comparison) {
  if (!data) return;
  const values = [
    ['Ambulance trip', 'journey', duration, true], ['Average delay / trip', 'loss', value => sec(value) + ' s', true],
    ['Completed journeys', 'completed', num, false], ['Mean queue', 'queue', sec, true],
    ['Motorcycle exposure', 'exposure', sec, true], ['Reachable anchor pairs', 'reachable', num, false],
  ];
  modal('Intervention comparison', 'MATCHED SIMULATION TRIALS', '<p class="note"><b>' + escape(data.best.name) +
    '</b> · ' + (data.horizon / 60) + ' simulated minutes per run · same seeded demand, cohort and starting state.</p>' +
    '<table class="results-table"><thead><tr><th>MEASURE</th><th>BASELINE</th><th>SELECTED</th></tr></thead><tbody>' +
    values.map(([label, field, formatting, lower]) => {
      const before = data.baseline[field], after = data.best[field];
      const tone = before == null || after == null || before === after ? '' : ((after < before) === lower ? 'good' : 'worse');
      return '<tr><td>' + label + '</td><td>' + formatting(before) + '</td><td class="' + tone + '">' + formatting(after) + '</td></tr>';
    }).join('') + '</tbody></table><div class="mini-card"><h3>Candidate evidence</h3>' +
    data.outcomes.map(candidate => '<p class="quiet">' + escape(candidate.name) + ' · score ' + sec(candidate.score) +
      ' · ' + num(candidate.completed) + '/' + num(candidate.cohort) + ' completed' +
      (candidate.eligible ? '' : ' · filtered by access or emergency guardrail') + '</p>').join('') + '</div>' +
    '<div class="button-row"><button class="action primary" data-modal="apply">Apply selected plan</button>' +
    '<button class="action" data-modal="export">Export comparison</button></div>');
}

function updateTimeline() {
  const t = state.metrics.time;
  const time = 15 * 3600 + 30 * 60 + t;
  const format = number => String(number).padStart(2, '0');
  $('clock').textContent = format(Math.floor(time / 3600) % 24) + ':' + format(Math.floor(time / 60) % 60) + ':' + format(time % 60);
  $('timeline-time').textContent = '+' + duration(t);
  $('timeline-name').textContent = state.demo?.name.toUpperCase() ?? 'SCENARIO CLOCK';
  const horizon = state.demo ? 1012 : Math.max(1200, Math.ceil((t + 1) / 600) * 600);
  $('progress').style.width = Math.min(100, (t / horizon) * 100) + '%';
  $('stage-points').innerHTML = state.demo ? demoTimes.map(time =>
    '<i style="left:' + Math.min(99.4, time / horizon * 100) + '%"></i>').join('') : '';
  $('next').hidden = !state.demo || state.demo.act >= 6;
  $('next').textContent = state.demo?.pauseAt != null ? 'Optimise city' : 'Next act';
  $('next').disabled = evaluating;
  $('demo').textContent = state.demo ? 'Restart demo' : 'Start demo';
  $('play').textContent = state.playing ? 'Pause' : 'Play';
  $('play').setAttribute('aria-label', state.playing ? 'Pause simulation' : 'Play simulation');
  $('speed').value = state.speed;
}

function updateState(data) {
  const first = !state;
  state = data;
  $('active-count').textContent = num(state.metrics.active);
  $('queue-count').textContent = num(state.metrics.queue);
  $('delay-count').textContent = sec(state.metrics.meanDelay);
  $('open-count').textContent = num(state.metrics.open);
  $('compare').disabled = evaluating;
  $('compare').textContent = evaluating ? 'Testing plans…' : 'Compare plans';
  $('demo').disabled = false;
  map?.update(state);
  if (followMission && state.emergency?.position) {
    const point = state.emergency.position.join(',');
    if (point !== lastFollowPoint) {
      lastFollowPoint = point;
      map?.follow(state.emergency.position);
    }
  }
  if (!state.emergency?.position) followMission = false;
  updateTimeline();
  renderDesk(first);
  if (initialTrace) {
    initialTrace = false;
    document.documentElement.dataset.ready = 'true';
  }
}

$('layer-list').innerHTML = mapLayers.map(([id, label, accent, visible]) =>
  '<label class="layer-row"><i style="--accent:' + accent + '"></i>' + label +
  '<input type="checkbox" id="layer-' + id + '" data-layer="' + id + '"' + (visible ? ' checked' : '') + '></label>').join('');
$('tabs').innerHTML = modules.map(([id, label]) => '<button data-tab="' + id + '" aria-pressed="' + (id === tab) +
  '" class="' + (id === tab ? 'active' : '') + '">' + label + '</button>').join('');
$('tabs').addEventListener('click', event => { const id = event.target.closest('[data-tab]')?.dataset.tab; if (id) setTab(id); });
$('layer-list').addEventListener('change', event => {
  const id = event.target.dataset.layer;
  if (!id) return;
  map?.setLayer(id, event.target.checked);
  if (id === 'vehicles') context();
});
$('map-mode').addEventListener('click', event => {
  const choice = event.target.closest('[data-mode]');
  if (!choice) return;
  for (const button of $('map-mode').children) {
    button.classList.toggle('active', button === choice);
    button.setAttribute('aria-pressed', String(button === choice));
  }
  map?.applyMode(choice.dataset.mode);
});

$('desk-content').addEventListener('click', event => {
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const val = action.dataset.value;
  switch (action.dataset.action) {
    case 'area': focusArea(Number(val)); break;
    case 'road': focusRoad(Number(val), true); break;
    case 'camera': showCamera(val); break;
    case 'close': send('close', { id: Number(val) }); break;
    case 'obstruction': send('obstruction', { id: Number(val) }); break;
    case 'rain': send('parameter', { name: 'rain', value: Number(val) }); break;
    case 'road-rescue': origin = Number(val); setTab('rescue'); break;
    case 'dispatch': send('dispatch', { from: origin, to: hospital }); if (earth.nodes[origin]) map?.focus(earth.nodes[origin], 13.8); break;
    case 'follow':
      followMission = !followMission;
      lastFollowPoint = undefined;
      if (followMission && state.emergency?.position) {
        map?.focus({ lon: state.emergency.position[0], lat: state.emergency.position[1] }, 15.1);
      }
      renderDesk(true);
      break;
    case 'school': send('school', { site: school }); map?.focus(earth.nodes[school], 14.2); break;
    case 'apply': send('apply', { strategy: { calm: { calm: true }, priority: { priority: true },
      school: { stagger: true, annex: true }, traffic: { adaptive: true, coordinate: true, clear: true, distribute: true } }[val] });
      toast('Intervention applied in simulation'); break;
    case 'clear-answer': response = null; renderDesk(true); break;
    case 'trials': if (!evaluating) send('trials'); break;
    case 'results': showResults(); break;
  }
});
$('desk-content').addEventListener('input', event => {
  if (event.target.dataset.param) event.target.parentElement.querySelector('b').textContent = event.target.value + event.target.dataset.unit;
});
$('desk-content').addEventListener('change', event => {
  if (event.target.dataset.param) send('parameter', { name: event.target.dataset.param, value: inputNumber(event.target.value) });
  if (event.target.id === 'school-select') school = Number(event.target.value);
  if (event.target.id === 'from-select') origin = Number(event.target.value);
  if (event.target.id === 'hospital-select') hospital = Number(event.target.value);
});
$('analyst').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('question').value.trim();
  if (!question || !state) return;
  response = analyze(question, state, selectedArea);
  if (response.area !== undefined) focusArea(response.area);
  if (response.point) map?.focus(response.point);
  renderDesk(true);
  $('desk-content').scrollTop = 0;
});

$('modal').addEventListener('close', () => { $('dialog-body').textContent = ''; showingCamera = null; });
$('modal').addEventListener('click', event => {
  const action = event.target.closest('[data-modal]')?.dataset.modal;
  if (action === 'close') $('modal').close();
  if (action === 'video' || action === 'agency') {
    const iframe = document.createElement('iframe');
    iframe.title = showingCamera.name;
    iframe.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.src = action === 'agency' ? showingCamera.page : 'https://www.youtube-nocookie.com/embed/' + showingCamera.video + '?autoplay=1&mute=1';
    $('player-shell').replaceChildren(iframe);
  }
  if (action === 'apply' && comparison) {
    send('apply', { strategy: comparison.best.strategy });
    $('modal').close();
    toast('Selected plan applied to the current simulation');
  }
  if (action === 'export' && comparison) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(comparison, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'FLOW-comparison.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});

$('fit').onclick = () => { followMission = false; map?.fitMetro(); };
$('home').onclick = () => { followMission = false; clearScope(); selectedArea = null; selectedRoad = null; context(); map?.reset(); renderDesk(true); };
$('tilt').onclick = () => map?.pitch();
$('zoom-in').onclick = () => map?.zoom(1);
$('zoom-out').onclick = () => map?.zoom(-1);
$('draw').onclick = () => map?.beginScope();
$('clear-area').onclick = clearScope;
$('sources').onclick = showSources;
$('play').onclick = () => send('play');
$('speed').onchange = () => send('speed', { speed: Number($('speed').value) });
$('compare').onclick = () => { if (!evaluating) send('trials'); };
$('next').onclick = () => send('next');
$('reset').onclick = () => { response = null; selectedRoad = null; selectedArea = null; comparison = null; clearScope(); send('reset'); map?.reset(); };
$('demo').onclick = () => { response = null; selectedRoad = null; selectedArea = null; clearScope(); send('demo'); };
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('modal').open) clearScope();
  if (event.code === 'Space' && event.target === document.body && !$('modal').open) {
    event.preventDefault();
    send('play');
  }
});

worker.onmessage = ({ data }) => {
  switch (data.type) {
    case 'state': updateState(data); break;
    case 'evaluating':
      evaluating = true;
      document.documentElement.dataset.evaluating = 'true';
      $('compare').disabled = true;
      $('compare').textContent = 'Testing plans…';
      $('next').disabled = true;
      break;
    case 'trials':
      comparison = data.comparison;
      evaluating = false;
      document.documentElement.dataset.evaluating = 'false';
      if (data.open) showResults();
      else toast(comparison.best.name + ' selected');
      break;
    case 'show-results': showResults(data.comparison); break;
    case 'act':
      if (data.act === 0 || data.act === 2) map?.reset();
      if (data.place !== null) map?.focus(earth.nodes[data.place], 13.7);
      setTab(({ 0: 'overview', 1: 'schools', 2: 'flood', 3: 'safety', 4: 'rescue', 5: 'overview', 6: 'lab' })[data.act]);
      toast(data.name);
      break;
    case 'notice': toast(data.text); break;
    case 'error':
      evaluating = false;
      $('compare').disabled = false;
      $('compare').textContent = 'Compare plans';
      toast('Simulation error: ' + data.message);
      break;
  }
};
worker.onerror = event => { $('load-message').textContent = event.message || 'Simulation could not start.'; $('load-message').hidden = false; };

async function boot() {
  try {
    const request = await fetch('/data/roads.json');
    if (!request.ok) throw new Error('The bundled OpenStreetMap extract is missing.');
    earth = await request.json();
    try {
      map = new CityMap(earth, {
        area: focusArea, camera: showCamera, road: focusRoad, site: workspaceForSite, scope: scopeChanged,
        scopeInstruction: first => {
          $('area-status').textContent = first ? 'Click the first corner on the map.' : 'Click the opposite corner.';
          $('draw').textContent = 'Selecting…';
        },
        cursor: at => { $('coords').textContent = at.lat.toFixed(4) + '° N · ' + at.lng.toFixed(4) + '° E'; },
        imagery: setImagery, viewport: context,
        ready: () => { $('load-message').hidden = true; context(map.detail()); },
      });
    } catch {
      $('load-message').textContent = 'WebGL is unavailable. The analysis desk and simulation still work.';
      setImagery('offline');
    }
    send('load', { earth });
  } catch (error) {
    $('load-message').textContent = error.message;
  }
}
boot();

import { interpretToolQuestion } from './analyst-tools.mjs';
import { analyze } from './analysis.mjs';
import { cameras, facility, findCamera, sites, zones } from './geography.mjs';
import { CityMap } from './map.mjs';
import { configureSearch, drawCheckbox } from './easy-ui.mjs';
import { maximumRain } from './live-data.mjs';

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
  ['water', 'Simulated flood', '#7babff', true], ['risk', 'Motorcycle exposure', '#ff845c', false],
  ['issues', 'District issues', '#ffc478', true], ['cameras', 'Public camera pins', '#62dfd9', true],
  ['sites', 'Hospitals & schools', '#c0a8f4', true], ['vehicles', 'Street-level vehicles', '#7d91ad', true],
  ['weather', 'Weather stations', '#3a86e1', false], ['gauges', 'Road water gauges', '#005ac9', false],
  ['canals', 'Canal water levels', '#13a9a0', false], ['river', 'Chao Phraya levels', '#4267bd', false],
  ['rain', 'Rainfall stations', '#7657c8', false], ['reports', 'Public reports (unverified)', '#d1842f', false],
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
let viewportBounds = null;
let drawFlood = false;
let weather = null;
let roadWater = null;
const popnix = { canals: null, river: null, rain: null, reports: null };
let roadReading = null;
let roadReadingId = null;
let scoreHistory = [];
let scoreTime = -1;
const bangkokClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', timeStyle: 'medium' });
const bangkokWall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric',
  month: 'short', hour: '2-digit', minute: '2-digit' });
let initialTrace = true;
let followMission = false;
let lastFollowPoint;
let analystRequest = 0;

function send(type, options = {}) {
  if (!earth) return;
  worker.postMessage({ type, ...options });
}

function context(viewport = viewportBounds) {
  viewportBounds = viewport;
  send('context', { context: { bounds: scope, selectedRoad, details: Boolean(viewport) && $('layer-vehicles').checked, viewport } });
}

function toast(text) {
  clearTimeout(toastTimer);
  $('toast').hidden = false;
  $('toast').textContent = text;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3400);
}

function setImagery(status) {
  $('imagery-status').classList.toggle('confirmed', status === 'satellite' || status === 'street');
  $('imagery-status').textContent = ({
    street: 'Street map', satellite: 'Satellite imagery', offline: 'Offline road map',
    connecting: 'Loading satellite', unavailable: 'Satellite unavailable',
  })[status] ?? 'Map';
  $('imagery-credit').hidden = status !== 'satellite';
  $('street-credit').hidden = status !== 'street';
}

async function refreshWeather() {
  try {
    const request = await fetch('/api/weather', { signal: AbortSignal.timeout(8500) });
    if (!request.ok) throw new Error('Weather unavailable');
    weather = await request.json();
  } catch {
    weather = { status: 'unavailable', readings: [], refreshDelayed: true };
  }
  const reading = weather.readings[0];
  $('weather-value').textContent = reading ? Math.round(reading.celsius) + '°C' : 'Weather';
  $('weather-description').textContent = reading
    ? (reading.status === 'stale' ? 'Stale · ' : '') + reading.name + ' · ' + reading.ageMinutes + 'm ago'
    : 'Observations unavailable';
  const glyph = $('weather').querySelector('.weather-glyph');
  glyph.textContent = reading && /RA|TS/.test(reading.condition ?? '') ? '☔︎' : '☁';
  $('weather').dataset.status = weather.status;
  map?.showWeather(weather.readings);
}

function showWeather() {
  const readings = weather?.readings ?? [];
  modal('Airport weather observations', 'OBSERVED · NOAA AVIATION WEATHER CENTER', readings.length
    ? readings.map(row => '<section class="mini-card"><h3>' + escape(row.name) + ' · ' + escape(row.station) +
      '</h3><p class="note">' + row.celsius + '°C · ' + (row.windKt ?? '—') + ' kt wind · ' +
      escape(row.condition ?? 'No weather code reported') + '</p><p class="quiet">' +
      escape(bangkokClock.format(row.time)) + ' ICT · ' + row.ageMinutes + ' minutes ago · ' + row.status +
      '</p><p class="quiet">' + escape(row.raw ?? '') + '</p></section>').join('')
      + (weather.refreshDelayed ? '<p class="quiet">The upstream refresh failed. Showing the most recent response.</p>' : '')
      + '<p class="quiet">Station readings describe conditions at the airports. <a href="https://aviationweather.gov/data/api/" target="_blank" rel="noopener">NOAA data source ↗</a></p>'
    : '<p class="note">No airport observations are available right now.</p><p><a href="https://weather.bangkok.go.th/Rain" target="_blank" rel="noopener">BMA rainfall station dashboard ↗</a></p>');
}

async function refreshRoadWater() {
  try {
    const request = await fetch('/api/road-water', { signal: AbortSignal.timeout(8500) });
    if (!request.ok) throw new Error('Road water gauges unavailable');
    roadWater = await request.json();
  } catch {
    roadWater = { status: 'unavailable', gauges: [] };
  }
  map?.showGauges(roadWater.gauges);
  renderDesk();
}

async function refreshPopnix() {
  await Promise.all(Object.entries({ canals: 'canals', river: 'river', rain: 'rain', reports: 'reports' }).map(async ([kind, endpoint]) => {
    try {
      const response = await fetch('/api/popnix/' + endpoint, { signal: AbortSignal.timeout(9000) });
      if (!response.ok) throw new Error('Unavailable');
      popnix[kind] = await response.json();
    } catch { popnix[kind] ??= { status: 'unavailable', readings: [], refreshDelayed: true, checkedAt: null }; popnix[kind].refreshDelayed = true; }
    map?.showPopnix(kind, popnix[kind].readings);
  }));
  renderDesk();
}

function showPopnix(kind, id) {
  const row = popnix[kind]?.readings.find(item => item.id === String(id));
  if (!row) return;
  const report = kind === 'reports';
  const value = kind === 'canals' || kind === 'river' ? row.level + ' m MSL'
    : kind === 'rain' ? [row.r1h, row.r3h, row.r24h].map((v, i) => (v == null ? '—' : v + ' mm') + ' / ' + [1, 3, 24][i] + 'h').join(' · ')
      : ['Reported dry', 'Ankle', 'Mid-calf', 'Knee', 'Waist or higher'][row.depth];
  modal(row.name, report ? 'PUBLIC REPORT · UNVERIFIED' : 'MEASURED OBSERVATION · ' + kind.toUpperCase(),
    '<section class="mini-card"><p class="note">' + escape(value) + (row.diff == null ? '' : ' · ' + row.diff + ' m from bank') + (row.trend ? ' · trend ' + row.trend : '') + '</p>' +
    '<p class="quiet">' + bangkokWall.format(row.measuredAt) + ' ICT · ' + row.ageMinutes + ' minutes ago · ' + escape(row.status) + (report ? ' · UNVERIFIED · ' + row.count + ' report(s)' : '') + '</p>' +
    '<p class="quiet">Data: Drainage and Sewerage Department, Bangkok Metropolitan Administration, via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>' +
    (kind === 'river' || kind === 'rain' ? ' · Hydro-Informatics Institute (HII)' : '') + '. ' +
    (report ? 'User-submitted and unverified; not a sensor measurement.' : 'Point measurement applies only at this station.') + '</p></section>');
}

function popnixSummary() {
  const measured = ['canals', 'river', 'rain'].flatMap(k => popnix[k]?.readings ?? []);
  const readings = [...measured, ...(roadWater?.gauges ?? [])];
  const fresh = readings.filter(x => x.status === 'observed').length, stale = readings.filter(x => x.status === 'stale').length;
  const rainRows = popnix.rain?.readings ?? [];
  const maxRain = key => {
    const result = maximumRain(rainRows, key);
    return result.status === 'observed' ? result.value.toFixed(1) + ' mm max' : result.status === 'stale' ? 'Stale' : 'Unavailable';
  };
  const canals = popnix.canals?.readings ?? [], rivers = popnix.river?.readings ?? [];
  const maxLevel = rows => {
    const valid = rows.filter(x => Number.isFinite(x.level) && x.status === 'observed');
    return valid.length ? ' · max ' + Math.max(...valid.map(x => x.level)).toFixed(2) + ' m MSL' : '';
  };
  const trends = ['up', 'down', 'flat'].map(trend => rivers.filter(x => x.status === 'observed' && x.trend === trend).length + ' ' + trend).join(' · ');
  const latest = [roadWater?.lastSuccessAt, ...Object.values(popnix).map(x => x?.lastSuccessAt)].filter(Boolean).sort((a,b)=>b-a)[0];
  const row = (kind, title, text) => '<p class="quiet"><b>' + title + ':</b> ' + text + ' <button class="link-button" data-layer-enable="' + kind + '">Show</button></p>';
  return '<section class="mini-card"><div class="card-head"><h3>Live flood intelligence</h3><span class="pill">Observed feeds</span></div><p class="note">' + fresh + ' fresh · ' + stale + ' stale measurements</p>' +
    row('gauges','Road flooding',(roadWater?.gauges ?? []).filter(x=>x.status==='observed' && x.depth>=5).length+' measured wet sites') +
    row('canals','Canal water levels',canals.length+' stations · '+canals.filter(x=>x.threshold==='warn'||x.threshold==='crit').length+' at warning/critical'+maxLevel(canals)) + row('river','Chao Phraya',rivers.filter(x=>x.status==='observed').length+' fresh · '+trends+maxLevel(rivers)) +
    row('rain','Rainfall max 1h / 3h / 24h',[maxRain('r1h'),maxRain('r3h'),maxRain('r24h')].join(' · ')) + row('reports','Public reports',(popnix.reports?.readings ?? []).length+' unverified areas') +
    '<p class="quiet">Last successful refresh: ' + (latest ? bangkokWall.format(latest) + ' ICT' : 'not yet available') + '</p><p class="quiet">Data: Drainage and Sewerage Department, Bangkok Metropolitan Administration, via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>. River and rainfall also include HII. Public reports are unverified, not measurements.</p></section>';
}

function gaugeSummary() {
  if (!roadWater) return 'Checking road water gauges';
  if (roadWater.status !== 'observed') return roadWater.status === 'stale' ? 'Road water readings are stale' : 'Road water readings unavailable';
  const fresh = roadWater.gauges.filter(gauge => gauge.status === 'observed');
  return num(fresh.length) + ' fresh road gauges · ' + num(fresh.filter(gauge => gauge.depth >= 5).length) + ' at ≥5 cm';
}

function showRoadWater(id) {
  const all = roadWater?.gauges ?? [];
  const gauge = all.find(item => item.id === id);
  const ordered = gauge ? [gauge] : [...all].sort((a, b) =>
    Number(b.status === 'observed') - Number(a.status === 'observed') || (b.depth ?? -1) - (a.depth ?? -1));
  const rows = ordered.map(item => '<tr><td><button class="link-button" data-modal="locate-gauge" data-gauge="' +
    escape(item.id) + '">' + escape(item.name) + '</button></td><td>' +
    (item.depth === null ? '—' : (item.atLeast ? '≥' : '') + num(item.depth) + ' cm') + '</td><td>' +
    bangkokWall.format(item.measuredAt) + ' ICT · ' + escape(item.status) + '</td></tr>').join('');
  modal(gauge?.name ?? 'Road water observations', 'POINT MEASUREMENTS · BANGKOK', '<p class="note">' + escape(gaugeSummary()) +
    (roadWater?.refreshDelayed ? ' · Provider refresh delayed' : '') + '</p>' +
    '<p class="quiet">Readings apply at the sensor location. Data from the Drainage and Sewerage Department, Bangkok Metropolitan Administration, via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>.</p>' +
    (rows ? '<div class="button-row"><button class="action compact" data-modal="map-gauges">Show gauges on map</button></div>' +
      '<table class="results-table"><thead><tr><th>Station</th><th>Depth</th><th>Measured</th></tr></thead><tbody>' + rows + '</tbody></table>' : ''));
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
  roadReading = null;
  roadReadingId = null;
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
  if (drawFlood) {
    drawFlood = false;
    if (bounds) send('flood-area', { bounds });
    map?.setScope(scope);
    $('area-status').textContent = scope ? 'Selected map area' : 'Greater Bangkok';
    $('draw').textContent = 'Select map area';
    return;
  }
  if (scope !== bounds) {
    scoreHistory = [];
    scoreTime = -1;
  }
  scope = bounds;
  selectedArea = null;
  $('clear-area').hidden = !bounds;
  $('area-status').textContent = bounds ? 'Selected map area' : 'Greater Bangkok';
  $('draw').textContent = 'Select map area';
  context();
}

function clearScope() {
  drawFlood = false;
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
      ['Model risk', road.risk + '/100'], ['Model capacity', road.capacity + ' vehicles']]) +
    (road.signal ? '<p class="quiet">Downstream signal · ' + (road.signal.phase < 0 ? 'clearance' :
      road.signal.phase === road.signal.approach ? 'green for this approach' : 'held') + ' · ' + road.signal.queued + ' queued</p>' : '') +
    (road.drawnFlood ? '<p class="quiet">This segment falls inside the drawn flood scenario.</p>' : '') +
    '<label class="field">Hypothetical capacity <b>' + road.capacityFactor + '×</b><input aria-label="Road capacity adjustment" type="range" data-road-capacity="' + road.id +
      '" data-unit="×" min="0.25" max="2" step=".05" value="' + road.capacityFactor + '"></label>' +
    (roadReadingId === road.id && roadReading ? '<p class="note">' + escape(roadReading) + '</p>' : '') +
    '<div class="button-row">' + button(road.manual ? 'Reopen link' : 'Close link', 'close', road.id) +
    button(road.obstruction ? 'Clear obstruction' : 'Add obstruction', 'obstruction', road.id) +
    button('Dispatch from here', 'road-rescue', road.from) + button('Check live traffic', 'live-road', road.id) + '</div></section>';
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
    '<div class="button-row">' + button('Trigger flash flood', 'rain', 0.92, true) + button('Clear rain', 'rain', 0) + button('Draw flooded area', 'draw-flood') +
    (state.floodBounds ? button('Clear drawn area', 'clear-flood') : '') +
    '</div><p class="note">' + escape(gaugeSummary()) + '</p><div class="button-row">' +
    button('View road water readings', 'water-observations') + '</div></section>';
  if (tab === 'safety') return '<section class="mini-card"><h3>Motorcycle exposure</h3><p class="quiet">Relative indicator based on density, queues, exposure to water and visibility.</p>' +
    slider('Visibility', 'visibility', 0.2, 1, 0.01) + '<div class="button-row">' + button('Apply conflict calming', 'apply', 'calm', true) + '</div></section>';
  if (tab === 'traffic') return '<section class="mini-card"><h3>Network operations</h3>' +
    metricCells([['Trips / minute', num(state.metrics.throughput)], ['Completions', num(state.metrics.completed)],
      ['Delay hours', sec(state.metrics.delay / 3600)], ['Expired entries', num(state.metrics.expired)], ['Mean travel', duration(state.metrics.meanTravel)]]) +
    '<div class="button-row">' + button('Coordinate signals', 'apply', 'traffic', true) + '</div></section>';
  if (tab === 'rescue') {
    const dispatch = state.emergency;
    const options = [...new Set([origin, ...sites.dispatchOrigins])];
    const status = dispatch ? (dispatch.arrived == null ? 'En route / awaiting entry' : 'Arrived') : 'Ready to dispatch';
    return '<section class="mini-card"><h3>Ambulance dispatch</h3>' + selectSite('Origin', 'from-select', origin, options) +
      selectSite('Hospital', 'hospital-select', hospital, sites.hospitals) +
      '<div class="button-row">' + button('Dispatch', 'dispatch', undefined, true) + button('Nearest reachable hospital', 'dispatch-nearest') + button('Enable green corridor', 'apply', 'priority') +
      (dispatch?.position ? button(followMission ? 'Stop following' : 'Follow ambulance', 'follow') : '') +
      '</div><div class="desk-section"><p class="micro">' + status.toUpperCase() + '</p>' + metricCells([
        ['Baseline estimate', duration(dispatch?.estimate ?? null)], ['Actual trip', duration(state.metrics.missionSeconds)],
        ['Priority crossings', num(dispatch?.priorityCrossings)], ['Detours', num(dispatch?.reroutes)],
        ['Remaining route', dispatch?.distanceLeft != null ? (dispatch.distanceLeft / 1000).toFixed(2) + ' km' : '—'],
        ['Model ETA', duration(dispatch?.eta ?? null)],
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
    (response.camera ? button('Open camera', 'camera', response.camera, true) : '') + '</div>' +
    (response.trace ? '<details class="trace"><summary>Execution trace</summary>' + response.trace.map(line =>
      '<p class="quiet">' + escape(line) + '</p>').join('') + '</details>' : '') + '</section>' : '';
}

function intelligenceCard() {
  const events = state.events ?? [];
  const active = events.filter(item => item.resolvedAt === null);
  const report = state.reports[0];
  return '<section class="mini-card" id="insights-card"><div class="card-head"><h3>Network briefing</h3><span class="pill">Model evidence</span></div>' +
    '<p class="note">' + (report ? escape(report.name) + ' leads the current pressure ranking at <b>' + report.score +
      '/100</b>. ' + num(report.queued) + ' vehicles queued and ' + num(report.closed) + ' model links closed.' :
      'No modelled links inside the selected area.') + '</p>' +
    '<div class="button-row">' + button('Recommend actions', 'trials', undefined, true) +
    (report ? button('View area', 'area', report.id) : '') + '</div>' +
    popnixSummary() + '<button class="link-button water-summary" data-action="water-observations">' + escape(gaugeSummary()) + ' ›</button></section>' +
    '<section class="desk-section"><div class="section-label">MONITOR · ' + active.length + ' ACTIVE</div>' +
    (events.length ? events.slice(0, 4).map(event => '<button class="list-row" data-action="event" data-value="' + escape(event.key) +
      '"><span class="event-light ' + event.severity + '"></span><span class="row-title">' + escape(event.title) +
      '<small>' + escape(event.evidence) + (event.resolvedAt !== null ? ' · Resolved' : '') + '</small></span><span class="chevron">›</span></button>').join('') :
      '<p class="quiet">No thresholds crossed in the current model state.</p>') + '</section>';
}

function renderDesk(force = false) {
  if (!state) return;
  if (!force && $('desk-content').contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName)) return;
  const report = state.reports.find(item => item.id === selectedArea);
  const body = answerCard() + roadCard(state.selectedRoad) + (tab === 'cameras' ? cameraDirectory() :
    controls() + reportCard(report) + (tab === 'overview' && !report && selectedRoad === null ? intelligenceCard() : '') + (tab !== 'lab' && tab !== 'schools' && tab !== 'rescue' ? alerts() : ''));
  const desk = $('desk-content');
  const active = desk.contains(document.activeElement) ? document.activeElement.dataset : null;
  const focused = active?.action && { action: active.action, value: active.value };
  desk.innerHTML = body;
  if (focused) {
    [...desk.querySelectorAll('[data-action]')].find(item =>
      item.dataset.action === focused.action && item.dataset.value === focused.value)?.focus({ preventScroll: true });
  }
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
    '<section class="mini-card"><h3>Satellite and camera providers</h3><p class="note">OpenFreeMap Positron for street tiles. Esri World Imagery for satellite display under <a href="https://www.esri.com/en-us/legal/terms/web-site-service" target="_blank" rel="noopener">Esri’s service terms</a>. Street video uses the publisher’s player. Agency CCTV is available through public provider directories.</p></section>' +
    '<section class="mini-card"><h3>Observed feeds</h3><p class="note">NOAA reports airport weather. The Drainage and Sewerage Department, Bangkok Metropolitan Administration, provides road and canal readings via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>; river and rainfall readings also include HII. Public flood reports are unverified. Live road speed lookup uses a server-side TomTom key when configured.</p></section>' +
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
  $('clock').textContent = bangkokClock.format(state.epoch + t * 1000);
  $('timeline-time').textContent = '+' + duration(t);
  $('timeline-name').textContent = state.demo?.name.toUpperCase() ?? 'SCENARIO CLOCK';
  const horizon = state.demo ? 1012 : Math.max(1200, Math.ceil((t + 1) / 600) * 600);
  $('progress').style.width = Math.min(100, (t / horizon) * 100) + '%';
  $('stage-points').innerHTML = state.demo ? demoTimes.map(time =>
    '<i style="left:' + Math.min(99.4, time / horizon * 100) + '%"></i>').join('') : '';
  $('next').hidden = !state.demo || state.demo.act >= 6;
  $('next').textContent = state.demo?.pauseAt != null ? 'Optimise city' : 'Next act';
  $('next').disabled = evaluating;
  $('demo').textContent = state.demo ? 'Exit demo' : 'Start demo';
  $('play').textContent = state.playing ? 'Pause' : 'Play';
  $('play').setAttribute('aria-label', state.playing ? 'Pause simulation' : 'Play simulation');
  $('speed').value = state.speed;
}

function updateScore() {
  if (state.metrics.time < scoreTime) scoreHistory = [];
  const reports = state.reports;
  const score = reports.length ? Math.round(100 - reports.reduce((sum, report) => sum + report.score, 0) / reports.length) : null;
  $('city-score').textContent = score ?? '—';
  $('score-note').textContent = scope ? 'Selected area · model index' : 'Metro · model index';
  if (score !== null && (scoreTime < 0 || state.metrics.time - scoreTime >= 8 || state.metrics.time < scoreTime)) {
    scoreTime = state.metrics.time;
    scoreHistory.push(score);
    if (scoreHistory.length > 24) scoreHistory.shift();
  }
  const low = Math.max(0, Math.min(...scoreHistory) - 4);
  const high = Math.min(100, Math.max(...scoreHistory) + 4);
  const points = scoreHistory.map((value, index) => [4 + 122 * index / Math.max(1, scoreHistory.length - 1),
    43 - 37 * (value - low) / Math.max(1, high - low)]);
  const line = points.length > 1 ? 'M' + points.map(point => point.map(n => n.toFixed(1)).join(',')).join(' L') : '';
  $('trend-line').setAttribute('d', line);
  $('trend-fill').setAttribute('d', line ? line + ' L126,48 L4,48 Z' : '');
}

function updateState(data) {
  const first = !state;
  state = data;
  $('active-count').textContent = num(state.metrics.active);
  $('queue-count').textContent = num(state.metrics.queue);
  $('delay-count').textContent = sec(state.metrics.meanDelay);
  $('open-count').textContent = num(state.metrics.open);
  updateScore();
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

$('layer-list').innerHTML = mapLayers.map(([id, label, color, active]) => drawCheckbox({ id, label, color, active })).join('');
configureSearch($('search'), $('global-query'), $('clear-search'));
$('weather').onclick = showWeather;
$('wall-clock').textContent = bangkokWall.format(Date.now()) + ' ICT';
setInterval(() => { $('wall-clock').textContent = bangkokWall.format(Date.now()) + ' ICT'; }, 15_000);
refreshWeather();
setInterval(refreshWeather, 60_000);
refreshRoadWater();
setInterval(refreshRoadWater, 120_000);
refreshPopnix();
setInterval(refreshPopnix, 60_000);
$('tabs').innerHTML = modules.map(([id, label]) => '<button data-tab="' + id + '" aria-pressed="' + (id === tab) +
  '" class="' + (id === tab ? 'active' : '') + '">' + label + '</button>').join('');
$('tabs').addEventListener('click', event => { const id = event.target.closest('[data-tab]')?.dataset.tab; if (id) setTab(id); });
$('toggle-layers').onclick = event => {
  const control = event.currentTarget;
  const expanded = control.closest('.left').classList.toggle('expanded');
  control.setAttribute('aria-expanded', String(expanded));
};
$('layer-list').addEventListener('change', event => {
  const id = event.target.dataset.layer;
  if (!id) return;
  map?.setLayer(id, event.target.checked);
  if (id === 'vehicles') context();
});
$('desk-content').addEventListener('click', event => {
  const button = event.target.closest('[data-layer-enable]');
  if (!button) return;
  const id = button.dataset.layerEnable;
  $('layer-' + id).checked = true;
  map?.setLayer(id, true);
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
    case 'draw-flood': drawFlood = true; map?.beginScope(); break;
    case 'water-observations': showRoadWater(); break;
    case 'clear-flood': send('flood-area', { bounds: null }); break;
    case 'live-road': readRoad(Number(val)); break;
    case 'event': {
      const item = state.events.find(event => event.key === val);
      if (!item) break;
      if (item.road != null) focusRoad(item.road, true);
      else if (item.area != null) focusArea(item.area);
      else setTab('rescue');
      break;
    }
    case 'road': focusRoad(Number(val), true); break;
    case 'camera': showCamera(val); break;
    case 'close': send('close', { id: Number(val) }); break;
    case 'obstruction': send('obstruction', { id: Number(val) }); break;
    case 'rain': send('parameter', { name: 'rain', value: Number(val) }); break;
    case 'road-rescue': origin = Number(val); setTab('rescue'); break;
    case 'dispatch-nearest': send('dispatch-nearest', { from: origin }); break;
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
    case 'clear-answer': analystRequest++; response = null; renderDesk(true); break;
    case 'trials': if (!evaluating) send('trials'); break;
    case 'results': showResults(); break;
  }
});
$('desk-content').addEventListener('input', event => {
  if (event.target.dataset.param || event.target.dataset.roadCapacity) event.target.parentElement.querySelector('b').textContent = event.target.value + event.target.dataset.unit;
});
$('desk-content').addEventListener('change', event => {
  if ('roadCapacity' in event.target.dataset) send('road-capacity', { id: Number(event.target.dataset.roadCapacity), ratio: Number(event.target.value) });
  if (event.target.dataset.param) send('parameter', { name: event.target.dataset.param, value: inputNumber(event.target.value) });
  if (event.target.id === 'school-select') school = Number(event.target.value);
  if (event.target.id === 'from-select') origin = Number(event.target.value);
  if (event.target.id === 'hospital-select') hospital = Number(event.target.value);
});
async function readRoad(id) {
  const road = state.selectedRoad;
  if (!road || road.id !== id) return;
  roadReadingId = id;
  roadReading = 'Checking traffic provider…';
  renderDesk(true);
  try {
    const query = new URLSearchParams({ lat: road.point.lat, lon: road.point.lon });
    const res = await fetch('/api/traffic?' + query, { signal: AbortSignal.timeout(7500) });
    const reading = await res.json();
    if (selectedRoad !== id || roadReadingId !== id) return;
    roadReading = reading.status === 'provider'
      ? 'TomTom nearby segment · ' + reading.speed + ' km/h · ' + (reading.closed ? 'reported closed · ' : '') +
        'queried ' + bangkokClock.format(reading.retrievedAt) + ' ICT. Segment and direction may differ from the model.'
      : reading.status === 'disabled' ? 'Live traffic requires a configured TomTom key.' : reading.status === 'busy' ? 'Traffic provider is busy. Try again in a moment.' : 'Live traffic is unavailable at this location.';
  } catch {
    if (selectedRoad !== id || roadReadingId !== id) return;
    roadReading = 'Live traffic request failed.';
  }
  renderDesk(true);
}

$('search').addEventListener('submit', event => {
  event.preventDefault();
  if (!state) return;
  const query = $('global-query').value.trim().toLowerCase();
  if (!query) return;
  const area = zones.find(zone => zone.name.toLowerCase() === query);
  if (area) { clearScope(); setTab('overview'); focusArea(area.id); return; }
  const place = [...sites.hospitals, ...sites.schools].find(id => earth.nodes[id].name.toLowerCase().includes(query));
  if (place !== undefined) { workspaceForSite(place); return; }
  const camera = cameras.find(item => item.name.toLowerCase().includes(query));
  if (camera) { showCamera(camera.id); return; }
  const road = earth.roads.findIndex(item => item.name.toLowerCase() === query);
  if (road >= 0) { setTab('traffic'); focusRoad(road, true); return; }
  response = analyze(query, state, selectedArea);
  if (response.point) map?.focus(response.point);
  if (response.area !== undefined) focusArea(response.area);
  setTab('overview');
  $('desk-content').scrollTop = 0;
});

$('analyst').addEventListener('submit', event => {
  event.preventDefault();
  const question = $('question').value.trim();
  if (!question || !state) return;
  const report = state.reports.find(item => item.id === selectedArea ||
    question.toLowerCase().includes(item.name.toLowerCase()));
  const tool = interpretToolQuestion(question, state.selectedRoad, report, origin);
  const requestId = ++analystRequest;
  if (tool?.needsRoad) {
    response = { title: 'Select a road', text: 'Choose a road on the map before testing an ambulance route with a closure.' };
  } else if (tool) {
    response = { title: 'Checking hospital access', text: 'Calculating routes on the current model snapshot.' };
    send('accessibility', { requestId, input: tool.input });
  } else {
    response = { ...analyze(question, state, selectedArea), trace: ['District and road metrics · current simulation snapshot'] };
    if (response.area !== undefined) focusArea(response.area);
    if (response.point) map?.focus(response.point);
  }
  renderDesk(true);
  $('desk-content').scrollTop = 0;
});

$('modal').addEventListener('close', () => { $('dialog-body').textContent = ''; showingCamera = null; });
$('modal').addEventListener('click', event => {
  const action = event.target.closest('[data-modal]')?.dataset.modal;
  if (action === 'close') $('modal').close();
  if (action === 'map-gauges' || action === 'locate-gauge') {
    $('layer-gauges').checked = true;
    map?.setLayer('gauges', true);
    const gauge = roadWater?.gauges.find(item => item.id === event.target.closest('[data-gauge]')?.dataset.gauge);
    if (gauge) map?.focus(gauge, 15.2);
    $('modal').close();
  }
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
$('demo').onclick = () => {
  if (state?.demo) {
    send('manual');
    return;
  }
  response = null;
  selectedRoad = null;
  selectedArea = null;
  clearScope();
  send('demo');
};
window.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !$('modal').open) {
    event.preventDefault();
    $('global-query').focus();
  }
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
    case 'accessibility': {
      if (data.requestId !== analystRequest) break;
      const fastest = data.result.hospitals.slice(0, 3);
      response = { title: 'Hospital accessibility', text: fastest.length ?
        fastest.map(item => item.name + ' ' + duration(item.seconds)).join(' · ') + '. Compared by simulated access; clinical capacity is unavailable.' :
        'No hospital is reachable from this origin in the model.', trace: data.result.trace };
      renderDesk(true);
      break;
    }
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
    send('load', { earth });
    let street;
    try {
      const result = await fetch('https://tiles.openfreemap.org/styles/positron', { signal: AbortSignal.timeout(4800) });
      if (result.ok) street = await result.json();
    } catch { /* bundled road geometry still renders */ }
    try {
      map = new CityMap(earth, {
        area: focusArea, camera: showCamera, road: focusRoad, site: workspaceForSite, scope: scopeChanged,
        scopeInstruction: first => {
          $('area-status').textContent = first ? 'Click the first corner on the map.' : 'Click the opposite corner.';
          $('draw').textContent = 'Selecting…';
        },
        cursor: at => { $('coords').textContent = at.lat.toFixed(4) + '° N · ' + at.lng.toFixed(4) + '° E'; },
        imagery: setImagery, viewport: context, weather: showWeather, gauge: showRoadWater,
        observation: showPopnix,
        ready: () => {
          $('load-message').hidden = true;
          context(map.viewport());
          map.showWeather(weather?.readings ?? []);
          map.showGauges(roadWater?.gauges ?? []);
          for (const kind of ['canals', 'river', 'rain', 'reports']) map.showPopnix(kind, popnix[kind]?.readings ?? []);
        },
      }, street);
      if (state) map.update(state);
    } catch {
      $('load-message').textContent = 'WebGL is unavailable. The analysis desk and simulation still work.';
      setImagery('offline');
    }
  } catch (error) {
    $('load-message').textContent = error.message;
  }
}
boot();

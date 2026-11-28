import { interpretToolQuestion } from './analyst-tools.mjs';
import { showAppleMap } from './apple-map.mjs';
import { mountLongdo } from './longdo-map.mjs';
import { observations, observationStatus } from './observations.mjs';
import { analyze } from './analysis.mjs';
import { cameras, distance, facility, findCamera, sites, zones } from './geography.mjs';
import { CityMap } from './map.mjs';
import { configureSearch, drawCheckbox } from './easy-ui.mjs';

const $ = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('en');
const num = value => fmt.format(value ?? 0);
const sec = value => Number.isFinite(value) ? value.toFixed(1) : '—';
const duration = value => value == null ? '—' : String(Math.floor(value / 60)).padStart(2, '0') + 'm ' + String(Math.floor(value % 60)).padStart(2, '0') + 's';
const escape = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const inputNumber = value => value === '' ? null : Number(value);
const modules = [
  ['overview', 'Overview'], ['traffic', 'Traffic'], ['routes', 'Routes'], ['flood', 'Flood'], ['safety', 'Safety'],
  ['rescue', 'Emergency'], ['schools', 'Schools'], ['cameras', 'Cameras'], ['lab', 'Lab'],
];
const liveTabs = new Set(['live', 'traffic', 'routes', 'cameras']);
const modelLayers = new Set(['traffic', 'water', 'risk', 'issues', 'vehicles']);
const mapLayers = [
  ['incidents', 'Reported road incidents', '#8541b8', true], ['speeds', 'Live road speeds · TomTom', '#2eab30', false],
  ['roads', 'Road network', '#9ab5b8', true], ['traffic', 'Simulated congestion', '#ffad71', true],
  ['water', 'Simulated flood', '#7babff', true], ['risk', 'Motorcycle exposure', '#ff845c', false],
  ['issues', 'District issues', '#ffc478', true], ['cameras', 'Public camera pins', '#62dfd9', true],
  ['sites', 'Hospitals & schools', '#c0a8f4', true], ['vehicles', 'Street-level vehicles', '#7d91ad', true],
  ['weather', 'Weather stations', '#3a86e1', false], ['gauges', 'Road water gauges', '#005ac9', false],
  ['inventory', 'Installed CCTV locations', '#637488', false],
  ...Object.entries(observations).map(([key, info]) => [key, info.name, info.color, key === 'aircraft']),
];
const demoTimes = [0, 124, 248, 372, 496, 552, 1012];
const worker = new Worker('/src/worker.mjs', { type: 'module' });
let map;
let earth;
let state;
let liveReadings = {};
let observationRequest;
let tab = 'live';
let scenarioMode = false;
let routeFrom = zones[0].anchor;
let routeTo = zones[1].anchor;
let routeResult = null;
let routeOption = 'direct';
let routeRequest = 0;
let routePending = false;
let lastDesk = '';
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
let streetCameras = { items: [], status: 'loading' };
let cameraInventory = { items: [], status: 'loading' };
let streetIncidents = { items: [], status: 'loading' };
let speedStatus = 'off';
let trafficAvailable = false;
let snapshotTimer;
let cameraQuery = '';
let appleToken;
let appleMap;
let appleView = { center: { lat: 13.7563, lng: 100.5018 }, zoom: 11 };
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
  send('context', { context: { bounds: scope, selectedRoad, details: scenarioMode && Boolean(viewport) && $('layer-vehicles').checked, viewport } });
}

function mapContext(viewport, center, zoom) {
  context(viewport);
  appleView = { center, zoom };
  const query = new URLSearchParams({ ll: center.lat.toFixed(5) + ',' + center.lng.toFixed(5), z: Math.round(zoom) });
  $('apple-maps').href = 'https://maps.apple.com/?' + query;
}

async function configureAppleMap() {
  try {
    const result = await fetch('/api/apple-maps', { signal: AbortSignal.timeout(4500) });
    if (result.ok) ({ token: appleToken } = await result.json());
    $('apple-view').hidden = !appleToken;
  } catch { /* the Apple Maps web link remains available */ }
}

function speedPresentation(status) {
  if (speedStatus === status && status !== 'off') return;
  speedStatus = status;
  $('speed-legend').hidden = status !== 'loaded';
  $('traffic-credit').hidden = status !== 'loaded';
  $('traffic-layer-status').textContent = {
    off: streetIncidents.flowEnabled ? 'Live road speeds available' : 'Live road speeds need a TomTom key',
    loading: 'Loading TomTom traffic…', loaded: 'Live speeds · TomTom', unavailable: 'TomTom traffic could not load',
  }[status];
}

async function refreshStreetFeed(type) {
  let data;
  try {
    const res = await fetch('/api/street-' + type, { signal: AbortSignal.timeout(8500) });
    if (!res.ok) throw new Error('Street feed unavailable');
    data = await res.json();
  } catch {
    data = { status: 'unavailable', items: [] };
  }
  if (type === 'inventory') {
    cameraInventory = data;
  } else if (type === 'congestion') {
    const reading = data.items[0];
    $('observed-index').textContent = reading ? reading.index.toFixed(1) + ' / 10' : 'Unavailable';
    const stale = reading && Date.now() - reading.measuredAt > 20 * 60_000;
    $('observed-index-time').textContent = reading ? (stale ? 'Stale reading · ' : '') +
      bangkokClock.format(reading.measuredAt) + ' ICT' : 'Awaiting a Longdo reading';
    return;
  } else if (type === 'cameras') {
    streetCameras = data;
  } else {
    streetIncidents = data;
    if (typeof data.flowEnabled === 'boolean') {
      const enable = data.flowEnabled && !trafficAvailable && !scenarioMode;
      trafficAvailable = data.flowEnabled;
      $('layer-speeds').disabled = !trafficAvailable;
      if (enable) {
        $('layer-speeds').checked = true;
        speedPresentation('loading');
        map?.setLayer('speeds', true);
      }
    }
    if (speedStatus === 'off') speedPresentation('off');
  }
  map?.showStreetItems('street-' + type, data.items);
  renderDesk();
}

function refreshObservations() {
  if (observationRequest) return observationRequest;
  observationRequest = (async () => {
    try {
      const result = await fetch('/api/observations', { signal: AbortSignal.timeout(8500) });
      if (!result.ok) throw new Error('Observation request failed');
      liveReadings = await result.json();
    } catch {
      liveReadings = Object.fromEntries(Object.keys(observations).map(key => {
        const old = liveReadings[key];
        return [key, { items: old?.items ?? [], asOf: old?.asOf, status: old?.asOf ? 'stale' : 'unavailable' }];
      }));
    }
    paintObservations();
    updateObservationStrip();
    updateFeedHealth();
    if (tab === 'live' || tab === 'overview') renderDesk();
  })().finally(() => { observationRequest = undefined; });
  return observationRequest;
}

function paintObservations() {
  for (const key of Object.keys(observations)) map?.showObservations(key, liveReadings[key]?.items ?? []);
}

function updateObservationStrip() {
  const items = [
    ['air', 'Air stations'], ['rain', 'Rain gauges'], ['canals', 'Canal gauges'],
  ];
  $('observation-strip').innerHTML = items.map(([key, label]) => {
    const feed = liveReadings[key];
    const count = feed?.items.filter(item => observationStatus(key, item) === 'Current').length;
    return '<button class="observation-shortcut" data-feed="' + key + '"><b>' +
      (feed?.status === 'observed' && count ? num(count) : '—') + '</b><small>' + label + '</small></button>';
  }).join('');
}

function updateFeedHealth() {
  const now = Date.now();
  const entries = Object.entries(liveReadings);
  const sensorEntries = entries.filter(([key]) => key !== 'reports');
  const current = sensorEntries.filter(([key, feed]) => feed.status === 'observed' &&
    feed.items.some(item => observationStatus(key, item, now) === 'Current')).length;
  const last = Math.max(0, ...entries.map(([, feed]) => feed.asOf ?? 0));
  $('feed-health').textContent = sensorEntries.length ? current + '/' + sensorEntries.length + ' sensor feeds current' : 'Checking live feeds';
  $('feed-health').classList.toggle('confirmed', current > 0);
  $('live-check-time').textContent = last ? 'Latest provider check ' + bangkokClock.format(last) + ' ICT' :
    entries.length ? 'Provider readings unavailable' : 'Waiting for provider readings';
}

function readingValue(key, item) {
  if (key === 'reports') return ['Reported dry', 'Ankle depth (≤10 cm)', 'Mid-calf depth (10–25 cm)',
    'Knee depth (25–50 cm)', 'Waist or higher (>50 cm)'][item.value] ?? 'Reported depth unavailable';
  if (item.value == null) return item.aqi != null ? 'AQI ' + num(item.aqi) : '—';
  return num(item.value) + ' ' + observations[key].unit;
}

function observationLabel(data, fresh) {
  if (!data) return 'Checking source';
  if (data.status === 'unavailable') return 'Source unavailable';
  if (data.status === 'stale') return 'Source refresh delayed';
  if (fresh.length) return 'Current';
  return data.items.length ? 'Readings stale or unavailable' : 'No reports in coverage area';
}

function liveDataPanel() {
  const now = Date.now();
  return '<section class="observation-head"><h3>Live Bangkok observations</h3>' +
    '<p class="quiet">Times are Bangkok local time. Select a feed to map its readings.</p><div class="button-row">' +
    button('Plan a route', 'route-tab', undefined, true) + button('Live traffic', 'live-traffic') + button('Street cameras', 'street-cameras') +
    button('Road water', 'water-observations') + '</div></section>' + floodOverviewPanel(now) +
    Object.entries(observations).map(([key, info]) => {
      const data = liveReadings[key];
      const items = data?.items ?? [];
      const fresh = items.filter(item => observationStatus(key, item, now) === 'Current');
      const latest = Math.max(0, ...fresh.map(item => item.measuredAt));
      const hasMapLayer = $('layer-' + key).checked;
      const countLabel = key === 'aircraft' ? (fresh.length === 1 ? 'position received' : 'positions received')
        : key === 'reports' ? (fresh.length === 1 ? 'unverified area report' : 'unverified area reports')
          : (fresh.length === 1 ? 'station reporting' : 'stations reporting');
      return '<section class="mini-card observation-card"><div class="card-head"><h3>' + info.name + '</h3><span class="pill">' +
        observationLabel(data, fresh) + '</span></div><p class="note">' + (fresh.length
          ? num(fresh.length) + ' ' + countLabel + ' · newest ' + bangkokClock.format(latest) + ' ICT'
          : data?.asOf ? 'Last checked ' + bangkokClock.format(data.asOf) + ' ICT' : 'Awaiting a feed response') +
        '</p><div class="button-row">' + button(hasMapLayer ? 'Hide ' + info.name.toLowerCase() + ' on map' :
          'Map ' + info.name.toLowerCase(), 'observation-toggle', key, !hasMapLayer) + button('View readings', 'observation-list', key) +
        '</div><p class="quiet observation-credit"><a href="' + info.url + '" target="_blank" rel="noopener">' + info.source + '</a></p></section>';
    }).join('');
}

function floodOverviewPanel(now) {
  const readings = key => liveReadings[key]?.items ?? [];
  const fresh = key => readings(key).filter(item => observationStatus(key, item, now) === 'Current');
  const gauges = roadWater?.gauges ?? [];
  const freshCount = gauges.filter(item => item.status === 'observed').length + ['rain', 'canals', 'river'].reduce((sum, key) => sum + fresh(key).length, 0);
  const staleCount = gauges.filter(item => item.status === 'stale').length + ['rain', 'canals', 'river'].reduce((sum, key) =>
    sum + readings(key).filter(item => observationStatus(key, item, now) === 'Stale').length, 0);
  const maxOf = (key, items, selector, unit) => {
    const values = items.filter(item => observationStatus(key, item, now) === 'Current').map(selector).filter(Number.isFinite);
    if (values.length) return Math.max(...values).toFixed(1) + ' ' + unit;
    return items.some(item => observationStatus(key, item, now) === 'Stale' && Number.isFinite(selector(item))) ? 'Stale' : 'Unavailable';
  };
  const canals = fresh('canals'), rivers = fresh('river');
  const maxLevel = items => {
    const levels = items.map(item => item.value).filter(Number.isFinite);
    return levels.length ? Math.max(...levels).toFixed(2) + ' m MSL' : 'Unavailable';
  };
  const trendCounts = { rising: rivers.filter(x => Number.isFinite(x.delta) && x.delta > 0.02).length,
    falling: rivers.filter(x => Number.isFinite(x.delta) && x.delta < -0.02).length,
    steady: rivers.filter(x => Number.isFinite(x.delta) && Math.abs(x.delta) <= 0.02).length };
  const last = Math.max(roadWater?.lastSuccessAt ?? 0, ...Object.values(liveReadings).map(feed => feed?.asOf ?? 0));
  const row = (key, label, value) => '<p class="quiet"><b>' + label + ':</b> ' + value + ' ' +
    button('Show', 'observation-toggle', key) + '</p>';
  return '<section class="mini-card" id="flood-intelligence"><div class="card-head"><h3>Live flood intelligence</h3><span class="pill">Point observations</span></div>' +
    '<p class="note">' + freshCount + ' fresh · ' + staleCount + ' stale measurements</p>' +
    row('gauges', 'Road flooding', gauges.filter(x => x.status === 'observed' && x.depth >= 5).length + ' measured wet sites') +
    row('canals', 'Canals', canals.length + ' current stations · ' + canals.filter(x => x.level === 'warn' || x.level === 'crit').length + ' warning/critical · max ' + maxLevel(canals)) +
    row('river', 'Chao Phraya', rivers.length + ' current · ' + maxLevel(rivers) + ' · ' + trendCounts.rising + ' rising · ' + trendCounts.falling + ' falling · ' + trendCounts.steady + ' steady') +
    row('rain', 'Rainfall maxima (1h / 3h / 24h)', [maxOf('rain', readings('rain'), x => x.value, 'mm'), maxOf('rain', readings('rain'), x => x.threeHours, 'mm'), maxOf('rain', readings('rain'), x => x.day, 'mm')].join(' · ')) +
    row('reports', 'Public reports · unverified', fresh('reports').length + ' active reported areas') +
    '<p class="quiet">Last successful provider refresh: ' + (last ? bangkokWall.format(last) + ' ICT' : 'not yet available') +
    '</p><p class="quiet">POPNIX Flood data: BMA Drainage and Sewerage Department via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>; river and rain also include HII. Public reports are user submissions, not sensor measurements.</p></section>';
}

function toggleObservation(key, visible = !$('layer-' + key).checked) {
  $('layer-' + key).checked = visible;
  map?.setLayer(key, visible);
  renderDesk(true);
}

function showObservationList(key) {
  const info = observations[key];
  const items = [...(liveReadings[key]?.items ?? [])].sort((a, b) => (b.measuredAt ?? 0) - (a.measuredAt ?? 0));
  const now = Date.now();
  const rows = items.map(item => '<tr><td><button class="link-button" data-modal="locate-observation" data-feed="' + key +
    '" data-id="' + escape(item.id) + '">' + escape(item.name || item.id) + '</button></td><td>' + readingValue(key, item) +
    '</td><td>' + (item.measuredAt ? bangkokWall.format(item.measuredAt) + ' ICT · ' : '') +
    observationStatus(key, item, now) + '</td></tr>').join('');
  modal(info.name, 'LIVE OBSERVATIONS', '<p class="quiet"><a href="' + info.url + '" target="_blank" rel="noopener">' + info.source +
    '</a></p>' + (rows ? '<table class="results-table"><thead><tr><th>Location</th><th>Reading</th><th>Measured</th></tr></thead><tbody>' +
    rows + '</tbody></table>' : '<p class="note">No observations are available for this feed.</p>'));
}

function showObservation(key, id) {
  const info = observations[key];
  const item = liveReadings[key]?.items.find(row => row.id === id);
  if (!item) return;
  const extras = [
    item.aqi != null ? ['Thai AQI', num(item.aqi)] : null,
    item.day != null ? ['Last 24 hours', num(item.day) + ' mm'] : null,
    item.delta != null ? ['Change from previous hour', num(item.delta) + ' m'] : null,
    item.bank != null ? ['Bank elevation', num(item.bank) + ' m above mean sea level'] : null,
    item.speed != null ? ['Ground speed', num(item.speed) + ' kt'] : null,
    item.heading != null ? ['Track', num(item.heading) + '°'] : null,
    item.type ? ['Aircraft type', item.type] : null,
    key === 'reports' ? ['Reports in this area', num(item.count)] : null,
  ].filter(Boolean);
  modal(item.name || item.id, info.name, '<p class="note"><strong>' + readingValue(key, item) + '</strong> · ' +
    observationStatus(key, item) + (item.measuredAt ? ' · ' + bangkokWall.format(item.measuredAt) + ' ICT' : '') + '</p>' +
    (key === 'reports' ? '<p class="quiet">UNVERIFIED USER REPORT · This is a public report area, not an instrument reading.</p>' : '') +
    (extras.length ? metricCells(extras) : '') +
    '<p class="quiet"><a href="' + info.url + '" target="_blank" rel="noopener">' + info.source + '</a></p>');
}

function trafficReports() {
  const active = streetIncidents.items.filter(item => item.end > Date.now());
  const crashes = streetIncidents.items.filter(item => item.category === 'accident' && item.start >= Date.now() - 86_400_000);
  const summary = streetIncidents.status === 'loading' ? 'Checking Longdo…' :
    streetIncidents.status === 'unavailable' ? 'Longdo reports are unavailable.' :
      num(active.length) + ' active reports · ' +
      (streetIncidents.status === 'stale' ? 'last retrieved ' : 'checked ') + bangkokClock.format(streetIncidents.asOf) + ' ICT';
  return '<section class="mini-card"><div class="card-head"><h3>Live traffic reports</h3><span class="pill">iTIC / Longdo</span></div>' +
    '<p class="note">' + summary + '</p><div class="button-row">' +
    button('Longdo live traffic map', 'longdo-map', undefined, true) + '</div>' +
    '<h4 class="map-provider">Recent reported crashes · last 24 hours</h4>' +
    (crashes.length ? incidentRows(crashes) : '<p class="quiet">No recent crashes in the current provider feed.</p>') +
    '<h4 class="map-provider">Other active road reports</h4>' + incidentRows(active.filter(item => !crashes.includes(item))) +
    '<p class="map-provider"><a href="https://traffic.longdo.com/en" target="_blank" rel="noopener">Open Longdo live traffic map ↗</a></p></section>';
}

async function openLongdoMap() {
  const fallback = '<a href="https://traffic.longdo.com/en" target="_blank" rel="noopener">Open Longdo live traffic ↗</a>';
  modal('Longdo live traffic map', 'LONGDO', '<p id="longdo-status" role="status">Checking Longdo configuration…</p>' +
    '<div id="longdo-map" hidden></div><p class="map-provider">' + fallback + '</p>');
  const status = $('longdo-status');
  const container = $('longdo-map');
  try {
    const result = await fetch('/api/longdo-map', { signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error('Longdo configuration unavailable');
    const { key } = await result.json();
    if (!status.isConnected) return;
    if (!key) {
      status.textContent = 'The in-app Longdo road-speed map requires a Longdo Map browser key. The Longdo congestion index and road reports are already available in FLOW.';
      return;
    }
    container.hidden = false;
    await mountLongdo(container, key, appleView.center, Math.max(11, Math.round(appleView.zoom)));
    status.textContent = 'Live traffic, road reports and camera overlays from Longdo.';
  } catch {
    container.hidden = true;
    status.textContent = 'Longdo’s map could not load. Use the publisher link below.';
  }
}

function incidentRows(items) {
  return items.map(item =>
      '<button class="list-row" data-action="street-incident" data-value="' + escape(item.id) + '"><span class="event-light observed"></span><span class="row-title">' +
      escape(item.title) + '<small>' + bangkokWall.format(item.start) + ' ICT</small></span><span class="chevron">›</span></button>').join('');
}

function showStreetIncident(id) {
  const item = streetIncidents.items.find(entry => entry.id === id);
  if (!item) return;
  map?.focus(item, 14);
  modal(item.title, 'REPORTED · ITIC / LONGDO', '<p class="note">' + escape(item.description || item.title) + '</p>' +
    '<p class="quiet">Reported from ' + bangkokWall.format(item.start) + ' ICT to ' + bangkokWall.format(item.end) +
    ' ICT.</p><p><a href="https://traffic.longdo.com/en" target="_blank" rel="noopener">Open Longdo traffic ↗</a></p>');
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
  if (!scenarioMode && !liveTabs.has(next)) next = 'live';
  tab = next;
  paintRoute();
  $('intelligence-desk').dataset.workspace = tab;
  $('camera-deck').hidden = tab !== 'cameras';
  if (tab !== 'cameras') stopWebcam();
  $('open-solutions').setAttribute('aria-pressed', String(tab === 'solutions'));
  $('open-live').setAttribute('aria-pressed', String(!scenarioMode));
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

function paintRoute(fit = false) {
  const path = tab === 'routes' ? routeResult?.options.find(option => option.id === routeOption)?.path : null;
  map?.showRoute(path ?? [], fit);
}

function routeLocation(label, id, selected) {
  const options = zones.map(zone => ({ id: zone.anchor, name: zone.name }));
  if (!options.some(place => place.id === selected)) options.push({ id: selected, name: earth.nodes[selected]?.name || 'Selected road' });
  return '<label class="field" for="' + id + '">' + label + '<select id="' + id + '">' +
    options.map(place => '<option value="' + place.id + '"' + (place.id === selected ? ' selected' : '') + '>' +
      escape(place.name) + '</option>').join('') + '</select></label>';
}

function routePanel() {
  const pair = routeResult;
  const options = pair?.options ?? [];
  const selected = options.find(option => option.id === routeOption);
  const coordinates = [routeFrom, routeTo].map(id => earth.nodes[id]).map(node => node.lat + ',' + node.lon);
  const directions = 'https://maps.apple.com/directions?' + new URLSearchParams({
    source: coordinates[0], destination: coordinates[1], mode: 'driving',
  });
  let result = '';
  if (pair && !options.length) result = '<p class="note">No route found on the bundled road network.</p>';
  if (options.length) {
    result = '<div class="route-options">' + options.map(option => '<button type="button" class="route-option" data-action="route-option" data-value="' + option.id +
      '" aria-pressed="' + (option.id === routeOption) + '"><b>' + (option.id === 'detour' ? 'Fewer nearby reports' : 'Baseline route') +
      '</b><span>' + (option.meters / 1000).toFixed(1) + ' km · ' + duration(option.seconds) + ' base estimate</span><small>' +
      option.reports.length + ' nearby ' + (option.reports.length === 1 ? 'report' : 'reports') + '</small></button>').join('') + '</div>' +
      '<p class="quiet">' + (pair.checkedAt ? 'Reports checked ' + bangkokClock.format(pair.checkedAt) + ' ICT.' :
        'Current road reports were unavailable during this comparison.') + ' A nearby report may refer to another road or direction.</p>' +
      (selected?.reports.length ? incidentRows(selected.reports) : '');
  }
  return '<section class="mini-card"><h3>Compare driving routes</h3><p class="note">See which iTIC road reports are within 120 m of each route. Base estimates use mapped speeds and signals.</p>' +
    routeLocation('Route origin', 'route-from', routeFrom) + routeLocation('Route destination', 'route-to', routeTo) +
    '<div class="button-row">' + (routePending ? '<span class="quiet" role="status">Checking road reports and routes…</span>' :
      routeFrom === routeTo ? '<p class="quiet">Choose two different locations.</p>' : button(pair ? 'Recheck routes' : 'Compare routes', 'route-compare', undefined, true)) +
    '</div>' + result + '<p class="map-provider"><a href="' + escape(directions) + '" target="_blank" rel="noopener">Open driving directions in Apple Maps ↗</a></p></section>';
}

async function compareRoutes() {
  if (routeFrom === routeTo || routePending) return;
  routePending = true;
  const id = ++routeRequest;
  renderDesk(true);
  await refreshStreetFeed('incidents');
  if (routeRequest !== id) return;
  const checkedAt = streetIncidents.asOf && Date.now() - streetIncidents.asOf < 10 * 60_000 ? streetIncidents.asOf : null;
  routeResult = { checkedAt, options: [] };
  send('plan-route', { requestId: id, from: routeFrom, to: routeTo, reports: checkedAt ? streetIncidents.items : [] });
}

function setRouteEndpoint(which, value) {
  if (which === 'from') routeFrom = value;
  else routeTo = value;
  routeResult = null;
  routePending = false;
  routeRequest++;
  paintRoute();
  renderDesk(true);
}

function setScene(simulation) {
  if (scenarioMode !== simulation) {
    scenarioMode = simulation;
    document.body.dataset.scene = simulation ? 'simulation' : 'live';
    $('open-simulation').setAttribute('aria-pressed', String(simulation));
    $('open-live').classList.toggle('primary', !simulation);
    $('open-simulation').classList.toggle('primary', simulation);
    if (!simulation) {
      followMission = false;
      clearScope();
    }
    send('view', { active: simulation });
    map?.setSimulation(simulation);
    context();
  }
  setTab(simulation ? 'overview' : 'live');
  $('desk-content').scrollTop = 0;
}

function stopWebcam() {
  $('webcam-player').replaceChildren();
  $('webcam-player').hidden = true;
  $('close-camera-deck').hidden = true;
  for (const choice of $('webcam-choices').children) choice.setAttribute('aria-pressed', 'false');
}

function playWebcam(camera) {
  setTab('cameras');
  const player = $('webcam-player');
  player.dataset.view = camera.video ? 'webcam' : 'cctv';
  const video = document.createElement('iframe');
  video.title = camera.name;
  video.src = camera.video ? 'https://www.youtube-nocookie.com/embed/' + camera.video + '?autoplay=1&mute=1' : camera.page;
  video.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  video.allowFullscreen = true;
  video.referrerPolicy = 'strict-origin-when-cross-origin';
  const publisher = document.createElement('a');
  publisher.href = camera.page;
  publisher.target = '_blank';
  publisher.rel = 'noopener';
  publisher.textContent = camera.video ? 'Watch on YouTube ↗' : 'Open Highway CCTV ↗';
  player.replaceChildren(video, publisher);
  player.hidden = false;
  $('close-camera-deck').hidden = false;
  for (const choice of $('webcam-choices').children) choice.setAttribute('aria-pressed', String(choice.dataset.camera === camera.id));
  if (camera.lon != null) map?.focus(camera, 14.4);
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
  if (!scenarioMode && id !== null && tab !== 'traffic') setTab('traffic');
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
  if (!scenarioMode) {
    const site = earth.nodes[id];
    if (!site) return;
    map?.focus(site, 14.25);
    modal(site.name, facility(id), '<p class="note">Mapped location. Operational capacity and availability are unavailable.</p>');
    return;
  }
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
  const camera = findCamera(report, allCameras());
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
  if (!scenarioMode) {
    const nearby = streetIncidents.items.map(item => ({ item, meters: distance(road.point, item) }))
      .filter(({ meters }) => meters <= 1500).sort((a, b) => a.meters - b.meters).slice(0, 3);
    const camera = findCamera(road.point, cameras);
    return '<section class="mini-card" id="road-detail"><div class="card-head"><h3>' + escape(road.name) +
      '</h3><span class="pill">OpenStreetMap</span></div><p class="quiet">' + escape(road.zone) + ' · ' + num(road.length) + ' m</p>' +
      (roadReadingId === road.id && roadReading ? '<p class="note">' + escape(roadReading) + '</p>' : '') +
      '<div class="button-row">' + button('Check live traffic', 'live-road', road.id) +
      (camera && camera.meters <= 4000 ? button('View nearby camera', 'camera', camera.camera.id) : '') +
      button('Route from here', 'route-from-road', road.from) + button('Route to here', 'route-to-road', road.to) + '</div>' +
      (nearby.length ? '<p class="note map-provider">Reported within 1.5 km</p>' + incidentRows(nearby.map(row => row.item)) : '') + '</section>';
  }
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
  if (tab === 'traffic') return trafficReports() + '<section class="mini-card"><h3>Simulated network</h3>' +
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

const allCameras = () => [...cameras, ...streetCameras.items, ...cameraInventory.items];

function cameraDirectory() {
  const published = streetCameras.items.filter(camera => camera.snapshot).length;
  const matches = allCameras().filter(camera => (camera.name + ' ' + camera.provider).toLowerCase().includes(cameraQuery.toLowerCase()));
  return '<section class="desk-section"><div class="section-label">PUBLIC STREET CAMERAS</div>' +
    '<p class="note">' + (streetCameras.status === 'loading' ? 'Checking iTIC / Longdo…' :
      streetCameras.status === 'unavailable' ? 'iTIC / Longdo camera directory unavailable.' :
        num(published) + ' snapshot links from ' + num(streetCameras.items.length) + ' iTIC / Longdo listings' +
        (streetCameras.status === 'stale' ? ' · cached' : '')) + '</p>' +
    '<p class="note">' + num(cameraInventory.items.length) + ' BMA installed-camera locations · inventory only</p>' +
    '<label class="field">Filter cameras<input type="search" id="camera-query" value="' + escape(cameraQuery) + '" autocomplete="off"></label>' +
    '<div id="camera-results">' + cameraRows(matches) + '</div>' +
    '<p class="quiet">Cameras with no published image use grey map pins. Image availability and freshness depend on the publisher.</p></section>';
}

function cameraRows(matches) {
  return matches.length ? matches.map(camera => '<button class="list-row" data-action="camera" data-value="' + escape(camera.id) +
      '"><span class="row-title">' + escape(camera.name) + '<small>' + escape(camera.kind + ' · ' + camera.provider) +
      '</small></span><span class="chevron">›</span></button>').join('') : '<p class="quiet">No matching cameras.</p>';
}

const solutionActions = {
  coordinate: 'Synchronize adjacent traffic signals',
  adaptive: 'Adjust signal timing to queue length',
  clear: 'Clear the modeled obstruction if present',
  priority: 'Give the simulated ambulance signal priority',
  distribute: 'Take higher-capacity alternative routes',
  stagger: 'Stagger school pickup release times',
  annex: 'Use an alternate school pickup entrance',
  calm: 'Reduce modeled conflict exposure',
};

function solutionSteps(result) {
  const steps = Object.entries(solutionActions).filter(([key]) => result.strategy[key]).map(([, label]) => label);
  return steps.length ? '<ul class="solution-steps">' + steps.map(step => '<li>' + step + '</li>').join('') + '</ul>' :
    '<p class="note">Keep current operations. No tested intervention improved on the baseline under the model’s scoring and access checks.</p>';
}

function solutions() {
  const { baseline, best, start } = comparison ?? {};
  return '<section class="mini-card"><div class="card-head"><h3>Recommended solutions</h3><span class="pill">Simulation</span></div>' +
    '<p class="note">' + (comparison ? 'Last trial used the scenario at +' + duration(start) + '.' :
      'Test signal timing, emergency routing and school pickup against the current scenario. The recommendation uses five matched runs.') + '</p>' +
    (best ? '<h4>' + escape(best.name) + '</h4>' + solutionSteps(best) + metricCells([
      ['Mean delay per trip', sec(baseline.loss) + ' → ' + sec(best.loss) + ' s'],
      ['Completed trips', num(baseline.completed) + ' → ' + num(best.completed)],
    ]) : '') +
    '<div class="button-row">' + (comparison ? button('View full comparison', 'results') : '') +
    (evaluating ? '<span class="quiet" role="status">Testing five scenarios…</span>' : button('Test solutions', 'trials', undefined, true)) +
    '</div></section>';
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
    '<div class="button-row">' + button('See solutions', 'solutions', undefined, true) +
    (report?.road ? button('Zoom to busiest road', 'road', report.road.id) : report ? button('View area', 'area', report.id) : '') +
    '</div><div class="button-row">' +
    button('Live traffic', 'live-traffic') + button('Street cameras', 'street-cameras') + '</div>' +
    (streetIncidents.status === 'observed' ? '<p class="quiet">' + num(streetIncidents.items.length) + ' active reports and recent crashes · iTIC / Longdo</p>' : '') +
    '<button class="link-button water-summary" data-action="water-observations">' + escape(gaugeSummary()) + ' ›</button></section>' +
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
  let body;
  if (tab === 'routes') body = routePanel();
  else if (!scenarioMode) {
    body = tab === 'traffic' ? roadCard(state.selectedRoad) + trafficReports() : tab === 'cameras' ? cameraDirectory() : liveDataPanel();
  } else if (tab === 'solutions') body = solutions();
  else body = answerCard() + roadCard(state.selectedRoad) + (tab === 'cameras' ? cameraDirectory() :
    controls() + reportCard(report) + (tab === 'overview' && !report && selectedRoad === null ? intelligenceCard() : '') +
    (['overview', 'traffic', 'flood', 'safety'].includes(tab) ? alerts() : ''));
  if (body === lastDesk) return;
  lastDesk = body;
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
  const camera = allCameras().find(candidate => candidate.id === id);
  if (!camera) return;
  if ((camera.video || id === 'doh') && !$('modal').open) return playWebcam(camera);
  showingCamera = camera;
  if (camera.lon) map?.focus(camera, 15.2);
  const video = camera.video ? '<div class="camera-player-shell" id="player-shell"><button class="action primary" data-modal="video">Play public video</button></div>'
    : id === 'doh' ? '<div class="camera-player-shell" id="player-shell"><button class="action primary" data-modal="agency">Load CCTV viewer</button></div>'
    : camera.snapshot ? '<div class="camera-player-shell snapshot-shell" id="snapshot-shell" hidden><img class="camera-snapshot" alt="' + escape(camera.name) +
      '" hidden></div><p class="quiet" id="snapshot-status" role="status">Requesting a frame…</p><p class="map-provider" id="snapshot-alternatives" hidden>' +
      '<button class="action compact" data-modal="camera-alternative">Try Vibhavadi Soi 3 street webcam</button></p>'
    : id.startsWith('itic-') ? '<p class="note">This listing has no published image link. Check the provider directory for availability.</p>'
    : id.startsWith('bma-') ? '<p class="note">Published camera location. Use the BMA portal to request footage.</p>' : '';
  modal(camera.name, camera.kind, video + '<p class="note">' + escape(camera.provider) +
    ' · ' + escape(camera.area) + '</p><p class="quiet">' + (camera.video ? 'The embedded YouTube player connects to the publisher when you press Play.'
      : 'Camera footage and image freshness are provided by the publisher.') +
    '</p><p><a href="' + escape(camera.page) + '" target="_blank" rel="noopener">Open publisher ↗</a></p>');
  clearTimeout(snapshotTimer);
  if (camera.snapshot) refreshSnapshot(camera);
}

function refreshSnapshot(camera) {
  const img = $('modal').querySelector('.camera-snapshot');
  if (!$('modal').open || !img || showingCamera !== camera) return;
  const status = $('snapshot-status');
  const next = () => { snapshotTimer = setTimeout(() => refreshSnapshot(camera), 15_000); };
  const frame = new Image();
  const timeout = setTimeout(() => finish(false), 10_000);
  function finish(loaded) {
    clearTimeout(timeout);
    frame.onload = frame.onerror = null;
    if (!status.isConnected || !$('modal').open || showingCamera !== camera) return;
    if (loaded) {
      $('snapshot-shell').hidden = false;
      $('snapshot-alternatives').hidden = true;
      frame.className = img.className;
      frame.alt = img.alt;
      img.replaceWith(frame);
      status.textContent = 'Image retrieved ' + bangkokClock.format(Date.now()) + ' ICT · camera capture time may appear in the image.';
    } else {
      status.textContent = img.hidden ? 'The camera did not return a frame. Retrying…' : 'Latest update failed. The previous image remains visible.';
      $('snapshot-alternatives').hidden = false;
    }
    next();
  }
  frame.onload = () => finish(true);
  frame.onerror = () => finish(false);
  frame.src = camera.snapshot + '&_=' + Date.now();
}

function showSources() {
  modal('Sources and coverage', 'FLOW BANGKOK', '<section class="mini-card"><h3>Road geometry</h3><p class="note">Snapshot ' +
    escape(earth?.source.snapshot) + ' · ' + num(earth?.roads.length) +
    ' directed road segments. Arterials, tertiary roads and some local connections inside the metro extract. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a></p></section>' +
    '<section class="mini-card"><h3>Satellite and camera providers</h3><p class="note">OpenFreeMap Positron for street tiles. Esri World Imagery for satellite display under <a href="https://www.esri.com/en-us/legal/terms/web-site-service" target="_blank" rel="noopener">Esri’s service terms</a>. Street video uses the publisher’s player. Agency CCTV is available through public provider directories.</p></section>' +
    '<section class="mini-card"><h3>Observed feeds</h3><p class="note">NOAA reports airport weather. The Drainage and Sewerage Department, Bangkok Metropolitan Administration, provides road water readings via <a href="https://flood.pop.in.th/" target="_blank" rel="noopener">POPNIX Flood</a>. Live road speed lookup uses a server-side TomTom key when configured.</p></section>' +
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
    solutionSteps(data.best) +
    '<table class="results-table"><thead><tr><th>MEASURE</th><th>BASELINE</th><th>SELECTED</th></tr></thead><tbody>' +
    values.map(([label, field, formatting, lower]) => {
      const before = data.baseline[field], after = data.best[field];
      const tone = before == null || after == null || before === after ? '' : ((after < before) === lower ? 'good' : 'worse');
      return '<tr><td>' + label + '</td><td>' + formatting(before) + '</td><td class="' + tone + '">' + formatting(after) + '</td></tr>';
    }).join('') + '</tbody></table><div class="mini-card"><h3>Candidate evidence</h3>' +
    data.outcomes.map(candidate => '<p class="quiet">' + escape(candidate.name) + ' · score ' + sec(candidate.score) +
      ' · ' + num(candidate.completed) + '/' + num(candidate.cohort) + ' completed' +
      (candidate.eligible ? '' : ' · filtered by access or emergency guardrail') + '</p>').join('') + '</div>' +
    '<div class="button-row">' + (data.best.name !== data.baseline.name ? '<button class="action primary" data-modal="apply">Apply in simulation</button>' : '') +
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
  $('model-demand').textContent = 'Scenario demand ' + sec(state.demandFactor) + '× based on Bangkok time and weekday.';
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
for (const id of modelLayers) $('layer-' + id).closest('label').classList.add('scene-simulation');
$('webcam-choices').innerHTML = cameras.filter(camera => camera.video).map(camera =>
  '<button class="action compact" data-camera="' + camera.id + '" aria-pressed="false">▶ ' + escape(camera.name.split(' · ').at(-1) === 'Soi 3' ? 'Vibhavadi Soi 3' : camera.name.split(' · ').at(-1)) + '</button>').join('') +
  '<button class="action compact" data-camera="doh" aria-pressed="false">Highway CCTV</button>';
$('webcam-choices').onclick = event => {
  const id = event.target.closest('[data-camera]')?.dataset.camera;
  const camera = cameras.find(item => item.id === id);
  if (camera) playWebcam(camera);
};
$('close-camera-deck').onclick = stopWebcam;
$('layer-speeds').disabled = true;
configureSearch($('search'), $('global-query'), $('clear-search'));
$('weather').onclick = showWeather;
$('wall-clock').textContent = bangkokWall.format(Date.now()) + ' ICT';
setInterval(() => { $('wall-clock').textContent = bangkokWall.format(Date.now()) + ' ICT'; }, 15_000);
refreshWeather();
setInterval(refreshWeather, 60_000);
refreshRoadWater();
setInterval(refreshRoadWater, 120_000);
refreshStreetFeed('cameras');
refreshStreetFeed('incidents');
refreshStreetFeed('congestion');
refreshStreetFeed('inventory');
refreshObservations();
configureAppleMap();
setInterval(() => refreshStreetFeed('cameras'), 300_000);
setInterval(() => refreshStreetFeed('incidents'), 120_000);
setInterval(() => refreshStreetFeed('congestion'), 120_000);
setInterval(refreshObservations, 60_000);
setInterval(() => map?.refreshSpeeds(), 60_000);
$('tabs').innerHTML = modules.map(([id, label]) => '<button data-tab="' + id + '" aria-pressed="' + (id === tab) +
  '" class="' + (liveTabs.has(id) ? '' : 'scene-simulation') + '">' + label + '</button>').join('');
$('tabs').addEventListener('click', event => { const id = event.target.closest('[data-tab]')?.dataset.tab; if (id) setTab(id); });
$('open-live').onclick = () => setScene(false);
$('open-simulation').onclick = () => setScene(true);
$('check-feeds').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = 'Checking…';
  try {
    await Promise.all([refreshObservations(), refreshWeather(), refreshRoadWater(),
      refreshStreetFeed('incidents'), refreshStreetFeed('congestion'), refreshStreetFeed('cameras')]);
  } finally {
    button.disabled = false;
    button.textContent = 'Check feeds';
  }
};
$('observation-strip').onclick = event => {
  const feed = event.target.closest('[data-feed]')?.dataset.feed;
  if (feed) {
    $('open-live').click();
    toggleObservation(feed, true);
  }
};
$('toggle-layers').onclick = event => {
  const control = event.currentTarget;
  const expanded = control.closest('.left').classList.toggle('expanded');
  control.setAttribute('aria-expanded', String(expanded));
};
$('layer-list').addEventListener('change', event => {
  const id = event.target.dataset.layer;
  if (!id) return;
  map?.setLayer(id, event.target.checked);
  if (id === 'traffic') $('model-legend').hidden = !event.target.checked;
  if (id === 'speeds') {
    speedPresentation(event.target.checked ? 'loading' : 'off');
    if (event.target.checked) map?.refreshSpeeds();
  }
  if (id === 'vehicles') context();
  if (Object.hasOwn(observations, id) && tab === 'live') renderDesk(true);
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
    case 'solutions': $('open-solutions').click(); break;
    case 'live-traffic': setTab('traffic'); $('desk-content').scrollTop = 0; break;
    case 'route-tab': setTab('routes'); $('desk-content').scrollTop = 0; break;
    case 'route-from-road':
    case 'route-to-road':
      setRouteEndpoint(action.dataset.action === 'route-from-road' ? 'from' : 'to', Number(val));
      setTab('routes');
      $('desk-content').scrollTop = 0;
      break;
    case 'route-compare': compareRoutes(); break;
    case 'route-option': routeOption = val; paintRoute(true); renderDesk(true); break;
    case 'street-cameras': setTab('cameras'); $('desk-content').scrollTop = 0; break;
    case 'street-incident': showStreetIncident(val); break;
    case 'observation-toggle': toggleObservation(val); break;
    case 'observation-list': showObservationList(val); break;
    case 'longdo-map': openLongdoMap(); break;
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
  if (event.target.id === 'camera-query') {
    cameraQuery = event.target.value;
    $('camera-results').innerHTML = cameraRows(allCameras().filter(camera =>
      (camera.name + ' ' + camera.provider).toLowerCase().includes(cameraQuery.toLowerCase())));
  }
  if (event.target.dataset.param || event.target.dataset.roadCapacity) event.target.parentElement.querySelector('b').textContent = event.target.value + event.target.dataset.unit;
});
$('desk-content').addEventListener('change', event => {
  if ('roadCapacity' in event.target.dataset) send('road-capacity', { id: Number(event.target.dataset.roadCapacity), ratio: Number(event.target.value) });
  if (event.target.dataset.param) send('parameter', { name: event.target.dataset.param, value: inputNumber(event.target.value) });
  if (event.target.id === 'school-select') school = Number(event.target.value);
  if (event.target.id === 'from-select') origin = Number(event.target.value);
  if (event.target.id === 'hospital-select') hospital = Number(event.target.value);
  if (event.target.id === 'route-from' || event.target.id === 'route-to') {
    setRouteEndpoint(event.target.id === 'route-from' ? 'from' : 'to', Number(event.target.value));
  }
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
  const camera = allCameras().find(item => item.name.toLowerCase().includes(query));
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

$('modal').addEventListener('close', () => {
  clearTimeout(snapshotTimer);
  appleMap?.destroy();
  appleMap = null;
  $('dialog-body').textContent = '';
  showingCamera = null;
});
$('modal').addEventListener('click', event => {
  const action = event.target.closest('[data-modal]')?.dataset.modal;
  if (action === 'close') $('modal').close();
  if (action === 'locate-observation') {
    const { feed, id } = event.target.closest('[data-feed]').dataset;
    const item = liveReadings[feed]?.items.find(row => row.id === id);
    if (item) {
      toggleObservation(feed, true);
      map?.focus(item, feed === 'aircraft' ? 11.8 : 14);
      showObservation(feed, id);
    }
  }
  if (action === 'camera-alternative') showCamera('vibhavadi');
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
$('apple-view').onclick = async () => {
  modal('Apple Maps', 'MAPKIT JS', '<div id="apple-preview"></div><p class="quiet" id="apple-preview-status">Loading Apple Maps…</p>' +
    '<p><a href="' + escape($('apple-maps').href) + '" target="_blank" rel="noopener">Open in Apple Maps ↗</a></p>');
  const status = $('apple-preview-status');
  try {
    const { center, zoom } = appleView;
    appleMap = await showAppleMap($('apple-preview'), appleToken, center, Math.min(1, 0.6 * 2 ** (11 - zoom)));
    status.textContent = appleMap ? 'Apple traffic is shown where Apple provides coverage.' : '';
  } catch {
    status.textContent = 'Apple Maps could not initialize. Check the configured Maps token or open Apple Maps in your browser.';
  }
};
$('open-solutions').onclick = () => {
  setTab('solutions');
  $('desk-content').scrollTop = 0;
};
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
  if (scenarioMode && event.code === 'Space' && event.target === document.body && !$('modal').open) {
    event.preventDefault();
    send('play');
  }
});

worker.onmessage = ({ data }) => {
  switch (data.type) {
    case 'state': updateState(data); break;
    case 'route-plan':
      if (data.requestId !== routeRequest || !routeResult) break;
      routePending = false;
      routeResult.options = data.options;
      routeOption = data.options.at(-1)?.id ?? 'direct';
      paintRoute(true);
      renderDesk(true);
      break;
    case 'evaluating':
      evaluating = true;
      document.documentElement.dataset.evaluating = 'true';
      $('compare').disabled = true;
      $('compare').textContent = 'Testing plans…';
      $('next').disabled = true;
      renderDesk(true);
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
      renderDesk(true);
      if (data.open && scenarioMode) showResults();
      else toast(comparison.best.name + ' selected');
      break;
    case 'show-results': if (scenarioMode) showResults(data.comparison); break;
    case 'act':
      if (!scenarioMode) break;
      if (data.act === 0 || data.act === 2) map?.reset();
      if (data.place !== null) map?.focus(earth.nodes[data.place], 13.7);
      setTab(({ 0: 'overview', 1: 'schools', 2: 'flood', 3: 'safety', 4: 'rescue', 5: 'overview', 6: 'lab' })[data.act]);
      toast(data.name);
      break;
    case 'notice': toast(data.text); break;
    case 'error':
      evaluating = false;
      routePending = false;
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
    if (scenarioMode) send('view', { active: true });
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
        imagery: setImagery, viewport: mapContext, weather: showWeather, gauge: showRoadWater,
        speeds: speedPresentation, incident: showStreetIncident, observation: showObservation,
        ready: () => {
          $('load-message').hidden = true;
          map.setSimulation(scenarioMode);
          context(map.viewport());
          map.showWeather(weather?.readings ?? []);
          map.showGauges(roadWater?.gauges ?? []);
          map.showStreetItems('street-cameras', streetCameras.items);
          map.showStreetItems('street-incidents', streetIncidents.items);
          map.showStreetItems('street-inventory', cameraInventory.items);
          for (const key of Object.keys(observations)) map.setLayer(key, $('layer-' + key).checked);
          paintObservations();
          paintRoute();
          map.setLayer('speeds', $('layer-speeds').checked);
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

import { cameras, facility, featureCollection, floodGeometry, lineFeature, METRO_BOUNDS, METRO_CENTER,
  pointFeature, polygonFeature, roadsForMap, sites, zones } from './geography.mjs';

const EMPTY = featureCollection([]);
const colors = { cyan: '#087c90', amber: '#e6a017', red: '#da2946', blue: '#337fec', lime: '#428e62' };
const streetColors = {
  park: { 'fill-color': '#deecd8' }, water: { 'fill-color': '#bad7eb' },
  landcover_wood: { 'fill-color': '#dcead8' }, waterway: { 'line-color': '#afcfe6' },
};

const dynamicColor = ['match', ['get', 'level'],
  'closed', colors.red, 'severe', '#ff8d64', 'busy', colors.amber, 'wet', colors.blue, colors.cyan];

const source = (data = EMPTY) => ({ type: 'geojson', data });
const show = (yes) => yes ? 'visible' : 'none';
const boundsFromPoints = (a, b) => [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)];

export class CityMap {
  constructor(extract, callbacks, streetStyle) {
    this.extract = extract;
    this.callbacks = callbacks;
    this.roadStates = new Map();
    this.visible = { roads: true, traffic: true, water: true, issues: true, cameras: true, sites: true, vehicles: true, risk: false, weather: false, gauges: false, canals: false, river: false, rain: false, reports: false };
    this.mode = 'street';
    const streetLayers = (streetStyle?.layers ?? []).map(layer => streetColors[layer.id]
      ? { ...layer, paint: { ...layer.paint, ...streetColors[layer.id] } } : layer);
    this.streetLayerIDs = streetLayers.map(layer => layer.id);
    this.streetAvailable = false;
    this.vehicleTarget = new Map();
    this.vehicleAnimation = 0;
    this.loaded = false;
    this.terrainLoaded = false;
    this.satelliteTimer = null;
    this.scopePoints = null;
    this.markers = new Map();
    this.pending = null;
    this.previousSelected = null;

    this.map = new window.maplibregl.Map({
      container: 'map', center: METRO_CENTER, zoom: 10.55, pitch: 0, maxPitch: 67, minZoom: 9.3, maxZoom: 19,
      maxBounds: [[100.02, 13.19], [101.25, 14.17]], renderWorldCopies: false, attributionControl: false,
      style: {
        version: 8,
        ...(streetStyle?.glyphs && { glyphs: streetStyle.glyphs }),
        ...(streetStyle?.sprite && { sprite: streetStyle.sprite }),
        sources: {
          ...streetStyle?.sources,
          imagery: {
            type: 'raster', tileSize: 256, minzoom: 0, maxzoom: 19,
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            attribution: '<a href="https://www.esri.com/en-us/legal/terms/web-site-service" target="_blank" rel="noopener">Imagery © Esri and contributors</a>',
          },
          roads: { ...source(roadsForMap(extract)), tolerance: 0.35 },
          flow: source(), flood: source(), positions: source(), selection: source(), mission: source(), roi: source(), gauges: source(),
        },
        layers: [
          { id: 'ground', type: 'background', paint: { 'background-color': '#edf1f4' } },
          ...streetLayers,
          { id: 'imagery', source: 'imagery', type: 'raster', layout: { visibility: 'none' }, paint: { 'raster-brightness-max': 0.72, 'raster-saturation': -0.23, 'raster-contrast': 0.08 } },
          { id: 'flood-fill', type: 'fill', source: 'flood', paint: { 'fill-color': '#377be7', 'fill-opacity': 0.22 } },
          { id: 'flood-line', type: 'line', source: 'flood', paint: { 'line-color': colors.blue, 'line-width': 1.65, 'line-dasharray': [3, 2] } },
          { id: 'roads', type: 'line', source: 'roads', layout: { 'line-join': 'round' }, paint: {
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.38, 12, 0.8, 15, 1.35, 18, 2.2],
            'line-color': ['match', ['get', 'rank'], 1, '#64a884', 2, '#94b6a6', '#aab8c4'],
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.23, 13, 0.53, 17, 0.64],
          } },
          { id: 'road-hit', type: 'line', source: 'roads', paint: { 'line-color': '#111418', 'line-width': 11, 'line-opacity': 0.001 } },
          { id: 'busy-roads', type: 'line', source: 'flow', filter: ['!=', ['get', 'level'], 'closed'],
            layout: { 'line-join': 'round' }, paint: { 'line-color': dynamicColor,
              'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.1, 14, 2.25, 17, 3.4], 'line-opacity': 0.91 } },
          { id: 'closed-roads', type: 'line', source: 'flow', filter: ['==', ['get', 'level'], 'closed'],
            paint: { 'line-color': colors.red, 'line-width': 2.7, 'line-dasharray': [2, 1] } },
          { id: 'vehicle-points', type: 'circle', source: 'positions', paint: {
            'circle-radius': ['match', ['get', 'kind'], 'emergency', 6, 'bus', 3.1, 'motorcycle', 2.25, 2],
            'circle-color': ['match', ['get', 'kind'], 'emergency', colors.cyan, 'bus', colors.blue, 'motorcycle', colors.amber, '#e0eff3'],
            'circle-opacity': 0.9, 'circle-stroke-color': '#081a21', 'circle-stroke-width': 0.55,
          } },
          { id: 'mission-halo', type: 'line', source: 'mission', paint: { 'line-color': colors.cyan, 'line-width': 8, 'line-opacity': 0.23 } },
          { id: 'mission-line', type: 'line', source: 'mission', paint: { 'line-color': colors.cyan, 'line-width': 3 } },
          { id: 'selected-road', type: 'line', source: 'selection', paint: { 'line-color': '#fff8df', 'line-width': 4 } },
          { id: 'roi-fill', type: 'fill', source: 'roi', paint: { 'fill-color': '#67d6d8', 'fill-opacity': 0.15 } },
          { id: 'roi-outline', type: 'line', source: 'roi', paint: { 'line-color': colors.cyan, 'line-width': 1.8, 'line-dasharray': [3, 1.8] } },
          { id: 'road-gauges', type: 'circle', source: 'gauges', layout: { visibility: 'none' }, paint: {
            'circle-color': ['match', ['get', 'level'], 'water', '#005ac9', 'low', '#6aa1c5', '#788695'],
            'circle-radius': ['match', ['get', 'level'], 'water', 6, 4],
            'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5,
          } },
        ],
      },
    });

    this.map.addControl(new window.maplibregl.ScaleControl({ maxWidth: 105, unit: 'metric' }), 'bottom-left');
    this.map.on('sourcedata', event => {
      if (event.sourceId === 'openmaptiles' && event.tile?.state === 'loaded' && !this.streetAvailable) {
        this.streetAvailable = true;
        if (this.mode === 'street') this.callbacks.imagery('street');
      }
      if (event.sourceId === 'imagery' && event.tile?.state === 'loaded' && !this.terrainLoaded) {
        this.terrainLoaded = true;
        clearTimeout(this.satelliteTimer);
        if (this.mode === 'satellite' || this.mode === 'night') this.callbacks.imagery('satellite');
      }
    });
    this.map.on('load', () => {
      this.loaded = true;
      this.initializeMarkers();
      this.fitMetro(0);
      this.applyMode(this.mode);
      if (this.pending) this.update(this.pending);
      this.callbacks.ready();
    });
    this.map.on('moveend', () => {
      this.syncMarkers();
      for (const [kind, readings] of Object.entries(this.popnixData ?? {})) this.showPopnix(kind, readings);
      this.callbacks.viewport(this.viewport());
    });
    this.map.on('mousemove', event => {
      this.callbacks.cursor(event.lngLat);
      if (this.scopePoints?.length === 1) this.setScope(boundsFromPoints(this.scopePoints[0], event.lngLat));
    });
    this.map.on('click', event => this.clicked(event));
  }

  clicked(event) {
    if (this.scopePoints) {
      this.scopePoints.push(event.lngLat);
      if (this.scopePoints.length < 2) return this.callbacks.scopeInstruction(false);
      const rect = boundsFromPoints(...this.scopePoints);
      this.scopePoints = null;
      this.map.getCanvas().style.cursor = '';
      if (rect[2] - rect[0] < 0.0001 || rect[3] - rect[1] < 0.0001) {
        this.setScope(null);
        this.callbacks.scope(null);
      } else {
        this.setScope(rect);
        this.callbacks.scope(rect);
      }
      return;
    }
    if (this.visible.gauges) {
      const gauge = this.map.queryRenderedFeatures(
        [[event.point.x - 4, event.point.y - 4], [event.point.x + 4, event.point.y + 4]], { layers: ['road-gauges'] },
      )[0];
      if (gauge) return this.callbacks.gauge(gauge.properties.id);
    }
    const q = this.map.queryRenderedFeatures(
      [[event.point.x - 4, event.point.y - 4], [event.point.x + 4, event.point.y + 4]],
      { layers: ['busy-roads', 'closed-roads', 'road-hit'] },
    );
    if (!q.length) return this.callbacks.road(null);
    const { id, reverse } = q[0].properties;
    const weight = i => (this.roadStates.get(i)?.queue ?? 0) + (this.roadStates.get(i)?.closed ? 50 : 0);
    this.callbacks.road(reverse >= 0 && weight(reverse) > weight(id) ? reverse : id);
  }

  beginScope() {
    this.scopePoints = [];
    this.map.getCanvas().style.cursor = 'crosshair';
    this.callbacks.scopeInstruction(true);
  }

  cancelScope() {
    this.scopePoints = null;
    this.map.getCanvas().style.cursor = '';
    this.setScope(null);
  }

  setScope(rect) {
    if (!this.loaded) return;
    this.map.getSource('roi').setData(rect ? featureCollection([
      polygonFeature([[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]], [rect[0], rect[1]]]),
    ]) : EMPTY);
  }

  applyMode(mode) {
    this.mode = mode;
    if (!this.loaded) return;
    clearTimeout(this.satelliteTimer);
    const satellite = mode === 'satellite' || mode === 'night';
    for (const layer of this.streetLayerIDs) this.map.setLayoutProperty(layer, 'visibility', show(mode === 'street'));
    this.map.setPaintProperty('ground', 'background-color', mode === 'night' ? '#15222f' : '#edf1f4');
    this.map.setLayoutProperty('imagery', 'visibility', show(satellite));
    this.map.setPaintProperty('imagery', 'raster-saturation', mode === 'night' ? -0.81 : -0.23);
    this.map.setPaintProperty('imagery', 'raster-brightness-max', mode === 'night' ? 0.4 : 0.72);
    if (!satellite || this.terrainLoaded) {
      this.callbacks.imagery(satellite ? 'satellite' : (mode === 'street' && this.streetAvailable ? 'street' : 'offline'));
    } else {
      this.callbacks.imagery('connecting');
      this.satelliteTimer = setTimeout(() => {
        if (!this.terrainLoaded && (this.mode === 'satellite' || this.mode === 'night')) this.callbacks.imagery('unavailable');
      }, 9000);
    }
  }

  initializeMarkers() {
    for (const zone of zones) this.addMarker('area-' + zone.id, zone, 'area-marker', zone.name, () => this.callbacks.area(zone.id));
    for (const camera of cameras.filter(item => item.lon !== undefined)) {
      this.addMarker('camera-' + camera.id, camera, 'camera-marker', camera.name, () => this.callbacks.camera(camera.id));
    }
    for (const id of [...sites.schools, ...sites.hospitals]) {
      const node = this.extract.nodes[id];
      this.addMarker('site-' + id, node, 'site-marker ' + facility(id).toLowerCase(), node.name,
        () => this.callbacks.site(id));
    }
  }

  addMarker(id, at, style, label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'map-marker ' + style;
    button.setAttribute('aria-label', label);
    button.title = label;
    if (style === 'area-marker') {
      const dot = document.createElement('span');
      dot.className = 'area-light';
      const name = document.createElement('span');
      name.className = 'area-label';
      name.textContent = label;
      const score = document.createElement('span');
      score.className = 'area-score';
      button.append(dot, name, score);
    } else if (style === 'camera-marker') {
      button.innerHTML = '<i class="camera-shape" aria-hidden="true"></i>';
    } else {
      button.textContent = style.includes('hospital') ? '+' : style.includes('weather') ? '°' : 'S';
    }
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      action();
    });
    const marker = new window.maplibregl.Marker({ element: button, anchor: 'center', subpixelPositioning: true })
      .setLngLat([at.lon, at.lat]).addTo(this.map);
    this.markers.set(id, { marker, button, at });
  }

  syncMarkers() {
    const detail = this.map.getZoom() > 12.7;
    const bounds = this.map.getBounds();
    for (const [id, { button, at }] of this.markers) {
      const layer = id.startsWith('area') ? 'issues' : id.startsWith('camera') ? 'cameras' : id.startsWith('weather') ? 'weather' : ['canals', 'river', 'rain', 'reports'].find(x => id.startsWith(x + '-')) ?? 'sites';
      const visible = this.visible[layer] && (detail || (layer !== 'sites' && (!id.startsWith('camera') || id === 'camera-asok'))) && bounds.contains([at.lon, at.lat]);
      button.hidden = !visible;
    }
  }

  setLayer(id, visible) {
    this.visible[id] = visible;
    if (!this.loaded) return;
    const layers = { roads: ['roads'], traffic: ['busy-roads', 'closed-roads'], water: ['flood-fill', 'flood-line'],
      vehicles: ['vehicle-points'], gauges: ['road-gauges'] }[id];
    if (layers) for (const layer of layers) this.map.setLayoutProperty(layer, 'visibility', show(visible));
    this.syncMarkers();
    if (this.pending) this.update(this.pending);
  }

  showGauges(gauges) {
    if (!this.loaded) return;
    this.gauges = gauges;
    this.map.getSource('gauges').setData(featureCollection(gauges.map(gauge => pointFeature(
      gauge, { id: gauge.id, level: gauge.status === 'observed' ? gauge.depth >= 5 ? 'water' : 'low' : 'stale' },
    ))));
    this.map.setLayoutProperty('road-gauges', 'visibility', show(this.visible.gauges));
  }

  showPopnix(kind, readings = []) {
    if (!this.loaded) return;
    this.popnixData ??= {};
    this.popnixData[kind] = readings;
    const prefix = kind + '-';
    const current = new Set();
    const bounds = this.map.getBounds();
    for (const row of readings) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue;
      if (!bounds.contains([row.lon, row.lat])) continue;
      const id = prefix + row.id;
      current.add(id);
      const value = kind === 'canals' || kind === 'river' ? (row.level == null ? '—' : row.level.toFixed(2) + 'm')
        : kind === 'rain' ? (row.r1h == null ? '—' : row.r1h + 'mm') : 'R' + row.depth;
      const suffix = row.status === 'stale' ? ' · stale' : kind === 'reports' ? ' · unverified report' : ' · fresh';
      const label = row.name + ' · ' + value + suffix;
      if (!this.markers.has(id)) this.addMarker(id, row, 'site-marker popnix-marker ' + kind, label, () => this.callbacks.observation(kind, row.id));
      const item = this.markers.get(id);
      item.at = row; item.marker.setLngLat([row.lon, row.lat]); item.button.textContent = value;
      item.button.classList.toggle('observation-stale', row.status === 'stale');
      item.button.classList.toggle('observation-unverified', kind === 'reports');
      const measured = Number.isFinite(row.measuredAt) ? new Date(row.measuredAt).toISOString() : 'time unavailable';
      item.button.title = label + ' · ' + measured;
      item.button.setAttribute('aria-label', label + ' · measured ' + measured);
    }
    for (const [id, item] of this.markers) if (id.startsWith(prefix) && !current.has(id)) { item.marker.remove(); this.markers.delete(id); }
    this.syncMarkers();
  }

  update(state) {
    this.pending = state;
    if (!this.loaded) return;
    this.roadStates = new Map(state.roadStates.map(road => [road.id, road]));
    const flow = state.roadStates.flatMap(road => {
      const original = this.extract.roads[road.id];
      const level = road.closed ? 'closed' : road.obstruction || road.queue >= 6 || road.load >= 0.84 ? 'severe'
        : this.visible.risk && road.risk >= 35 ? 'severe'
        : road.queue >= 3 || road.load >= 0.53 ? 'busy' : road.wet > 0.35 ? 'wet' : null;
      return level ? [lineFeature(original.shape, { id: road.id, level })] : [];
    });
    this.map.getSource('flow').setData(featureCollection(flow));
    const floodKey = state.flood + ':' + (state.floodBounds ?? []).join(',');
    if (floodKey !== this.previousFlood) {
      this.previousFlood = floodKey;
      const base = floodGeometry(state.flood);
      const b = state.floodBounds;
      if (b) base.features.push(polygonFeature([[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]],[b[0],b[1]]]));
      this.map.getSource('flood').setData(base);
    }
    const mission = state.emergency;
    const current = mission?.current?.filter(id => this.extract.roads[id]) ?? [];
    const routeKey = current.join(',') + ':' + (mission?.arrived ?? '');
    if (this.previousMission !== routeKey) {
      this.previousMission = routeKey;
      this.map.getSource('mission').setData(featureCollection(
        mission?.arrived === null ? current.map(id => lineFeature(this.extract.roads[id].shape, { id })) : [],
      ));
    }
    if (state.metrics.time !== this.vehicleTime || state.positions.length !== this.vehicleTarget.size) this.animateVehicles(state);
    if (state.selectedRoad?.id !== this.previousSelected) {
      this.previousSelected = state.selectedRoad?.id;
      this.map.getSource('selection').setData(state.selectedRoad
        ? featureCollection([lineFeature(this.extract.roads[state.selectedRoad.id].shape, { id: state.selectedRoad.id })]) : EMPTY);
    }
    for (const report of state.reports) {
      const marker = this.markers.get('area-' + report.id)?.button;
      if (!marker) continue;
      marker.querySelector('.area-score').textContent = report.score;
      marker.classList.toggle('warn', report.score >= 23 || report.closed > 0);
      marker.classList.toggle('high', report.score >= 45 || report.closed > 12);
    }
    this.map.setLayoutProperty('vehicle-points', 'visibility', show(this.visible.vehicles || Boolean(mission?.position)));
    this.syncMarkers();
  }

  animateVehicles(state) {
    const previous = this.vehicleTime > state.metrics.time ? new Map() : this.vehicleTarget;
    this.vehicleTime = state.metrics.time;
    this.vehicleTarget = new Map(state.positions.map(vehicle => [vehicle.id, vehicle]));
    cancelAnimationFrame(this.vehicleAnimation);
    if (!state.positions.length) {
      this.map.getSource('positions').setData(EMPTY);
      return;
    }
    const start = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.min(950, 4000 / state.speed);
    let last = -Infinity;
    const render = now => {
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      if (t === 1 || now - last >= 66) {
        last = now;
        const positions = state.positions.map(vehicle => {
          const point = interpolateRoad(this.extract.roads, previous.get(vehicle.id), vehicle, t);
          return pointFeature({ lon: point[0], lat: point[1] }, { kind: vehicle.kind });
        });
        this.map.getSource('positions').setData(featureCollection(positions));
      }
      if (t < 1) this.vehicleAnimation = requestAnimationFrame(render);
    };
    this.vehicleAnimation = requestAnimationFrame(render);
  }

  showWeather(readings) {
    if (!this.loaded) return;
    for (const reading of readings) {
      if (reading.lat == null || reading.lon == null || reading.status !== 'observed') continue;
      const id = 'weather-' + reading.station;
      const title = reading.name + ' weather observation';
      if (!this.markers.has(id)) this.addMarker(id, reading, 'site-marker weather-marker', title, this.callbacks.weather);
      const item = this.markers.get(id);
      item.button.textContent = Math.round(reading.celsius) + '°';
    }
    const fresh = new Set(readings.filter(item => item.status === 'observed').map(item => 'weather-' + item.station));
    for (const [id, item] of this.markers) if (id.startsWith('weather-') && !fresh.has(id)) {
      item.marker.remove();
      this.markers.delete(id);
    }
    this.syncMarkers();
  }

  viewport() {
    const bounds = this.map.getBounds();
    return this.detail() ? [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()] : null;
  }

  zoom(step) { this.map.easeTo({ zoom: this.map.getZoom() + step, duration: 280 }); }
  reset() { this.fitMetro(); }
  pitch() { this.map.easeTo({ pitch: this.map.getPitch() > 15 ? 0 : 52, bearing: this.map.getPitch() > 15 ? 0 : -16, duration: 750 }); }
  focus(loc, zoom = 13.3) { this.map.flyTo({ center: [loc.lon, loc.lat], zoom, duration: 930, essential: false }); }
  follow(point) { this.map.easeTo({ center: point, duration: 390, animate: true }); }
  detail() { return this.map.getZoom() > 13; }
  fitMetro(duration = 800) {
    const { clientWidth, clientHeight } = this.map.getContainer();
    const narrow = clientWidth <= 690;
    this.map.fitBounds(METRO_BOUNDS, { duration, pitch: 0, bearing: 0,
      padding: narrow ? { top: 29, bottom: Math.round(clientHeight * 0.41), left: 16, right: 16 } : {
        top: 48, bottom: 65, left: document.querySelector('.left').offsetWidth + 34,
        right: document.querySelector('.right').offsetWidth + 33,
      } });
  }
}

// Follow the modelled centreline between samples. Skip a tween if the worker crossed
// several links between snapshots instead of drawing a false shortcut.
export function interpolateRoad(roads, previous, next, t) {
  if (!previous || t >= 1 || previous.edge !== next.edge || previous.progress > next.progress) return next.point;
  const shape = roads[next.edge]?.shape;
  if (!shape || !next.length) return next.point;
  let progress = previous.progress + (next.progress - previous.progress) * t;
  for (let i = 1; i < shape.length; i++) {
    const [lat1, lon1] = shape[i - 1];
    const [lat2, lon2] = shape[i];
    const segment = Math.hypot((lat2 - lat1) * 111195, (lon2 - lon1) * 108000);
    if (progress <= segment && segment > 0) {
      const step = progress / segment;
      return [lon1 + (lon2 - lon1) * step, lat1 + (lat2 - lat1) * step];
    }
    progress -= segment;
  }
  return next.point;
}

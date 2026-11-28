import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseAirportWeather, roadWaterFeed, weatherFeed, trafficFeed } from '../src/live-data.mjs';
import { parseStreetCameras, parseStreetEvents, trafficTileUrl } from '../src/street-feeds.mjs';
import { parseAircraft, parseAir, parseCanals, parseRain, parseReports } from '../src/observation-feeds.mjs';
import { observationStatus } from '../src/observations.mjs';
import { createNetwork, demandProfile, Simulation } from '../src/simulation.mjs';
import { createMonitor } from '../src/monitor.mjs';
import { inspectAccessibility } from '../src/analyst-tools.mjs';
import { interpolateRoad } from '../src/map.mjs';

const extract = JSON.parse(await readFile(new URL('../data/bangkok-arterials.json', import.meta.url), 'utf8'));
const network = createNetwork(extract);

test('observations preserve genuine zero and negative readings and flag stale data', () => {
  const now = Date.UTC(2026, 10, 28, 13, 55);
  const station = { code: 'test', lat: 13.75, lng: 100.55, measured_at: '2026-11-28 20:45:00', r1h: 0, wl: -1.18 };
  const [rain] = parseRain({ stations: [station] });
  const [missing] = parseRain({ stations: [{ ...station, r1h: null }] });
  const [canal] = parseCanals({ stations: [station], summary: { stale: true } });
  assert.equal(rain.value, 0);
  assert.equal(rain.measuredAt, now - 10 * 60_000);
  assert.equal(observationStatus('rain', rain, now), 'Current');
  assert.equal(observationStatus('rain', missing, now), 'Unavailable');
  assert.equal(canal.value, -1.18);
  assert.equal(observationStatus('canals', canal, now), 'Stale');
  const [air] = parseAir({ stations: [{ stationID: '02t', lat: 13.75, long: 100.55, AQILast: {
    date: '2026-11-28', time: '20:00', PM25: { value: '-1' }, AQI: { aqi: '43' },
  } }] });
  assert.equal(air.value, null);
  assert.equal(air.aqi, 43);
  const plane = { lat: 13.75, lon: 100.55, flight: 'AIQ3228 ', alt_baro: 1500, seen_pos: 10 };
  const positions = parseAircraft({ now, ac: [plane, { ...plane, seen_pos: 90 }, { ...plane, alt_baro: 'ground' }] }, now);
  assert.equal(positions.length, 1);
  assert.equal(positions[0].measuredAt, now - 10_000);
  assert.equal(observationStatus('aircraft', positions[0], now + 5 * 60_000), 'Stale');
});

test('POPNIX reports stay unverified, empty results clear cleanly, and invalid records are rejected', () => {
  const now = Date.UTC(2026, 10, 28, 13, 10);
  const [report] = parseReports({ ttl_min: 180, cells: [
    { cell: 'cell-a', lat: 13.75, lng: 100.55, depth: 3, n: 2, last: '2026-11-28 20:00:00', district: 'Sample' },
    { cell: 'bad-date', lat: 13.75, lng: 100.55, depth: 2, n: 1, last: '2026-02-31 20:00:00' },
    { cell: 'bad-depth', lat: 13.75, lng: 100.55, depth: null, n: 1, last: '2026-11-28 20:00:00' },
  ] }, now);
  assert.equal(report.id, 'cell-a');
  assert.equal(report.value, 3);
  assert.equal(report.count, 2);
  assert.equal(report.unverified, true);
  assert.equal(report.measuredAt, Date.UTC(2026, 10, 28, 13));
  assert.deepEqual(parseReports({ ttl_min: 180, cells: [] }, now), []);
  assert.throws(() => parseReports({}, now), /Malformed/);
});

test('street feeds retain published images and active Bangkok reports with safe URLs', () => {
  const location = { latitude: '13.75', longitude: '100.55', title: 'Bridge' };
  const cameras = parseStreetCameras([
    { ...location, camid: 'cam1', imgurl: 'https://camera1.iticfoundation.org/jpeg.cgi?camid=PER-3-008' },
    { ...location, camid: 'cam2', imgurl: 'https://camera1.iticfoundation.org/jpeg2.php?camid=X.X.X.X:YYYY' },
    { ...location, camid: 'cam3', imgurl: 'https://unrelated.example/jpeg.cgi?camid=other' },
    { ...location, lat: null, latitude: '17', camid: 'outside' },
  ]);
  assert.deepEqual(cameras.map(camera => Boolean(camera.snapshot)), [true, false, false]);
  const report = { ...location, start: '2026-11-28 18:00:00', stop: '2026-11-28 20:30:00' };
  assert.deepEqual(parseStreetEvents([
    { ...report, eid: '1' }, { ...report, eid: '2', stop: '2026-11-28 19:30:00' },
  ], Date.UTC(2026, 10, 28, 13)).map(event => event.id), ['1']);
  assert.match(trafficTileUrl('test', 11, 1595, 945), /^https:\/\/api\.tomtom\.com\/traffic\/map\/4\/tile\/flow\/relative0/);
  assert.equal(trafficTileUrl('test', 11, 2048, 945), null);
  assert.equal(trafficTileUrl('', 11, 1595, 945), null);
});

test('weather timestamps, coalesced requests and stale recovery', async () => {
  let now = Date.UTC(2026, 10, 28, 12, 35);
  let calls = 0;
  let fail = false;
  const row = { icaoId: 'VTBD', obsTime: now / 1000 - 300, temp: 29 };
  assert.deepEqual(parseAirportWeather([row, { ...row, temp: '29' }]).map(item => item.station), ['VTBD']);
  const read = weatherFeed({ now: () => now, get: async () => {
    calls++;
    if (fail) throw new Error('offline');
    return { ok: true, json: async () => [row] };
  } });
  const [first, same] = await Promise.all([read(), read()]);
  assert.equal(calls, 1);
  assert.deepEqual(first, same);
  assert.equal(first.readings[0].ageMinutes, 5);
  assert.equal(first.status, 'observed');
  fail = true;
  now += 92 * 60_000;
  const later = await read();
  assert.equal(later.status, 'stale');
  assert.equal(later.refreshDelayed, true);
  assert.equal((await weatherFeed({ get: async () => { throw Error('offline'); } })()).status, 'unavailable');
});

test('road gauge readings retain true zero, missing depth, measurement caps and the Bangkok timestamp', async () => {
  let now = Date.UTC(2026, 10, 28, 13, 10);
  const station = { name: 'Test road', lat: 13.75, lng: 100.55, measured_at: '2026-11-28 20:05:00' };
  const read = roadWaterFeed({ now: () => now, get: async () => new Response(JSON.stringify({ roads: [
    { ...station, code: 'obs', depth: 0 }, { ...station, code: 'off', depth: null },
    { ...station, code: 'cap', depth: 20, grp: 2 },
  ] })) });
  const first = await read();
  assert.equal(first.status, 'observed');
  assert.equal(first.gauges[0].depth, 0);
  assert.equal(first.gauges[0].measuredAt, Date.UTC(2026, 10, 28, 13, 5));
  assert.equal(first.gauges[1].status, 'unavailable');
  assert.equal(first.gauges[2].atLeast, true);
  now += 31 * 60_000;
  assert.equal((await read()).status, 'stale');
});

test('traffic provider handles missing authorization, validates coordinates and parses the upstream response', async () => {
  assert.deepEqual(await trafficFeed()(), { status: 'disabled' });
  const read = trafficFeed({ key: 'fixture', get: async url => {
    assert.match(url, /api\.tomtom\.com\/traffic\/services\/4\/flowSegmentData/);
    return { ok: true, json: async () => ({ flowSegmentData: { currentSpeed: 24, roadClosure: false } }) };
  } });
  assert.equal((await read(50, 100)).status, 'invalid');
  assert.equal((await read(13.74, 100.55)).speed, 24);
});

test('ICT commute demand differs from nights and weekends', () => {
  const rush = Date.UTC(2026, 10, 25, 1);
  assert.ok(demandProfile(rush) > demandProfile(Date.UTC(2026, 10, 25, 20)) * 2);
  assert.ok(demandProfile(rush) > demandProfile(Date.UTC(2026, 10, 28, 1)));
});

test('drawn floods alter road access and clearing them restores it', () => {
  const sim = new Simulation(network, { populate: false });
  const before = sim.metrics().open;
  sim.setFloodArea([100.55, 13.734, 100.565, 13.746]);
  assert.ok(sim.floodRoadIDs.size > 10);
  assert.ok(sim.metrics().open < before);
  assert.equal(sim.roadState([...sim.floodRoadIDs][0]).drawnFlood, true);
  sim.setFloodArea(null);
  assert.equal(sim.metrics().open, before);
});

test('hospital analysis forks closures without altering the active simulation', () => {
  const sim = new Simulation(network, { populate: false });
  const road = network.outgoing[14][0];
  const output = inspectAccessibility(sim, { origin: 14, closedRoad: road });
  assert.ok(output.hospitals.length);
  assert.ok(output.hospitals.every(hospital => !hospital.path.includes(road)));
  assert.equal(sim.closed[road], 0);
  assert.match(output.trace[1], /Forked/);
});

test('monitor deduplicates active events and tracks resolution', () => {
  const detect = createMonitor();
  const report = { id: 0, name: 'Asok', road: { queue: 6, id: 7, name: 'Example road' }, closed: 0, peakRisk: 0 };
  const sample = time => ({ metrics: { time }, reports: [report] });
  assert.equal(detect(sample(12))[0].firstSeen, 12);
  assert.equal(detect(sample(24)).length, 1);
  report.road.queue = 0;
  assert.equal(detect(sample(36))[0].resolvedAt, 36);
  assert.equal(detect(sample(700)).length, 0);
});

test('vehicle interpolation follows bends and avoids crossing disconnected links', () => {
  const roads = [{ shape: [[0, 0], [0, 0.001], [0.001, 0.001]] }];
  const old = { edge: 0, progress: 0 };
  const current = { edge: 0, progress: 219, length: 219, point: [0.001, 0.001] };
  const [lon, lat] = interpolateRoad(roads, old, current, 0.65);
  assert.equal(lon, 0.001);
  assert.ok(lat > 0 && lat < 0.001);
  assert.deepEqual(interpolateRoad(roads, { ...old, edge: 1 }, current, 0.5), current.point);
});

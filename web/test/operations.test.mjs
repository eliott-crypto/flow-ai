import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canalFeed, maximumRain, parseAirportWeather, rainFeed, reportsFeed, riverFeed, roadWaterFeed, weatherFeed, trafficFeed } from '../src/live-data.mjs';
import { createNetwork, demandProfile, Simulation } from '../src/simulation.mjs';
import { createMonitor } from '../src/monitor.mjs';
import { inspectAccessibility } from '../src/analyst-tools.mjs';
import { interpolateRoad } from '../src/map.mjs';

const extract = JSON.parse(await readFile(new URL('../data/bangkok-arterials.json', import.meta.url), 'utf8'));
const network = createNetwork(extract);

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

test('POPNIX canal levels validate timestamps, nulls, freshness and independent API failures', async () => {
  let now = Date.UTC(2026, 10, 28, 13, 10);
  const good = { id: 1, name: 'Canal', river: 'Khlong', lat: 13.75, lng: 100.55, wl: 1.25,
    measured_at: '2026-11-28 20:05:00', trend: 'up', level: 'warn' };
  const read = canalFeed({ now: () => now, get: async url => {
    assert.match(url, /api_overview\.php/);
    return new Response(JSON.stringify({ stations: [good, { ...good, id: 2, wl: null }, { ...good, id: 3, measured_at: 'bad' },
      { ...good, id: 4, measured_at: '2026-02-31 20:05:00' }] }),
      { headers: { 'Cache-Control': 'public, max-age=60' } });
  } });
  const first = await read();
  assert.equal(first.readings.length, 1);
  assert.equal(first.readings[0].measuredAt, Date.UTC(2026, 10, 28, 13, 5));
  assert.equal(first.readings[0].level, 1.25);
  assert.equal(first.readings[0].unit, 'm MSL');
  now += 46 * 60_000;
  assert.equal((await read()).readings[0].status, 'stale');
  const unavailable = await canalFeed({ get: async () => new Response('{}') })();
  assert.equal(unavailable.status, 'unavailable');
});

test('POPNIX river and rainfall retain units, trends, null-safe accumulation windows and stale status', async () => {
  const now = Date.UTC(2026, 10, 28, 13, 10);
  const river = riverFeed({ now: () => now, get: async () => new Response(JSON.stringify({ stations: [
    { code: 'R1', name: 'River', name_en: 'River', lat: 13.7, lng: 100.5, wl: 2.1, diff: -0.2, trend: 'down', measured_at: '2026-11-28 19:00:00' },
  ] })) });
  const riverData = await river();
  assert.equal(riverData.readings[0].status, 'stale');
  assert.equal(riverData.readings[0].trend, 'down');
  const rain = rainFeed({ now: () => now, get: async () => new Response(JSON.stringify({ stations: [
    { code: 'P1', name: 'Rain', lat: 13.7, lng: 100.5, measured_at: '2026-11-28 20:00:00', r1h: 0, r3h: null, r24h: 9 },
    { code: 'bad', name: 'Bad', lat: 13.7, lng: 100.5, measured_at: '2026-11-28 20:00:00', r1h: null, r3h: null, r24h: null },
  ] })) });
  const rainData = await rain();
  assert.equal(rainData.readings.length, 1);
  assert.equal(rainData.readings[0].r1h, 0);
  assert.equal(rainData.readings[0].r3h, null);
  assert.equal(rainData.readings[0].unit, 'mm');
  assert.deepEqual(maximumRain(rainData.readings, 'r3h'), { status: 'unavailable', value: null });
  assert.deepEqual(maximumRain([{ status: 'stale', r1h: 12 }], 'r1h'), { status: 'stale', value: null });
});

test('POPNIX public reports remain unverified and malformed or failed responses are isolated', async () => {
  const now = Date.UTC(2026, 10, 28, 13, 10);
  const read = reportsFeed({ now: () => now, get: async url => {
    assert.match(url, /api_reports\.php/);
    return new Response(JSON.stringify({ cells: [
      { cell: 'a', lat: 13.75, lng: 100.55, depth: 3, n: 2, last: '2026-11-28 20:00:00', unconfirmed: false, district: 'Test' },
      { cell: 'bad', lat: 13.75, lng: 100.55, depth: null, n: 1, last: 'invalid' },
    ] }));
  } });
  const report = (await read()).readings[0];
  assert.equal(report.status, 'observed');
  assert.equal(report.evidenceType, 'unverified public report');
  assert.equal(report.verified, false);
  assert.equal(report.measuredAt, Date.UTC(2026, 10, 28, 13));
  const failure = await reportsFeed({ get: async () => { throw Error('offline'); } })();
  assert.equal(failure.status, 'unavailable');
  let calls = 0, clock = now;
  const emptyAfterReport = reportsFeed({ now: () => clock, get: async () => {
    calls++;
    return new Response(JSON.stringify(calls === 1 ? { cells: [{ cell: 'old', lat: 13.75, lng: 100.55, depth: 1, n: 1, last: '2026-11-28 20:00:00' }] } : { cells: [] }),
      { headers: { 'Cache-Control': 'public, max-age=60' } });
  } });
  assert.equal((await emptyAfterReport()).readings.length, 1);
  clock += 60_000;
  const noReports = await emptyAfterReport();
  assert.equal(noReports.status, 'empty');
  assert.equal(noReports.readings.length, 0);
  assert.equal(noReports.refreshDelayed, false);
  assert.equal(noReports.lastSuccessAt, clock);
});

test('every POPNIX endpoint retries independently, respects max-age and rejects malformed payloads', async () => {
  let now = Date.UTC(2026, 10, 28, 13, 10), calls = 0;
  const base = { lat: 13.75, lng: 100.55, name: 'Sample', measured_at: '2026-11-28 20:05:00' };
  const configs = [
    [canalFeed, { stations: [{ ...base, id: 1, wl: 1 }] }],
    [riverFeed, { stations: [{ ...base, code: 'R1', wl: 1 }] }],
    [rainFeed, { stations: [{ ...base, code: 'P1', r1h: 1 }] }],
    [reportsFeed, { cells: [{ ...base, cell: 'A', last: base.measured_at, depth: 1, n: 1 }] }],
  ];
  for (const [make, payload] of configs) {
    calls = 0;
    const read = make({ now: () => now, get: async () => { calls++; return new Response(JSON.stringify(payload), { headers: { 'Cache-Control': 'max-age=300' } }); } });
    assert.equal((await read()).readings.length, 1);
    now += 60_000;
    await read();
    assert.equal(calls, 1, 'provider max-age should prevent another request');
    now += 241_000;
    await read();
    assert.equal(calls, 2);
    const malformed = await make({ get: async () => new Response('{') })();
    assert.equal(malformed.status, 'unavailable');
    const unavailable = await make({ get: async () => new Response('unavailable', { status: 503 }) })();
    assert.equal(unavailable.status, 'unavailable');
  }
});

test('stale POPNIX reports stay explicitly unverified and fresh road counts retain their source refresh time', async () => {
  const now = Date.UTC(2026, 10, 28, 13, 10);
  const stale = reportsFeed({ now: () => now, get: async () => new Response(JSON.stringify({ cells: [
    { cell: 'old', lat: 13.75, lng: 100.55, depth: 2, n: 1, last: '2026-11-28 16:00:00' },
  ] })) });
  const report = (await stale()).readings[0];
  assert.equal(report.status, 'stale');
  assert.equal(report.evidenceType, 'unverified public report');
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

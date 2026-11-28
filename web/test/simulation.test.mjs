import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNetwork, Simulation, compareStrategies } from '../src/simulation.mjs';
import { analyze } from '../src/analysis.mjs';
import { roadsForMap, zones } from '../src/geography.mjs';

const extract = JSON.parse(await readFile(new URL('../../Sources/FlowCore/Resources/bangkok-arterials.json', import.meta.url), 'utf8'));
const network = createNetwork(extract);

test('real road geometry and routing connect west and east Bangkok', () => {
  assert.ok(network.roads.length > 30_000);
  assert.match(network.source.snapshot, /^\d{4}-/);
  const geometry = roadsForMap(extract);
  const target = network.roads.find(road => road.shape.length > 7);
  const feature = geometry.features.find(item => item.properties.id === target.id || item.properties.reverse === target.id);
  assert.ok(feature.geometry.coordinates.length >= 8);
  const sim = new Simulation(network, { populate: false });
  const path = sim.route(25, 34);
  assert.ok(path.length > 25);
  assert.equal(network.roads[path[0]].a, 25);
  assert.equal(network.roads[path.at(-1)].b, 34);
});

test('citywide floods affect actual access in multiple zones and preserve closed-road routing', () => {
  const sim = new Simulation(network, { populate: false });
  const initial = sim.metrics().open;
  sim.parameters.demand = 0;
  sim.setRain(0.94);
  for (let i = 0; i < 28; i++) sim.step();
  const reports = sim.districts();
  assert.ok(reports.filter(report => report.closed > 0).length >= 10);
  assert.ok(sim.metrics().open < initial);
  const path = sim.route(25, 34);
  assert.ok(path?.length > 0);
  assert.ok(path.every(road => !sim.closed[road]));
  sim.setRain(0);
  assert.equal(sim.metrics().open, initial);
});

test('manual closure and amber phase preserve admission constraints', () => {
  const sim = new Simulation(network);
  const selected = sim.districts().find(report => report.id === 12).worst;
  sim.toggleClosure(selected);
  assert.equal(sim.roadState(selected).manual, true);
  const existing = sim.occupancy[selected];
  sim.step();
  assert.ok(sim.occupancy[selected] <= existing);
  assert.equal(sim.districts().find(report => report.id === 12).closed, 1);
  assert.ok(network.signals.every(node => sim.signalPhase[node] >= -1 && sim.signalPhase[node] <= 1));
});

test('same seed reproduces starting fleet; opening a different school changes pickup target', () => {
  const one = new Simulation(network);
  const two = new Simulation(network);
  assert.deepEqual(one.vehicles, two.vehicles);
  assert.ok(one.triggerSchool(65));
  assert.equal(one.snapshot().school.site, 65);
  assert.equal(one.triggerSchool(61), false);
});

test('analyst answers use the selected region and model scores', () => {
  const sim = new Simulation(network);
  const state = sim.snapshot();
  const reply = analyze('Compare Asok and Bang Na', state);
  assert.equal(reply.area, 0);
  assert.match(reply.title, /Bang Na/);
  assert.match(analyze('Nearest CCTV to Asok', state).camera, /asok|nana|phetchaburi/);
  assert.equal(state.reports.length, zones.length);
  assert.ok(sim.districts([100.54, 13.735, 100.58, 13.751]).length < zones.length);
});

test('strategy trials report equivalent cohorts and preserve original state', () => {
  const sim = new Simulation(network, { populate: false });
  sim.parameters.demand = 0.25;
  sim.triggerSchool(10);
  sim.sendAmbulance(14, 17);
  for (let i = 0; i < 22; i++) sim.step();
  const before = sim.metrics();
  const outcome = compareStrategies(sim, 64);
  assert.deepEqual(sim.metrics(), before);
  assert.equal(new Set(outcome.outcomes.map(outcome => outcome.cohort)).size, 1);
  assert.equal(outcome.outcomes.length, 5);
  assert.ok(outcome.best.eligible);
});

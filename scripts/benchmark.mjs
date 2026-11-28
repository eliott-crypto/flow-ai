import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const moduleUrl = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL('../web/src/simulation.mjs', import.meta.url);
const { createNetwork, Simulation, compareStrategies } = await import(moduleUrl);
const start = performance.now();
const data = JSON.parse(await readFile(new URL('../web/data/bangkok-arterials.json', import.meta.url), 'utf8'));
const parsed = performance.now();
const graph = createNetwork(data);
const sim = new Simulation(graph);
const initialized = performance.now();
const records = [];
const routeStart = performance.now();
sim.route(25, 34, 'emergency');
const routeMs = performance.now() - routeStart;
for (let time = 0; time < 160; time++) {
  if (time === 30) sim.setRain(0.92);
  if (time === 120) sim.sendAmbulance(14, 17);
  const before = performance.now();
  sim.step();
  records.push(performance.now() - before);
}
const snapshotStart = performance.now();
const snapshot = sim.snapshot({ details: true, viewport: [100.535, 13.726, 100.58, 13.765] });
const snapshotMs = performance.now() - snapshotStart;
const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot));
const trialStart = performance.now();
const results = compareStrategies(sim);
const trialMs = performance.now() - trialStart;
const round = n => Math.round(n * 10) / 10;
records.sort((a, b) => a - b);
console.log(JSON.stringify({ roads: graph.roads.length, parseMs: round(parsed - start),
  initMs: round(initialized - parsed), routeMs: round(routeMs), tickMedianMs: round(records[80]),
  tickP95Ms: round(records[151]), snapshotMs: round(snapshotMs), snapshotBytes,
  detailedVehicles: snapshot.positions.length, trialMs: round(trialMs), winner: results.best.name,
  heapMiB: round(process.memoryUsage().heapUsed / 1048576) }));

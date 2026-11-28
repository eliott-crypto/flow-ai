import { sites } from './geography.mjs';

export const toolSchemas = Object.freeze({
  inspect_accessibility: {
    input: { origin: 'integer junction ID', closedRoad: 'optional integer road ID' },
    output: { hospitals: 'ordered array of reachable hospitals by route ETA', trace: 'string array' },
  },
});

export function inspectAccessibility(simulation, { origin, closedRoad = null }) {
  const network = simulation.network;
  if (!Number.isInteger(origin) || !network.nodes[origin] || (closedRoad !== null &&
    (!Number.isInteger(closedRoad) || !network.roads[closedRoad]))) throw new Error('Select a valid modelled road or junction.');
  const sim = closedRoad !== null ? simulation.fork() : simulation;
  if (closedRoad !== null && !sim.manualClosures.has(closedRoad)) sim.toggleClosure(closedRoad);
  const hospitals = sites.hospitals.flatMap(id => {
    if (id === origin) return [];
    const path = sim.route(origin, id, 'emergency', true);
    return path ? [{ id, name: network.nodes[id].name, path, seconds: sim.estimateRoute(path, 'emergency', true) }] : [];
  }).sort((a, b) => a.seconds - b.seconds || a.id - b.id);
  return { hospitals, trace: [
    'inspect_accessibility · OpenStreetMap graph and current simulated road state',
    closedRoad === null ? 'Read-only route comparison' : 'Forked model with one hypothetical closure',
    hospitals.length + ' reachable modelled destinations · hospital capacity unavailable',
  ] };
}

export function interpretToolQuestion(text, road, report, origin) {
  if (!/hospital|ambulance|emergency/i.test(text) || !/reach|nearest|access|route|hospital|close/i.test(text)) return null;
  const closure = /clos(e|ed|ing|ure)/i.test(text);
  if (closure && !road) return { needsRoad: true };
  return { name: 'inspect_accessibility', input: {
    origin: road?.from ?? report?.anchor ?? origin, closedRoad: closure ? road.id : null,
  } };
}

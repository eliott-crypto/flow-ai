export function createMonitor() {
  const history = new Map();
  return function detect(state) {
    const at = state.metrics.time;
    const seen = new Set();
    const record = (key, details) => {
      const previous = history.get(key);
      seen.add(key);
      history.set(key, { ...details, key, firstSeen: previous?.resolvedAt == null ? (previous?.firstSeen ?? at) : at, resolvedAt: null });
    };
    for (const area of state.reports) {
      const link = area.road;
      if (link?.queue >= 5) record('queue-' + area.id, { area: area.id, road: link.id,
        title: 'Queue building in ' + area.name, evidence: link.queue + ' queued on ' + link.name,
        severity: link.queue >= 10 ? 'high' : 'medium', action: 'Inspect road' });
      if (area.closed > 0) record('flood-' + area.id, { area: area.id,
        title: area.name + ' · access reduced', evidence: area.closed + ' closed model links',
        severity: 'high', action: 'Inspect area' });
      if (area.peakRisk >= 55) record('risk-' + area.id, { area: area.id,
        title: 'Motorcycle exposure in ' + area.name, evidence: 'Peak road indicator ' + area.peakRisk + '/100',
        severity: 'medium', action: 'Inspect area' });
    }
    if (state.emergency?.arrived === null) record('response', {
      title: 'Ambulance dispatch active', evidence: state.emergency.reroutes + ' model reroutes',
      severity: 'medium', action: 'Open emergency' });
    for (const [key, item] of history) {
      if (!seen.has(key) && item.resolvedAt === null) item.resolvedAt = at;
      if (item.resolvedAt !== null && at - item.resolvedAt > 600) history.delete(key);
    }
    return [...history.values()].sort((a, b) =>
      Number(a.resolvedAt !== null) - Number(b.resolvedAt !== null) ||
      Number(b.severity === 'high') - Number(a.severity === 'high') || b.firstSeen - a.firstSeen
    ).slice(0, 24);
  };
}

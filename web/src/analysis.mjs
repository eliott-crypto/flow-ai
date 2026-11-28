import { findCamera } from './geography.mjs';

const n = new Intl.NumberFormat('en');
export function analyze(question, state, focus = null) {
  const text = question.toLowerCase().trim();
  const reports = state?.reports ?? [];
  const matches = reports.filter(report => text.includes(report.name.toLowerCase()))
    .sort((a, b) => text.indexOf(a.name.toLowerCase()) - text.indexOf(b.name.toLowerCase()));
  const coordinate = text.match(/(?:^|\s)(13\.\d+)\s*,?\s+(100\.\d+)(?:\s|$)/);
  if (coordinate) return { title: 'Coordinate lookup', text: 'Map centred on the requested Bangkok coordinates.',
    point: { lat: Number(coordinate[1]), lon: Number(coordinate[2]) } };
  if (!reports.length) return { title: 'No links in view', text: 'Select a larger area or clear the analysis boundary.' };

  const chosen = matches[0] ?? reports.find(report => report.id === focus) ?? reports[0];
  if (/\bcamera|cctv|webcam/.test(text)) {
    const nearby = findCamera(chosen);
    return { title: 'Nearest listed public camera', text: nearby
      ? nearby.camera.name + ' · ' + (nearby.meters / 1000).toFixed(1) + ' km from ' + chosen.name + '. The player is operated by its publisher.'
      : 'The camera directory has no point feed in this area.',
    camera: nearby?.camera.id };
  }
  if (matches.length > 1 && /\bcompare|versus|\bvs\b/.test(text)) {
    const [first, second] = matches;
    return { title: first.name + ' and ' + second.name, text:
      first.score + ' vs ' + second.score + '/100 pressure · ' + n.format(first.queued) + ' vs ' + n.format(second.queued) +
      ' queued vehicles · ' + n.format(first.closed) + ' vs ' + n.format(second.closed) + ' closed links.',
    area: first.id };
  }
  if (/\brank|top|worst|highest/.test(text) && matches.length === 0) {
    const metric = /\bflood|closed/.test(text) ? 'closed' : /\bsafety|risk|motorcycle/.test(text) ? 'peakRisk' : 'score';
    const label = { closed: 'Closed links', peakRisk: 'Modelled safety risk', score: 'Network pressure' }[metric];
    const ranked = [...reports].sort((a, b) => b[metric] - a[metric] || a.id - b.id).slice(0, 3);
    return { title: label + ' ranking', text: ranked.map(report => report.name + ' ' + report[metric]).join(' · '), area: ranked[0].id };
  }
  const top = Object.entries(chosen.components).sort((a, b) => b[1] - a[1])[0];
  const driver = { queue: 'queueing', congestion: 'busy approaches', access: 'access loss', safety: 'modelled motorcycle risk' }[top[0]];
  return { title: chosen.name + ' · ' + chosen.score + '/100', text: 'Largest model contribution is ' + driver +
    ' (' + top[1] + ' points). ' + n.format(chosen.queued) + ' queued vehicles, ' + n.format(chosen.closed) +
    ' closed links and ' + chosen.peakRisk + '/100 peak road risk.' + (chosen.road ? ' Inspect ' + chosen.road.name + '.' : ''),
  area: chosen.id, road: chosen.road?.id };
}

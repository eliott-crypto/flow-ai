// Shared labels, freshness windows, and map colors for the observation layers.
const waterUrl = 'https://flood.pop.in.th/';
const drainage = 'BMA Drainage and Sewerage Department via POPNIX Flood';
const hydro = 'BMA Drainage and Sewerage Department and Hydro-Informatics Institute via POPNIX Flood';

export const observations = {
  air: { name: 'Air quality', unit: 'µg/m³ PM₂.₅', source: 'Air4Thai · Pollution Control Department',
    url: 'https://air4thai.pcd.go.th/', color: '#b16b18', staleAfter: 120 },
  rain: { name: 'Rain gauges', unit: 'mm / 1 hr', source: hydro, url: waterUrl, color: '#248ccb', staleAfter: 90 },
  canals: { name: 'Canal gauges', unit: 'm above mean sea level', source: drainage,
    url: waterUrl, color: '#096b91', staleAfter: 45 },
  river: { name: 'River gauges', unit: 'm above mean sea level', source: hydro, url: waterUrl, color: '#284fba', staleAfter: 90 },
  reports: { name: 'Public flood reports (unverified)', unit: 'reported depth',
    source: 'User-submitted reports via POPNIX Flood · unverified', url: waterUrl, color: '#d1842f', staleAfter: 180 },
  aircraft: { name: 'Aircraft positions', unit: 'ft barometric', source: 'adsb.lol contributors · ODbL',
    url: 'https://www.adsb.lol/docs/open-data/api', color: '#174c9d', staleAfter: 5 },
};

export function observationStatus(key, record, now = Date.now()) {
  if (record.offline || !Number.isFinite(record.measuredAt) ||
      record.measuredAt > now + 5 * 60_000 || (record.value == null && record.aqi == null)) return 'Unavailable';
  return record.stale || now - record.measuredAt > observations[key].staleAfter * 60_000 ? 'Stale' : 'Current';
}

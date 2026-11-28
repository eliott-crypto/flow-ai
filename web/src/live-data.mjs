const WEATHER_URL = 'https://aviationweather.gov/api/data/metar?ids=VTBS,VTBD&format=json&hours=2';
const STATIONS = { VTBS: 'Suvarnabhumi', VTBD: 'Don Mueang' };
const WATER_URL = 'https://flood.pop.in.th/api_roads.php';

export function parseAirportWeather(payload) {
  if (!Array.isArray(payload)) throw new Error('Weather payload is not a list');
  const records = new Map();
  for (const row of payload) {
    if (!row || !Object.hasOwn(STATIONS, row.icaoId) || !Number.isFinite(row.temp)) continue;
    const time = typeof row.obsTime === 'number' ? row.obsTime * 1000 : Date.parse(row.reportTime);
    if (!Number.isFinite(time) || time <= 0 || (records.get(row.icaoId)?.time ?? 0) >= time) continue;
    records.set(row.icaoId, {
      station: row.icaoId, name: STATIONS[row.icaoId], time, celsius: row.temp,
      lat: Number.isFinite(row.lat) ? row.lat : null,
      lon: Number.isFinite(row.lon) ? row.lon : null,
      windKt: Number.isFinite(row.wspd) ? row.wspd : null,
      condition: typeof row.wxString === 'string' ? row.wxString.slice(0, 35) : null,
      raw: typeof row.rawOb === 'string' ? row.rawOb.slice(0, 250) : null,
    });
  }
  return [...records.values()].sort((a, b) => b.time - a.time || a.station.localeCompare(b.station));
}

export function weatherFeed({ get = fetch, now = Date.now } = {}) {
  let records = [];
  let checkedAt = null;
  let retryAt = 0;
  let request;
  let failed = false;

  const current = () => {
    const time = now();
    const readings = records.map(row => ({ ...row, ageMinutes: Math.max(0, Math.floor((time - row.time) / 60000)),
      status: time - row.time > 90 * 60_000 ? 'stale' : 'observed' }));
    return {
      provider: 'NOAA Aviation Weather Center · METAR', coverage: 'Bangkok airports',
      status: readings.some(row => row.status === 'observed') ? 'observed' : readings.length ? 'stale' : 'unavailable',
      readings, checkedAt, refreshDelayed: failed,
    };
  };

  return async function read() {
    if (now() < retryAt && !request) return current();
    if (!request) {
      request = (async () => {
        try {
          const response = await get(WEATHER_URL, {
            signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json', 'User-Agent': 'FLOW-Bangkok/2.0' },
          });
          if (!response.ok) throw new Error('Weather provider unavailable');
          const newRecords = parseAirportWeather(await response.json()).filter(row => row.time <= now() + 5 * 60_000);
          if (!newRecords.length) throw new Error('No Bangkok observations returned');
          const mostRecent = new Map(records.map(row => [row.station, row]));
          for (const row of newRecords) {
            if ((mostRecent.get(row.station)?.time ?? 0) <= row.time) mostRecent.set(row.station, row);
          }
          records = [...mostRecent.values()].sort((a, b) => b.time - a.time || a.station.localeCompare(b.station));
          failed = false;
        } catch {
          failed = true;
        } finally {
          checkedAt = now();
          retryAt = checkedAt + (failed ? 60_000 : 5 * 60_000);
        }
      })().finally(() => { request = undefined; });
    }
    await request;
    return current();
  };
}

export function roadWaterFeed({ get = fetch, now = Date.now } = {}) {
  let readings = [];
  let pending;
  let nextCheck = 0;
  let refreshDelayed = false;
  let upstreamStale = false;
  let lastSuccessAt = null;

  async function refresh() {
    try {
      const result = await get(WATER_URL, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
      if (!result.ok) throw new Error('Road gauge feed unavailable');
      const body = await result.json();
      const time = now();
      const next = body.roads.flatMap(row => {
        if (!row || typeof row.code !== 'string' || typeof row.name !== 'string' ||
            !Number.isFinite(row.lat) || !Number.isFinite(row.lng) ||
            !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.measured_at ?? '')) return [];
        const measuredAt = Date.parse(row.measured_at.replace(' ', 'T') + '+07:00');
        if (!Number.isFinite(measuredAt) || measuredAt > time + 5 * 60_000) return [];
        return [{ id: row.code, name: row.name, district: typeof row.district === 'string' ? row.district : '',
          lat: row.lat, lon: row.lng, measuredAt, offline: row.level === 'off',
          depth: Number.isFinite(row.depth) && row.depth >= 0 ? row.depth : null,
          atLeast: row.grp === 2 && row.depth === 20 }];
      });
      if (!next.length) throw new Error('Road gauge feed returned no valid stations');
      readings = next;
      lastSuccessAt = now();
      upstreamStale = body.summary?.stale === true;
      refreshDelayed = body.summary?.scrape_failing === true || result.headers.get('X-Cache') === 'STALE';
    } catch {
      refreshDelayed = true;
    } finally {
      nextCheck = now() + (refreshDelayed ? 60_000 : 120_000);
    }
  }

  return async function read() {
    if (!pending && now() >= nextCheck) pending = refresh().finally(() => { pending = undefined; });
    await pending;
    const time = now();
    const gauges = readings.map(row => ({
      ...row, status: row.offline || row.depth === null ? 'unavailable'
        : upstreamStale || time - row.measuredAt > 30 * 60_000 ? 'stale' : 'observed',
    }));
    return { gauges, lastSuccessAt, refreshDelayed, status: gauges.some(gauge => gauge.status === 'observed') ? 'observed'
      : gauges.some(gauge => gauge.status === 'stale') ? 'stale' : 'unavailable' };
  };
}

export function trafficFeed({ key, get = fetch, now = Date.now } = {}) {
  let nextAllowed = 0;
  return async function read(lat, lon) {
    if (!key) return { status: 'disabled' };
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 13.48 || lat > 13.98 || lon < 100.31 || lon > 100.97) {
      return { status: 'invalid' };
    }
    if (now() < nextAllowed) return { status: 'busy' };
    nextAllowed = now() + 2000;
    const params = new URLSearchParams({ key, point: lat.toFixed(5) + ',' + lon.toFixed(5), unit: 'kmph' });
    try {
      const res = await get('https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/17/json?' + params,
        { signal: AbortSignal.timeout(6000) });
      if (!res.ok) throw new Error('Traffic provider unavailable');
      const { flowSegmentData: flow } = await res.json();
      if (!Number.isFinite(flow?.currentSpeed) || flow.currentSpeed < 0) throw new Error('Traffic speed missing');
      return { status: 'provider', provider: 'TomTom Traffic Flow', speed: flow.currentSpeed,
        confidence: Number.isFinite(flow.confidence) ? flow.confidence : null, closed: flow.roadClosure === true, retrievedAt: now() };
    } catch {
      return { status: 'unavailable' };
    }
  };
}

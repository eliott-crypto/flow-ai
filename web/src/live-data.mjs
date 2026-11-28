const WEATHER_URL = 'https://aviationweather.gov/api/data/metar?ids=VTBS,VTBD&format=json&hours=2';
const STATIONS = { VTBS: 'Suvarnabhumi', VTBD: 'Don Mueang' };
const WATER_URL = 'https://flood.pop.in.th/api_roads.php';
const POPNIX = 'https://flood.pop.in.th/';

function bangkokTime(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match.map(Number);
  const ms = Date.parse(value.replace(' ', 'T') + '+07:00');
  if (!Number.isFinite(ms)) return null;
  const local = new Date(ms + 7 * 60 * 60_000);
  return local.getUTCFullYear() === year && local.getUTCMonth() + 1 === month && local.getUTCDate() === day &&
    local.getUTCHours() === hour && local.getUTCMinutes() === minute && local.getUTCSeconds() === second ? ms : null;
}

function popnixFeed(endpoint, collection, normalize, { get = fetch, now = Date.now, fallbackMs = 120_000, allowEmpty = false } = {}) {
  let rows = [], pending, nextCheck = 0, checkedAt = null, lastSuccessAt = null, refreshDelayed = false;
  const read = async () => {
    if (!pending && now() >= nextCheck) pending = (async () => {
      try {
        const response = await get(POPNIX + endpoint, { signal: AbortSignal.timeout(7000), headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error('POPNIX unavailable');
        const body = await response.json();
        const input = body?.[collection];
        if (!Array.isArray(input)) throw new Error('Malformed POPNIX response');
        const parsed = input.map(row => normalize(row, now())).filter(Boolean);
        if (!parsed.length && !allowEmpty) throw new Error('No valid POPNIX observations');
        rows = parsed;
        lastSuccessAt = now();
        refreshDelayed = body.summary?.stale === true || body.summary?.scrape_failing === true || response.headers.get('X-Cache') === 'STALE';
        const maxAge = Number(response.headers.get('Cache-Control')?.match(/max-age=(\d+)/i)?.[1]);
        nextCheck = now() + Math.max(60_000, Number.isFinite(maxAge) ? maxAge * 1000 : fallbackMs);
      } catch {
        refreshDelayed = true;
        nextCheck = now() + 60_000;
      } finally { checkedAt = now(); }
    })().finally(() => { pending = undefined; });
    await pending;
    const time = now();
    const readings = rows.map(row => ({ ...row, ageMinutes: Math.max(0, Math.floor((time - row.measuredAt) / 60_000)),
      status: row.measuredAt > time + 5 * 60_000 ? 'unavailable' : row.measuredAt === null ? 'unavailable'
        : refreshDelayed || time - row.measuredAt > row.staleAfter ? 'stale' : 'observed' }));
    return { readings, checkedAt, lastSuccessAt, refreshDelayed, status: readings.some(x => x.status === 'observed') ? 'observed'
      : !readings.length && lastSuccessAt !== null && !refreshDelayed ? 'empty'
      : readings.some(x => x.status === 'stale') ? 'stale' : 'unavailable' };
  };
  return read;
}

const point = row => row && Number.isFinite(row.lat) && Number.isFinite(row.lng) && typeof row.name === 'string';
export const canalFeed = options => popnixFeed('api_overview.php', 'stations', (row, now) => {
  const measuredAt = bangkokTime(row?.measured_at);
  if (!point(row) || row.id == null || !Number.isFinite(row.wl) || measuredAt === null || measuredAt > now + 300_000) return null;
  return { id: String(row.id), name: row.name, river: row.river ?? '', lat: row.lat, lon: row.lng, measuredAt,
    level: row.wl, unit: 'm MSL', trend: ['up', 'down', 'flat'].includes(row.trend) ? row.trend : null,
    threshold: row.level ?? 'unk', staleAfter: 45 * 60_000 };
}, { fallbackMs: 60_000, ...options });

export function maximumRain(readings, key) {
  const fresh = readings.filter(row => row.status === 'observed' && Number.isFinite(row[key]) && row[key] >= 0);
  if (fresh.length) return { status: 'observed', value: Math.max(...fresh.map(row => row[key])) };
  const stale = readings.some(row => row.status === 'stale' && Number.isFinite(row[key]) && row[key] >= 0);
  return { status: stale ? 'stale' : 'unavailable', value: null };
}
export const riverFeed = options => popnixFeed('api_river.php', 'stations', (row, now) => {
  const measuredAt = bangkokTime(row?.measured_at);
  if (!point(row) || typeof row.code !== 'string' || !Number.isFinite(row.wl) || measuredAt === null || measuredAt > now + 300_000) return null;
  return { id: String(row.code), name: row.name_en || row.name, lat: row.lat, lon: row.lng, measuredAt,
    level: row.wl, unit: 'm MSL', diff: Number.isFinite(row.diff) ? row.diff : null,
    trend: ['up', 'down', 'flat'].includes(row.trend) ? row.trend : null, staleAfter: 60 * 60_000 };
}, { fallbackMs: 120_000, ...options });
export const rainFeed = options => popnixFeed('api_rain.php', 'stations', (row, now) => {
  const measuredAt = bangkokTime(row?.measured_at);
  if (!point(row) || typeof row.code !== 'string' || measuredAt === null || measuredAt > now + 300_000) return null;
  const rain = key => Number.isFinite(row[key]) && row[key] >= 0 ? row[key] : null;
  if (rain('r1h') === null && rain('r3h') === null && rain('r24h') === null) return null;
  return { id: String(row.code), name: row.name, district: row.district ?? '', lat: row.lat, lon: row.lng, measuredAt,
    r1h: rain('r1h'), r3h: rain('r3h'), r24h: rain('r24h'), unit: 'mm', staleAfter: 60 * 60_000 };
}, { fallbackMs: 120_000, ...options });
export const reportsFeed = options => popnixFeed('api_reports.php', 'cells', (row, now) => {
  const measuredAt = bangkokTime(row?.last);
  if (typeof row?.cell !== 'string' || !point({ ...row, name: typeof row?.district === 'string' ? row.district : row.cell }) ||
      !Number.isInteger(row.depth) || row.depth < 0 || row.depth > 4 || !Number.isInteger(row.n) || row.n < 1 ||
      measuredAt === null || measuredAt > now + 300_000) return null;
  return { id: String(row.cell), name: row.district || 'Public report area', lat: row.lat, lon: row.lng, measuredAt,
    depth: row.depth, count: row.n, verified: false, evidenceType: 'unverified public report', staleAfter: 180 * 60_000 };
}, { fallbackMs: 60_000, allowEmpty: true, ...options });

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

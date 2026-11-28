import { METRO_BOUNDS } from './geography.mjs';

const CAMERA_FEED = 'https://camera.longdo.com/feed/?command=json';
const EVENT_FEED = 'https://event.longdo.com/feed/json';
const INDEX_FEED = 'https://traffic.longdo.com/api/json/traffic/index';
const BMA_FEED = 'https://new-migrate.data.go.th/api/3/action/datastore_search?resource_id=0d5af6a8-5747-4b16-913a-8e0455e37280&limit=1000';
const CAMERA_DIRECTORY = 'https://traffic.longdo.com/en/cameralist';
const CAMERA_BOUNDS = [[100.2, 13.4], [101.1, 14.1]];

function location(row, bounds = METRO_BOUNDS) {
  const lat = Number(row.latitude);
  const lon = Number(row.longitude);
  const [[west, south], [east, north]] = bounds;
  return lat >= south && lat <= north && lon >= west && lon <= east ? { lat, lon } : null;
}

function snapshotUrl(value) {
  try {
    const url = new URL(value);
    const id = url.searchParams.get('camid');
    if (url.origin !== 'https://camera1.iticfoundation.org' ||
        !['/jpeg.cgi', '/jpeg2.php'].includes(url.pathname) || !/^[\w.:-]+$/.test(id ?? '') ||
        !id || id.includes('X.X.X.X')) return null;
    const query = new URLSearchParams({ camid: id });
    return url.origin + url.pathname + '?' + query;
  } catch {
    return null;
  }
}

export function parseStreetCameras(rows) {
  const cameras = new Map();
  for (const row of rows) {
    const at = row && location(row, CAMERA_BOUNDS);
    if (!at || !row.camid || typeof row.title !== 'string') continue;
    const id = 'itic-' + String(row.camid);
    const snapshot = snapshotUrl(row.imgurl);
    if (cameras.has(id) && !snapshot) continue;
    cameras.set(id, { id, name: row.title.replace(/^\(กรุงเทพมหานคร\)\s*/, '').trim(), ...at,
      provider: row.organization || 'iTIC / Longdo', area: 'Greater Bangkok',
      kind: snapshot ? 'Street camera snapshot' : 'Camera listing', page: CAMERA_DIRECTORY, snapshot });
  }
  return [...cameras.values()].sort((a, b) => Number(Boolean(b.snapshot)) - Number(Boolean(a.snapshot)) ||
    a.name.localeCompare(b.name, 'th'));
}

function bangkokTime(text) {
  return typeof text === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
    ? Date.parse(text.replace(' ', 'T') + '+07:00') : NaN;
}

export function parseStreetEvents(rows, now) {
  const events = new Map();
  for (const row of rows) {
    const at = row && location(row);
    if (!at || !row.eid || typeof row.title !== 'string') continue;
    const start = bangkokTime(row.start);
    const end = bangkokTime(row.stop);
    const recentCrash = row.icon === 'accident' && start >= now - 86_400_000;
    if (!(start <= now && (now < end || recentCrash))) continue;
    const id = String(row.eid);
    events.set(id, { id, ...at, title: row.title_en || row.title, description: row.description_en || row.description,
      category: row.icon, start, end });
  }
  return [...events.values()].sort((a, b) => b.start - a.start);
}

export function streetFeed(url, parse, { get = fetch, now = Date.now, interval = 120_000, retry = 60_000 } = {}) {
  let items = [];
  let asOf = null;
  let nextCheck = 0;
  let pending;
  let failed = false;
  return async () => {
    if (!pending && now() >= nextCheck) {
      pending = (async () => {
        try {
          const result = await get(url, { signal: AbortSignal.timeout(6500), headers: { Accept: 'application/json' } });
          if (!result.ok) throw new Error('Street feed unavailable');
          items = parse(await result.json(), now(), result);
          asOf = now();
          failed = false;
        } catch {
          failed = true;
        }
        nextCheck = now() + (failed ? retry : interval);
      })().finally(() => { pending = null; });
    }
    await pending;
    return { items, asOf, status: failed ? asOf === null ? 'unavailable' : 'stale' : 'observed' };
  };
}

export function bangkokStreetFeeds() {
  return {
    cameras: streetFeed(CAMERA_FEED, parseStreetCameras, { interval: 5 * 60_000 }),
    incidents: streetFeed(EVENT_FEED, parseStreetEvents),
    congestion: streetFeed(INDEX_FEED, parseCongestion),
    inventory: streetFeed(BMA_FEED, parseCameraInventory, { interval: 6 * 3600_000 }),
  };
}

export function parseCongestion(row, now) {
  const measuredAt = row?.time * 1000;
  if (!Number.isFinite(row?.index) || row.index < 0 || row.index > 10 ||
      !Number.isFinite(measuredAt) || measuredAt <= 0 || measuredAt > now + 300_000) {
    throw new Error('Invalid Longdo index');
  }
  return [{ index: row.index, measuredAt }];
}

export function parseCameraInventory(payload) {
  return payload.result.records.flatMap(row => {
    const at = location({ latitude: row.lat, longitude: row.long }, CAMERA_BOUNDS);
    if (!at || typeof row.location !== 'string' || !row._id) return [];
    return [{ id: 'bma-' + row._id, ...at, name: row.location, area: row.District, provider: 'Bangkok Metropolitan Administration',
      kind: 'Installed camera · inventory', page: 'https://cctv.bangkok.go.th/' }];
  });
}

export function trafficTileUrl(key, z, x, y) {
  if (!key || !Number.isInteger(z) || z < 9 || z > 17 ||
      !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return null;
  return 'https://api.tomtom.com/traffic/map/4/tile/flow/relative0/' + z + '/' + x + '/' + y + '.png?' +
    new URLSearchParams({ key });
}

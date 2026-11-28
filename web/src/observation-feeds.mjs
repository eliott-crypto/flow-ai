import { readFile } from 'node:fs/promises';
import { get as httpsGet } from 'node:https';
import { rootCertificates } from 'node:tls';
import { MAP_BOUNDS } from './geography.mjs';
import { streetFeed } from './street-feeds.mjs';

const flood = 'https://flood.pop.in.th/';
const airUrl = 'https://air4thai.pcd.go.th/services/getNewAQI_JSON.php';
let airCertificateChain;

async function readAirSource(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (!['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.cause?.code)) throw error;
  }
  // Air4Thai currently serves unrelated intermediates. Complete its chain to the bundled ISRG Root X1.
  airCertificateChain ??= await readFile(new URL('../certificates/air4thai-chain.pem', import.meta.url), 'utf8');
  const { signal, headers } = options;
  return new Promise((resolve, reject) => {
    const request = httpsGet(airUrl, { signal, headers, ca: [...rootCertificates, airCertificateChain] }, async response => {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > 2_000_000) throw new Error('Air4Thai response too large');
          chunks.push(chunk);
        }
        resolve(new Response(Buffer.concat(chunks), { status: response.statusCode }));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}

function coordinate(lat, lon) {
  const [[west, south], [east, north]] = MAP_BOUNDS;
  lat = Number(lat);
  lon = Number(lon);
  return lat >= south && lat <= north && lon >= west && lon <= east ? { lat, lon } : null;
}

function bangkokTime(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!match) return null;
  const time = Date.parse(raw.replace(' ', 'T') + '+07:00');
  if (!Number.isFinite(time)) return null;
  const [, year, month, day, hour, minute, second] = match.map(value => value === undefined ? 0 : Number(value));
  const local = new Date(time + 7 * 60 * 60_000);
  return local.getUTCFullYear() === year && local.getUTCMonth() + 1 === month && local.getUTCDate() === day &&
    local.getUTCHours() === hour && local.getUTCMinutes() === minute && local.getUTCSeconds() === second ? time : null;
}

function number(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nonnegative(value) {
  const parsed = number(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

export function parseAir(payload) {
  return payload.stations.flatMap(row => {
    const position = coordinate(row.lat, row.long);
    const value = nonnegative(row.AQILast?.PM25?.value);
    const aqi = nonnegative(row.AQILast?.AQI?.aqi);
    if (!position || !row.stationID || (value === null && aqi === null)) return [];
    return [{ id: String(row.stationID), name: row.nameEN || row.nameTH, ...position, value, aqi,
      measuredAt: bangkokTime(row.AQILast.date + ' ' + row.AQILast.time) }];
  });
}

function parseWater(payload, kind, upstream) {
  return payload.stations.flatMap(row => {
    const position = coordinate(row.lat, row.lng);
    const id = row.id ?? row.code;
    if (!position || id == null) return [];
    const value = kind === 'rain' ? nonnegative(row.r1h) : number(row.wl);
    const stale = payload.summary?.stale === true || upstream?.headers.get('X-Cache') === 'STALE';
    return [{ id: String(id), name: row.name_en || row.name, ...position, value,
      measuredAt: bangkokTime(row.measured_at), offline: row.online === false, stale,
      threeHours: kind === 'rain' ? nonnegative(row.r3h) : undefined,
      day: kind === 'rain' ? nonnegative(row.r24h) : undefined,
      level: kind === 'canals' ? row.level : undefined,
      bank: kind === 'river' ? number(row.bank) : undefined,
      delta: kind !== 'rain' ? number(row.delta) : undefined }];
  });
}

export function parseRain(payload, _time, response) { return parseWater(payload, 'rain', response); }
export function parseCanals(payload, _time, response) { return parseWater(payload, 'canals', response); }
export function parseRiver(payload, _time, response) { return parseWater(payload, 'river', response); }

export function parseReports(payload, now) {
  if (!Array.isArray(payload?.cells)) throw new Error('Malformed POPNIX reports response');
  const ttl = Number.isInteger(payload.ttl_min) && payload.ttl_min > 0 ? payload.ttl_min : 180;
  return payload.cells.flatMap(row => {
    const at = row && coordinate(row.lat, row.lng);
    const measuredAt = bangkokTime(row?.last);
    if (!at || typeof row.cell !== 'string' || !Number.isInteger(row.depth) || row.depth < 0 || row.depth > 4 ||
        !Number.isInteger(row.n) || row.n < 1 || measuredAt === null || measuredAt > now + 5 * 60_000 ||
        measuredAt < now - ttl * 60_000) return [];
    return [{ id: row.cell, name: row.district || 'Public report area', ...at, value: row.depth, count: row.n,
      measuredAt, offline: false, unverified: true }];
  });
}

export function parseAircraft(payload, now) {
  const measuredAt = number(payload.now);
  if (measuredAt === null || measuredAt > now + 30_000 || measuredAt < now - 15 * 60_000) {
    throw new Error('ADS-B timestamp unavailable');
  }
  return payload.ac.flatMap(row => {
    const position = coordinate(row.lat, row.lon);
    const callsign = typeof row.flight === 'string' ? row.flight.trim() : '';
    const age = nonnegative(row.seen_pos);
    const altitude = nonnegative(row.alt_baro);
    if (!position || !/^[A-Z]{3}\d[A-Z0-9]{0,4}$/.test(callsign) || (row.dbFlags & 1) ||
      age === null || age > 60 || altitude === null) return [];
    return [{ id: callsign, name: callsign, ...position, value: altitude, speed: nonnegative(row.gs),
      heading: nonnegative(row.track), type: row.t, measuredAt: Math.round(measuredAt - age * 1000) }];
  });
}

export function createObservationFeeds() {
  const minutes = 60_000;
  const sources = {
    air: streetFeed(airUrl, parseAir, { interval: 5 * minutes, get: readAirSource }),
    rain: streetFeed(flood + 'api_rain.php', parseRain, { interval: 5 * minutes }),
    canals: streetFeed(flood + 'api_overview.php', parseCanals),
    river: streetFeed(flood + 'api_river.php', parseRiver, { interval: 4 * minutes }),
    reports: streetFeed(flood + 'api_reports.php', parseReports, { interval: 2 * minutes }),
    aircraft: streetFeed('https://api.adsb.lol/v2/point/13.7563/100.5018/40', parseAircraft,
      { interval: 4 * minutes, retry: 4 * minutes }),
  };
  return async () => Object.fromEntries(await Promise.all(
    Object.entries(sources).map(async ([key, read]) => [key, await read()]),
  ));
}

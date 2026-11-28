import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createGzip } from 'node:zlib';
import { roadWaterFeed, trafficFeed, weatherFeed } from './src/live-data.mjs';
import { bangkokStreetFeeds, trafficTileUrl } from './src/street-feeds.mjs';
import { createObservationFeeds } from './src/observation-feeds.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixed = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
  ['/vendor/maplibre-gl.js', ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'text/javascript; charset=utf-8']],
  ['/vendor/maplibre-gl.css', ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'text/css; charset=utf-8']],
  ['/data/roads.json', ['web/data/bangkok-arterials.json', 'application/json; charset=utf-8']],
]);

const readWeather = weatherFeed();
const readRoadWater = roadWaterFeed();
const trafficKey = process.env.TOMTOM_API_KEY;
const appleToken = process.env.APPLE_MAPKIT_TOKEN;
const longdoKey = process.env.LONGDO_MAP_KEY;
const longdoOrigins = longdoKey ? " https://*.longdo.com https://*.longdo.org https://*.iticfoundation.org" : "";
const readTraffic = trafficFeed({ key: trafficKey });
const street = bangkokStreetFeeds();
const observed = createObservationFeeds();

const csp = [
  "default-src 'self'", "script-src 'self'" + longdoOrigins + (appleToken ? " https://cdn.apple-mapkit.com 'wasm-unsafe-eval'" : ""), "style-src 'self' 'unsafe-inline'" + longdoOrigins,
  "worker-src 'self' blob:" + (appleToken ? " https://*.apple-mapkit.com" : ""),
  "img-src 'self' blob: data: https://server.arcgisonline.com https://tiles.openfreemap.org https://camera1.iticfoundation.org" + longdoOrigins + (appleToken ? " https://*.apple-mapkit.com" : ""),
  "connect-src 'self' https://server.arcgisonline.com https://tiles.openfreemap.org" + longdoOrigins + (appleToken ? " https://*.apple-mapkit.com blob:" : ""),
  "frame-src https://www.youtube-nocookie.com https://www.highwaytraffic.go.th" + longdoOrigins + (appleToken ? " https://*.apple-mapkit.com" : ""),
  "object-src 'none'", "base-uri 'none'",
].join('; ');

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const { pathname, searchParams } = new URL(request.url, 'http://localhost');
  const tile = /^\/api\/traffic-tiles\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(pathname);
  if (tile) {
    const url = trafficTileUrl(trafficKey, ...tile.slice(1).map(Number));
    if (!url) return response.writeHead(404).end();
    try {
      const upstream = await fetch(url, { signal: AbortSignal.timeout(6500) });
      if (!upstream.ok || !upstream.headers.get('content-type')?.startsWith('image/png')) {
        return response.writeHead(502).end();
      }
      const png = Buffer.from(await upstream.arrayBuffer());
      return response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=45' })
        .end(request.method === 'HEAD' ? undefined : png);
    } catch {
      return response.writeHead(502).end();
    }
  }
  const feeds = {
    '/api/weather': readWeather,
    '/api/road-water': readRoadWater,
    '/api/traffic': () => readTraffic(Number(searchParams.get('lat')), Number(searchParams.get('lon'))),
    '/api/street-cameras': street.cameras,
    '/api/street-inventory': street.inventory,
    '/api/observations': observed,
    '/api/street-congestion': street.congestion,
    '/api/apple-maps': () => ({ token: appleToken || null }),
    '/api/longdo-map': () => ({ key: longdoKey || null }),
    '/api/street-incidents': async () => {
      const incident = await street.incidents();
      const now = Date.now();
      return { ...incident, flowEnabled: Boolean(trafficKey), items: incident.items.filter(item =>
        item.end > now || (item.category === 'accident' && item.start >= now - 86_400_000)) };
    },
  };
  if (Object.hasOwn(feeds, pathname)) {
    const data = await feeds[pathname]();
    const body = JSON.stringify(data);
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }).end(request.method === 'HEAD' ? undefined : body);
    return;
  }
  const file = fixed.get(pathname) ?? (/^\/src\/[a-z-]+\.mjs$/.test(pathname)
    ? ['web' + pathname, 'text/javascript; charset=utf-8'] : null);
  if (!file) {
    response.writeHead(404).end('Not found');
    return;
  }
  const path = join(root, file[0]);
  try {
    const entry = await stat(path);
    if (!entry.isFile()) throw new Error('Not a file');
    const headers = {
      'Content-Type': file[1],
      'Content-Security-Policy': csp,
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': pathname === '/data/roads.json' ? 'public, max-age=3600' : 'no-cache',
    };
    const gzip = pathname === '/data/roads.json' && request.headers['accept-encoding']?.includes('gzip');
    if (gzip) {
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    } else {
      headers['Content-Length'] = entry.size;
    }
    response.writeHead(200, headers);
    if (request.method === 'HEAD') return response.end();
    const source = createReadStream(path);
    source.on('error', () => response.destroy());
    response.on('close', () => source.destroy());
    if (gzip) source.pipe(createGzip()).pipe(response);
    else source.pipe(response);
  } catch {
    response.writeHead(404).end('Not found');
  }
});

const port = Number(process.env.FLOW_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('FLOW_PORT must be a valid port');
server.listen(port, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + port;
  console.log('FLOW Bangkok  ' + url);
  if (process.argv.includes('--open')) {
    const args = process.platform === 'win32' ? ['cmd', ['/d', '/c', 'start', '', url]]
      : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    const browser = spawn(args[0], args[1], { stdio: 'ignore' });
    browser.on('error', () => console.log('Open ' + url + ' in your browser.'));
    browser.unref();
  }
});

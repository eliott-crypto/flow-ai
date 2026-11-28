import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createGzip } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixed = new Map([
  ['/', ['web/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['web/style.css', 'text/css; charset=utf-8']],
  ['/vendor/maplibre-gl.js', ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'text/javascript; charset=utf-8']],
  ['/vendor/maplibre-gl.css', ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'text/css; charset=utf-8']],
  ['/data/roads.json', ['Sources/FlowCore/Resources/bangkok-arterials.json', 'application/json; charset=utf-8']],
]);

const csp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob:", "img-src 'self' blob: data: https://server.arcgisonline.com",
  "connect-src 'self' https://server.arcgisonline.com", "frame-src https://www.youtube-nocookie.com https://www.highwaytraffic.go.th",
  "object-src 'none'", "base-uri 'none'",
].join('; ');

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const pathname = new URL(request.url, 'http://localhost').pathname;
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

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { authorizedFile } from '../replay2d/index.mjs';
import { loadRetailOverview } from './data.mjs';

const replayPath = 'reports/generated/replay2d/p2-05-canonical-sensor0-c';
const replayManifestSha = '0368adeb36230b32b128ff667ca4505e4251aa67d0cb6e36adc170d232a6652d';
const html = 'text/html; charset=utf-8';
const javascript = 'text/javascript; charset=utf-8';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function replayAssets(repoRoot) {
  const manifestBytes = readFileSync(authorizedFile(repoRoot, `${replayPath}/bundle-manifest.json`, 128 * 1024));
  if (sha256(manifestBytes) !== replayManifestSha) throw new Error('RETAIL_REPLAY_MANIFEST_INTEGRITY');
  const { entries } = JSON.parse(manifestBytes);
  const assets = new Map();
  for (const entry of entries) {
    const name = entry.relative_path;
    const contentType = name === 'index.html' ? html :
      ['viewer.js', 'replay-data.js'].includes(name) ? javascript :
        name.endsWith('.jpg') ? 'image/jpeg' : null;
    if (!contentType) continue;
    const bytes = readFileSync(authorizedFile(repoRoot, `${replayPath}/${name}`, entry.size_bytes));
    if (bytes.length !== entry.size_bytes || sha256(bytes) !== entry.sha256) {
      throw new Error('RETAIL_REPLAY_ASSET_INTEGRITY');
    }
    assets.set(name === 'index.html' ? '/replay/' : `/replay/${name}`, [contentType, bytes]);
  }
  return assets;
}

export function createRetailDashboardServer(repoRoot = fileURLToPath(new URL('../../', import.meta.url))) {
  const overview = loadRetailOverview(repoRoot);
  const assets = replayAssets(repoRoot);
  assets.set('/', [html, readFileSync(new URL('./dashboard.html', import.meta.url))]);
  assets.set('/dashboard.js', [javascript, readFileSync(new URL('./dashboard.js', import.meta.url))]);
  assets.set('/overview.json', ['application/json; charset=utf-8', JSON.stringify(overview)]);

  return createServer((request, response) => {
    const hosts = [`127.0.0.1:${request.socket.localPort}`, `localhost:${request.socket.localPort}`];
    const { host, origin, 'sec-fetch-site': site } = request.headers;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (request.socket.remoteAddress !== '127.0.0.1' || !hosts.includes(host) ||
        site === 'cross-site' || (origin !== undefined && origin !== `http://${host}`)) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    const asset = assets.get(request.url);
    if (!asset) {
      response.writeHead(request.url === '/favicon.ico' ? 204 : 404).end();
      return;
    }
    const [contentType, bytes] = asset;
    response.writeHead(200, { 'Content-Type': contentType }).end(bytes);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createRetailDashboardServer().listen(18767, '127.0.0.1', () => {
    console.log('SmartStore Business Dashboard: http://127.0.0.1:18767/');
  });
}

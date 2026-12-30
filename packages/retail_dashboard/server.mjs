import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { authorizedFile } from '../replay2d/index.mjs';
import { loadPhysicalaiExperiment } from '../replay2d/physicalai-experiment.mjs';
import { loadRetailOverview } from './data.mjs';
import { buildCommerce } from './commerce.mjs';
import { makeCommerceFixture } from './commerce_fixture.mjs';
import { buildCommerceIntelligence, buildDemandForecast, makeCommerceBehavior } from './commerce_intelligence.mjs';
import { buildSimulationInsights } from './decision_support.mjs';
import { loadRetailSimulation } from './simulation.mjs';
import { loadSite03Spatial } from './spatial_data.mjs';
import { loadCITICAssets } from '../spatial_foundation/bundle.mjs';
import { qualifyCITICReplay, serveCITICVideo } from '../spatial_foundation/citic_replay.mjs';
import { dt01DataPath, dt01VideoPath, loadDT01Bundle } from '../spatial_foundation/dt01_replay.mjs';
import { createDT02Api } from '../spatial_foundation/dt02_api.mjs';
import { behaviorPath, createBehaviorQuery } from './behavior_api.mjs';
import { replayOperationalVerticalSlice } from './operational_vertical_slice.mjs';

const replayPath = 'reports/generated/replay2d/p2-05-canonical-sensor0-c';
const replayManifestSha = '0368adeb36230b32b128ff667ca4505e4251aa67d0cb6e36adc170d232a6652d';
const html = 'text/html; charset=utf-8';
const javascript = 'text/javascript; charset=utf-8';
const root = fileURLToPath(new URL('../../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => ['application/json; charset=utf-8', JSON.stringify(value)];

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

function researchDashboardAssets(repoRoot, pageRoute) {
  const overview = loadRetailOverview(repoRoot);
  const assets = replayAssets(repoRoot);
  assets.set(pageRoute, [html, readFileSync(new URL('./dashboard.html', import.meta.url))]);
  assets.set('/dashboard.js', [javascript, readFileSync(new URL('./dashboard.js', import.meta.url))]);
  assets.set('/overview.json', json(overview));
  return assets;
}

export function createRetailDashboardServer(repoRoot = root) {
  return createLocalServer(researchDashboardAssets(repoRoot, '/'));
}

const pilot = {
  mode: 'RETAIL_PILOT', status: 'NOT_CONNECTED',
  items: [
    { id: 'camera', label: 'Camera và đồng hồ', requirement: 'Cần camera cửa ra/vào, lối đi và checkout, độ phủ đã đo và đồng hồ chung đã kiểm tra.' },
    { id: 'layout', label: 'Mặt bằng và vùng', requirement: 'Cần mặt bằng đúng cửa hàng, hiệu chuẩn ảnh–sàn, ranh giới vùng và hướng qua cửa.' },
    { id: 'labels', label: 'Nhãn kiểm chứng', requirement: 'Cần lượt vào/ra, mốc hàng đợi/phục vụ và phiên độc lập để kiểm chứng chỉ số.' },
    { id: 'privacy', label: 'Quyền và riêng tư', requirement: 'Cần phê duyệt mục đích sử dụng, thời hạn lưu trữ, quyền truy cập và quy trình ẩn danh.' },
    { id: 'pos', label: 'POS và tồn kho', requirement: 'Cần biên lai và dòng SKU đã bỏ thông tin khách hàng, trạng thái hoàn/hủy, tồn đầu kỳ, biến động và đơn đang về. Đối chiếu cửa hàng, múi giờ và ngày đủ dữ liệu trước khi tổng hợp.' },
  ],
};

export function createRetailProductServer(repoRoot = root, { nativeCITIC = false, dt01Bundle, dt02 } = {}) {
  const simulation = loadRetailSimulation();
  const commerce = buildCommerce(makeCommerceFixture());
  const available = 'AVAILABLE';
  const research = {
    mode: 'RESEARCH',
    site03: { status: 'UNAVAILABLE', label: 'Perceive Site03' },
    scene041: { status: 'UNAVAILABLE', label: 'PhysicalAI Scene041', classification: 'SYNTHETIC_RESEARCH' },
  };
  let assets = new Map();
  let spatial = { schemaVersion: 1, status: 'UNAVAILABLE' };
  let citic = { schemaVersion: 1, status: 'UNAVAILABLE' };
  let videoReplay;
  try {
    assets = researchDashboardAssets(repoRoot, '/research/');
    Object.assign(research.site03, { status: available, dashboardUrl: '/research/', replayUrl: '/replay/' });
  } catch {
    // The simulation can run without the optional verified research artifacts.
  }
  if (research.site03.status === available) {
    try {
      const candidate = loadSite03Spatial(repoRoot);
      if (!candidate.cameras.every(camera => camera.frames.every(frame => assets.has(frame.url)))) {
        throw new Error('RETAIL_SPATIAL_FRAME_NOT_ALLOWLISTED');
      }
      spatial = candidate;
    } catch {
      // Spatial evidence has its own gate and must not disable the accepted replay routes.
    }
  }
  try {
    const verified = loadCITICAssets(repoRoot);
    citic = verified.view;
    for (const [route, asset] of verified.assets) assets.set(route, asset);
    research.citic = { label: 'CITIC capture3', classification: 'REAL_NON_RETAIL_RESEARCH', status: available, twinUrl: '/twin/?dataset=citic',
      manifestSha256: verified.manifestSha256, physicalSynchronization: 'UNVERIFIED', scientificAccuracy: 'NOT_EVALUATED' };
    if (nativeCITIC) {
      try { videoReplay = qualifyCITICReplay(verified, repoRoot); }
      catch { /* The existing JPEG replay remains available under its own gate. */ }
    }
  } catch {
    // A missing or modified research bundle must not become plausible empty data.
  }
  try {
    const evidence = path.join(realpathSync.native(repoRoot), 'reports', 'generated', 'physicalai-detection');
    const { evaluation } = loadPhysicalaiExperiment(evidence);
    const { eligible, total, ...scores } = evaluation.policies.find(policy => policy.id === 'B_IMAGE_CLIPPED').pooled;
    Object.assign(research.scene041, {
      status: available, manifestSha256: evaluation.manifest_sha256,
      metrics: { ...scores, annotatedFrames: eligible, totalFrames: total },
    });
  } catch {
    // Only report scientific metrics when the sealed evidence still verifies.
  }
  for (const [route, file, type] of [
    ['/product/', 'product.html', html],
    ['/product/product.js', 'product.js', javascript],
    ['/product/commerce-view.js', 'commerce-view.js', javascript],
    ['/product/product.css', 'product.css', 'text/css; charset=utf-8'],
    ['/twin/', 'twin.html', html],
    ['/twin/twin.js', 'twin.js', javascript],
    ['/twin/twin.css', 'twin.css', 'text/css; charset=utf-8'],
  ]) {
    assets.set(route, [type, readFileSync(new URL(file, import.meta.url))]);
  }
  assets.set('/product/overview.json', json({ ...simulation, insights: buildSimulationInsights(simulation) }));
  const verticalSlice = json(replayOperationalVerticalSlice());
  assets.set('/retail/operational-vertical-slice.json', verticalSlice);
  assets.set('/product/operational-vertical-slice.json', verticalSlice);
  assets.set('/product/commerce.json', json({ ...commerce,
    intelligence: buildCommerceIntelligence(commerce, makeCommerceBehavior()), forecast: buildDemandForecast(commerce) }));
  assets.set('/product/research.json', json(research));
  assets.set('/product/pilot.json', json(pilot));
  assets.set('/twin/site03.json', json(spatial));
  assets.set('/twin/citic.json', json(citic));
  if (nativeCITIC) assets.set('/twin/citic-video.json', json(videoReplay?.metadata ?? { schemaVersion: 1, status: 'UNAVAILABLE' }));
  assets.set('/twin/?dataset=citic', assets.get('/twin/'));
  assets.set('/twin/?dataset=site03', assets.get('/twin/'));
  const videos = videoReplay?.videos ?? new Map();
  let dt01 = { status: 'UNAVAILABLE', reason: 'Cần bộ dữ liệu DT-01 Site03 đã kiểm chứng.' };
  if (dt01Bundle) {
    try {
      const qualified = loadDT01Bundle(dt01Bundle);
      dt01 = qualified.view;
      videos.set(dt01VideoPath, qualified.video);
    } catch {
      dt01.reason = 'Bộ dữ liệu DT-01 thiếu tệp hoặc không vượt qua kiểm tra tính toàn vẹn.';
    }
  }
  assets.set(dt01DataPath, json(dt01));
  const semantic = createDT02Api({ ...dt02, dataRoot: repoRoot });
  for (const [route, asset] of semantic.assets) assets.set(route, asset);
  for (const [route, video] of semantic.videos) videos.set(route, video);
  const behavior = nativeCITIC ? createBehaviorQuery(repoRoot, citic, videoReplay?.metadata) : undefined;
  return createLocalServer(assets, videos, behavior, semantic.handle);
}

function createLocalServer(assets, videos, behaviorQuery, semantic) {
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
    if (semantic?.(request, response)) return;
    const video = videos?.get(request.url);
    if (video && ['GET', 'HEAD'].includes(request.method)) {
      serveCITICVideo(request, response, video);
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    const [pathname, query = ''] = request.url.split(/\?(.*)/su, 2);
    if (behaviorQuery && pathname === behaviorPath) {
      const { status, body } = behaviorQuery(query);
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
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
  const args = process.argv.slice(2);
  const product = ['--product', '--spatial', '--citic'].includes(args[0]);
  if (args.length && (!product || args.length !== 1)) throw new Error('Usage: node packages/retail_dashboard/server.mjs [--product|--spatial|--citic]');
  const route = args[0] === '--citic' ? 'twin/?dataset=citic' : args[0] === '--spatial' ? 'twin/' : product ? 'product/' : '';
  const server = product ? createRetailProductServer() : createRetailDashboardServer();
  server.listen(18767, '127.0.0.1', () => {
    console.log(`SmartStore at http://127.0.0.1:18767/${route}`);
  });
}

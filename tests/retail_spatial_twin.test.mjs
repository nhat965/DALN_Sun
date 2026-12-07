import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { loadSite03Spatial } from '../packages/retail_dashboard/spatial_data.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const canonicalOnly = { skip: process.env.SMARTSTORE_RETAIL_EVIDENCE !== '1' && 'Set SMARTSTORE_RETAIL_EVIDENCE=1 to verify local saved evidence' };
const cameras = ['C0001055_v4', 'C0001056_v2'];

async function openProductServer(context, root) {
  const server = await createRetailProductServer(root);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  return server.address().port;
}

function request(port, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: '127.0.0.1', port, path: pathname, ...options }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

test('Twin without verified evidence exposes the unavailable state and keeps other product modes separate', async context => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'smartstore-twin-'));
  context.after(() => rmdir(root));
  const port = await openProductServer(context, root);
  const page = await request(port, '/twin/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html\b/);

  const site = await request(port, '/twin/site03.json');
  assert.equal(site.status, 200);
  assert.match(site.headers['content-type'], /^application\/json\b/);
  assert.deepEqual(JSON.parse(site.body.toString('utf8')), { schemaVersion: 1, status: 'UNAVAILABLE' });

  for (const route of ['/product/', '/product/overview.json', '/product/research.json', '/product/pilot.json', '/product/commerce.json']) {
    assert.equal((await request(port, route)).status, 200, route);
  }
  assert.equal((await request(port, '/research/')).status, 404);
  assert.equal((await request(port, '/replay/frames/C0001055_v4/frame-000001.jpg')).status, 404);
  assert.equal((await request(port, '/twin/site08.json')).status, 404);
  assert.equal((await request(port, '/twin/site03.json?mode=GROUND_TRUTH')).status, 404);
  assert.equal((await request(port, '/twin/site03.json', { method: 'POST' })).status, 405);
  assert.equal((await request(port, '/twin/site03.json', { headers: { host: `example.invalid:${port}` } })).status, 403);
  assert.equal((await request(port, '/twin/site03.json', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await request(port, '/twin/site03.json', { headers: { origin: 'https://example.invalid' } })).status, 403);
});

test('canonical Site03 Twin confines computed timeline, boxes and ephemeral tracks to the accepted camera window', canonicalOnly, async () => {
  const site = await loadSite03Spatial(repoRoot);
  assert.equal(site.schemaVersion, 1);
  assert.equal(site.status, 'AVAILABLE');
  assert.equal(site.scope.classification, 'REAL_RETAIL_RESEARCH');
  assert.equal(site.scope.siteId, 'site03');
  assert.equal(site.scope.sceneId, 'site03_scene03');
  assert.equal(site.scope.sessionId, '007_site03_sparse_tracks');
  assert.equal(site.scope.layoutStatus, 'NO_SITE_CAD');
  assert.deepEqual(site.bounds, [-6, -3, 3, 10]);
  assert.equal(site.evidence.acceptedLinks, 0);
  assert.equal(site.evidence.ambiguousCandidates, 2);
  assert.equal(site.evidence.scientificAccuracy, 'NOT_EVALUATED');
  assert.deepEqual(site.timeline.frames, Array.from({ length: 100 }, (_, index) => ({ index, ticks: 1024 * index })));
  assert.equal(site.timeline.timebase.numerator, 1);
  assert.equal(site.timeline.timebase.denominator, 15360);
  assert.deepEqual(site.cameras.map(camera => camera.id), cameras);

  const oracle = [
    { position: [-5.643729266069775, -0.14737569012614093, 3.521255510686424], boxes: 102, tracks: 2, observed: 83, missing: 2, terminated: 1 },
    { position: [-5.512669479349206, 3.4264144513126134, 3.3813736154893053], boxes: 258, tracks: 5, observed: 105, missing: 7, terminated: 2 },
  ];
  assert.deepEqual(site.tracks.map(track => track.id).sort(), Array.from({ length: 7 }, (_, index) => `T0${index + 1}`));
  for (const [index, camera] of site.cameras.entries()) {
    const expected = oracle[index];
    assert.equal(camera.sensor, 'sensor0');
    assert.equal(camera.width, 896);
    assert.equal(camera.height, 672);
    assert.deepEqual(camera.position, expected.position);
    assert.deepEqual(camera.frames.map(frame => frame.index), site.timeline.frames.map(frame => frame.index));
    assert.equal(camera.frames.reduce((count, { boxes }) => count + boxes.length, 0), expected.boxes);
    const tracks = site.tracks.filter(track => track.cameraId === camera.id);
    assert.equal(tracks.length, expected.tracks);
    const states = tracks.flatMap(track => track.points);
    assert.equal(states.filter(point => point.state === 'OBSERVED').length, expected.observed);
    assert.equal(states.filter(point => point.position === null).length, expected.missing);
    assert.equal(states.filter(point => point.state === 'TERMINATED').length, expected.terminated);
    for (const { index: frame, url, boxes, status } of camera.frames) {
      assert.equal(url, `/replay/frames/${camera.id}/frame-${String(frame + 1).padStart(6, '0')}.jpg`);
      assert.equal(status, boxes.length ? 'PROCESSED_WITH_DETECTIONS' : 'PROCESSED_EMPTY');
      for (const { trackId, xyxy } of boxes) {
        const [left, top, right, bottom] = xyxy;
        assert.ok(xyxy.length === 4 && xyxy.every(Number.isFinite));
        assert.ok(left >= 0 && top >= 0 && right > left && bottom > top);
        assert.ok(right <= camera.width && bottom <= camera.height);
        if (trackId !== null) {
          assert.ok(tracks.find(track => track.id === trackId)?.points.some(point => point.frame === frame));
        }
      }
    }
    for (const track of tracks) {
      assert.deepEqual(track.points.map(point => point.frame), [...new Set(track.points.map(point => point.frame))].sort((a, b) => a - b));
      for (const point of track.points) {
        assert.ok(point.frame >= 0 && point.frame < 100);
        assert.match(point.segment, /^S\d{2}$/);
        if (point.state === 'OBSERVED') assert.ok(point.position.length >= 2 && point.position.every(Number.isFinite));
        else assert.equal(point.position, null);
      }
    }
  }
  const boxWithoutWorldPoint = site.cameras[1].frames[95].boxes.some(({ trackId }) =>
    site.tracks.find(track => track.id === trackId)?.points.some(point => point.frame === 95 && point.state === 'MISSING' && point.position === null));
  assert.ok(boxWithoutWorldPoint, 'image-space observation can exist without a valid world position');
  assert.doesNotMatch(JSON.stringify(site), /global-trajectory-point:|\.jsonl|embeddings|GROUND_TRUTH|datasets\/raw|uniquePersonCount/iu);
});

test('canonical Twin heatmap conserves camera-scoped observed intervals and skips gaps', canonicalOnly, async () => {
  const site = await loadSite03Spatial(repoRoot);
  assert.equal(site.heatmap.cellSize, 1);
  assert.deepEqual(site.heatmap.cameras.map(camera => camera.id), cameras);
  const stepsByCamera = [80, 101];
  for (const [index, { id, cells }] of site.heatmap.cameras.entries()) {
    const duration = cells.reduce((sum, cell) => sum + cell.seconds, 0);
    assert.ok(Math.abs(duration - stepsByCamera[index] / 15) < 1e-9, id);
    assert.ok(cells.every(({ x, y, seconds }) => Number.isInteger(x) && Number.isInteger(y) && seconds > 0));
    assert.equal(new Set(cells.map(({ x, y }) => `${x}:${y}`)).size, cells.length);
    const intervals = new Map();
    for (const { points } of site.tracks.filter(track => track.cameraId === id)) {
      for (let step = 1; step < points.length; step += 1) {
        const before = points[step - 1];
        const after = points[step];
        if (before.state !== 'OBSERVED' || after.state !== 'OBSERVED' || after.frame !== before.frame + 1 || before.segment !== after.segment) continue;
        const [x, y] = before.position.map(Math.floor);
        const key = `${x}:${y}`;
        intervals.set(key, (intervals.get(key) ?? 0) + 1);
      }
    }
    assert.deepEqual(new Map(cells.map(({ x, y, seconds }) => [`${x}:${y}`, Math.round(seconds * 15)])), intervals);
  }
});

test('canonical Twin serves the allowlisted view bytes with no query override', canonicalOnly, async context => {
  const port = await openProductServer(context, repoRoot);
  const site = await request(port, '/twin/site03.json');
  assert.equal(site.status, 200);
  const { cameras: views } = JSON.parse(site.body.toString('utf8'));
  assert.ok(views.length);
  const { url } = views[0].frames[0];
  const jpeg = await request(port, url);
  assert.equal(jpeg.status, 200);
  assert.match(jpeg.headers['content-type'], /^image\/jpeg\b/);
  assert.equal(jpeg.body.length, 67290);
  assert.equal(createHash('sha256').update(jpeg.body).digest('hex'), 'c6a838722a22f28a0aee5b079a95c299dca0018e9e39e5e6672666383ca74b45');
  assert.equal((await request(port, `${url}?site=site08`)).status, 404);
  assert.equal((await request(port, '/replay/bundle-manifest.json')).status, 404);
});

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildCITICView, loadCITICAssets } from '../packages/spatial_foundation/bundle.mjs';
import { qualifyCITICReplay } from '../packages/spatial_foundation/citic_replay.mjs';
import { createModernFrontendServer, stopModernFrontendServer } from '../frontend/start.mjs';
import { frameAtPresentedTime } from '../frontend/src/playback/research.ts';

const root = process.env.SMARTSTORE_SS03_DATA;
const videoApi = '/twin/citic-video.json';

test('presented video PTS resolve to exactly one native frame, within half a tick', () => {
  const timeline = { timebase: { numerator: 1, denominator: 12800 }, frames: Array.from({ length: 750 }, (_, index) => ({ index, ticks: index * 512 })) };
  assert.equal(frameAtPresentedTime(timeline, 10.44), 261);
  assert.equal(frameAtPresentedTime(timeline, 10.44 + .49 / 12800), 261);
  for (const time of [NaN, Infinity, -1, 10.44 + .51 / 12800, 30, 10.46]) assert.equal(frameAtPresentedTime(timeline, time), -1);
  assert.equal(frameAtPresentedTime(timeline, 29.96), 749);
  assert.equal(frameAtPresentedTime(timeline, 0), 0);
});

test('qualified CITIC map, calibration, prediction artifact and bounded videos must share exact scope', {
  skip: !root && 'set SMARTSTORE_SS03_DATA to qualified local evidence',
}, () => {
  const bundle = loadCITICAssets(root);
  const { metadata, videos } = qualifyCITICReplay(bundle, root);
  assert.equal(metadata.cameras.length, 2);
  assert.equal(videos.size, 2);
  const hallSeg = bundle.view.tracks.find(track => track.points.some(point => point.sourceDetectionRef === 'HallSeg:261:1'));
  const point = hallSeg?.points.find(point => point.frame === 261);
  assert.equal(point?.mappingStatus, 'VALID');
  assert.ok(Math.abs(point.position[0] - 28.72822501885061) < 1e-9);
  assert.ok(Math.abs(point.position[1] - 10.22164662238989) < 1e-9);
  const missing = bundle.view.tracks.find(track => track.id === 'HallSeg:local-1').points.find(point => point.frame === 32);
  assert.equal(missing.mappingStatus, 'OUTSIDE_PUBLISHER_COVERAGE');
  assert.equal(missing.position, null);
  assert.throws(() => qualifyCITICReplay({ ...bundle, manifestSha256: '0'.repeat(64) }, root), /CITIC_REPLAY_MANIFEST/);
  assert.throws(() => qualifyCITICReplay({ ...bundle, predictionBytes: Buffer.from('{}') }, root), /CITIC_REPLAY_LINEAGE/);
  const predictions = JSON.parse(bundle.predictionBytes);
  for (const field of ['siteId', 'sceneId', 'revision', 'coordinateFrame']) {
    assert.throws(() => buildCITICView({ predictions, model: { scope: { ...bundle.view.scope, [field]: 'wrong' } } }), /CITIC_MODEL_SCOPE/);
  }
  const wrongView = structuredClone(bundle.view);
  wrongView.cameras[0].width++;
  assert.throws(() => qualifyCITICReplay({ ...bundle, view: wrongView }, root), /CITIC_REPLAY_VIEW_MISMATCH/);
});

async function serve(context, assets) {
  const dist = mkdtempSync(path.join(tmpdir(), 'ss03-dist-'));
  context.after(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html>');
  const server = createModernFrontendServer(assets ?? dist, dist);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => stopModernFrontendServer(server));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return (route, options) => fetch(origin + route, options);
}

test('native CITIC replay is unavailable with no assets while simulation and pilot still load', async context => {
  const send = await serve(context);
  assert.deepEqual(await send(videoApi).then(response => response.json()), { schemaVersion: 1, status: 'UNAVAILABLE' });
  assert.equal((await send('/twin/citic-video/HallSeg.mp4')).status, 404);
  assert.equal((await send('/store/configuration.json').then(response => response.json())).configuration.mode, 'SIMULATION');
  assert.equal((await send('/product/pilot.json').then(response => response.json())).status, 'NOT_CONNECTED');
});

test('native CITIC allowlist supports bounded playback requests only for verified clips', {
  skip: !root && 'set SMARTSTORE_SS03_DATA to qualified local evidence',
}, async context => {
  const send = await serve(context, root);
  const replay = await send(videoApi).then(response => response.json());
  assert.equal(replay.status, 'AVAILABLE');
  const { url, bytes } = replay.cameras[0];
  const head = await send(url, { method: 'HEAD' });
  assert.equal(head.headers.get('Content-Length'), String(bytes));
  const partial = await send(url, { headers: { Range: 'bytes=0-31' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('Content-Range'), `bytes 0-31/${bytes}`);
  assert.equal((await partial.arrayBuffer()).byteLength, 32);
  assert.equal((await send(url, { headers: { Range: `bytes=${bytes}-` } })).status, 416);
  assert.equal((await send(url, { headers: { Origin: 'https://example.org' } })).status, 403);
  assert.equal((await send(url + '?camera=other')).status, 404);
});

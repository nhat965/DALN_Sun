import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { digest } from '../packages/spatial_foundation/bundle.mjs';
import { dt01DataPath, dt01Files, dt01VideoPath, loadDT01Bundle, sealDT01Bundle } from '../packages/spatial_foundation/dt01_replay.mjs';

const scope = {
  siteId: 'site03', sceneId: 'site03_scene03', sessionId: '007_site03_sparse_tracks',
  cameraId: 'C0001056_v2', sensorId: 'sensor0', coordinateFrame: 'dataset_world',
};
const probe = {
  streams: [{ codec_type: 'video', codec_name: 'h264', width: 896, height: 672, time_base: '1/15360', avg_frame_rate: '15/1' }],
  frames: Array.from({ length: 90 }, (_, index) => ({ pts: index * 1024 })),
};

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'smartstore-dt01-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const geometry = {
    schemaVersion: 1, scope: { ...scope, unit: 'metre' }, bounds: [-6, -3, 3, 10],
    objects: [{ id: 'floor-fixture', type: 'walkable_region', provenance: 'reconstructed',
      coordinates: [[-1, 0], [0, 0], [0, 1]], heightMetres: null, referenceFrame: 0,
      evidence: { cameraId: scope.cameraId, sensorId: scope.sensorId, sourceFrameIndex: 0, pts: 0 } }],
    cameras: [{ id: scope.cameraId, sensorId: scope.sensorId, position: [0, 1, 2] }],
  };
  const point = (x, z = 0) => ({ xyxy: [5, 6, 50, 90], score: 0.6, localId: 'local-1', floorPoint: [x, 1, z] });
  const observations = new Map([[0, point(-1, 4.44e-16)], [1, point(-0.9)], [3, point(-0.8)]]);
  // The bytes and ffprobe response are fixtures. The real clip is qualified separately by the CLI.
  const video = Buffer.from('dt01 clip fixture');
  const replay = {
    ...scope, schemaVersion: 1, mode: 'FILE_REPLAY', clipFilename: dt01Files.video,
    width: 896, height: 672, nativeTimebase: { numerator: 1, denominator: 15360 },
    frames: probe.frames.map(({ pts }, index) => ({
      index, pts, playbackPts: pts, playbackSeconds: index / 15, boxes: observations.has(index) ? [observations.get(index)] : [],
    })),
    evidence: { actualInference: true, sourceProvenance: 'real', predictionsProvenance: 'reconstructed',
      clipBytes: video.length, clipSha256: digest(video),
      sourceVideoSha256: 'f761eba90c9a470618a85032d0245a9b883609b882a35e3c1f2b4c42d667e048',
      calibrationSha256: '80958186d2addb698e5c9ade2cad09ace7939cae149f6d45560e978684f5ff0c',
      sceneCalibrationSha256: '32a986770ecccca5e15225f62d52ce1b3ca21bbd592d2cb02a5c7deef5ec047b',
      modelSha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7' },
  };
  const put = (name, value) => writeFile(path.join(root, dt01Files[name]), JSON.stringify(value));
  await Promise.all([put('geometry', geometry), put('replay', replay), writeFile(path.join(root, dt01Files.video), video)]);
  return { root, replay, video, put };
}

test('DT-01 qualifies a single scoped sensor and counts heat only between adjacent valid observations', async t => {
  const { root, replay, video, put } = await fixture(t);
  const wrongClock = structuredClone(probe);
  wrongClock.frames[1].pts++;
  assert.throws(() => sealDT01Bundle(root, wrongClock, digest(video)), /DT01_VIDEO_TIMELINE/);
  await put('replay', { ...replay, sensorId: 'sensor1' });
  assert.throws(() => sealDT01Bundle(root, probe, digest(video)), /DT01_REPLAY_SCOPE/);
  await put('replay', { ...replay, evidence: { ...replay.evidence, calibrationSha256: '0'.repeat(64) } });
  assert.throws(() => sealDT01Bundle(root, probe, digest(video)), /DT01_REPLAY_LINEAGE/);
  await put('replay', replay);
  const pin = sealDT01Bundle(root, probe, digest(video));
  assert.equal(pin.frameCount, 90);
  const { view } = loadDT01Bundle(root);
  assert.equal(view.replay.videoUrl, dt01VideoPath);
  assert.equal(view.heat.eligiblePairs, 1);
  assert.equal(view.heat.seconds, 1 / 15);
  assert.equal(view.heat.cells.length, 1);
  await put('replay', { ...replay, sessionId: 'unknown' });
  assert.throws(() => loadDT01Bundle(root), /DT01_BUNDLE_INTEGRITY/);
});

test('DT-01 loopback API serves one sealed clip and retains Simulation when unavailable', async t => {
  const { root, video } = await fixture(t);
  sealDT01Bundle(root, probe, digest(video));
  for (const configured of [false, true]) {
    const server = createRetailProductServer(root, { dt01Bundle: configured ? root : undefined });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const request = (route, options) => fetch('http://127.0.0.1:' + server.address().port + route, options);
    try {
      const response = await request(dt01DataPath);
      assert.equal((await response.json()).status, configured ? 'AVAILABLE' : 'UNAVAILABLE');
      const clip = await request(dt01VideoPath, { headers: { Range: 'bytes=0-3' } });
      assert.equal(clip.status, configured ? 206 : 404);
      if (configured) assert.equal(await clip.text(), 'dt01');
      assert.equal((await request('/product/overview.json')).status, 200);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  }
});

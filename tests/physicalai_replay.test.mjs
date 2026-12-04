import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get } from 'node:http';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  createPhysicalaiDemoFixture,
  createPhysicalaiDemoServer,
  createPhysicalaiReplay,
  validatePhysicalaiReplayBundle,
} from '../packages/replay2d/physicalai.mjs';

function fixture() {
  function camera(suffix, firstFrame, observations) {
    const cameraId = `synthetic-camera-${suffix}`;
    const binding = { camera_id: cameraId, sensor_id: `${cameraId}:rgb`, video_id: `synthetic-video-${suffix}` };
    return {
      binding,
      frames: observations.map((observation, index) => {
        const sourceFrameIndex = firstFrame + index;
        return {
          binding: { ...binding },
          source_frame_index: sourceFrameIndex,
          timestamp: {
            status: 'AVAILABLE',
            source: 'PRESENTATION_TIMESTAMP',
            ticks: sourceFrameIndex * 512,
            timebase: { numerator: 1, denominator: 15360, unit: 'second' },
          },
          observation,
        };
      }),
    };
  }

  return {
    schema_version: '1.0.0',
    contract_id: 'smartstore-physicalai-replay-bundle-1.0.0',
    evidence_class: 'SYNTHETIC_FIXTURE',
    provenance: 'SYNTHETIC',
    scope: {
      dataset_id: 'synthetic-replay',
      dataset_revision: 'synthetic-v1',
      site_id: 'synthetic-site',
      scene_id: 'synthetic-scene',
      session_id: 'synthetic-session',
    },
    nominal_playback_hz: 30,
    image: {
      layout: 'FULL_MONO_VIEW_NO_CROP',
      color_model: 'RGB',
      width: 1920,
      height: 1080,
      coordinate_space: 'MONO_ENCODED_PIXELS',
    },
    scientific_accuracy_status: 'NOT_EVALUATED',
    physical_synchronization_status: 'UNVERIFIED',
    cameras: [
      camera('a', 0, [
        {
          status: 'PROCESSED_DETECTIONS',
          boxes: [{
            format: 'XYXY',
            coordinate_space: 'MONO_ENCODED_PIXELS',
            image_width: 1920,
            image_height: 1080,
            values: [0, 20.5, 1920, 1080],
          }],
          reason: null,
        },
        { status: 'PROCESSED_EMPTY', boxes: [], reason: null },
        { status: 'FAILED', boxes: null, reason: 'Synthetic decode failure' },
        { status: 'UNPROCESSED', boxes: null, reason: 'Outside synthetic processing selection' },
        { status: 'UNAVAILABLE', boxes: null, reason: 'Synthetic coverage absent' },
      ]),
      camera('b', 2, [{ status: 'PROCESSED_EMPTY', boxes: [], reason: null }]),
    ],
  };
}

test('validates the full mono RGB fixture with conservative scientific and synchronization statuses', () => {
  const bundle = fixture();
  assert.equal(validatePhysicalaiReplayBundle(bundle), bundle);
  for (const overrides of [
    { nominal_playback_hz: 15 },
    { scientific_accuracy_status: 'EVALUATED' },
    { physical_synchronization_status: 'VERIFIED' },
    { image: { ...bundle.image, width: 896 } },
    { schema_version: '1.1.0' },
  ]) {
    assert.throws(() => validatePhysicalaiReplayBundle({ ...bundle, ...overrides }), /PHYSICALAI_REPLAY_SCHEMA/);
  }
});

test('selects each camera and source frame within its own timeline', () => {
  const replay = createPhysicalaiReplay(fixture());
  assert.deepEqual(replay.cameraIds, ['synthetic-camera-a', 'synthetic-camera-b']);
  assert.equal(replay.nominalPlaybackHz, 30);
  assert.equal(replay.selectFrame('synthetic-camera-a').frame.source_frame_index, 0);
  const a = replay.selectFrame('synthetic-camera-a', 2);
  const b = replay.selectFrame('synthetic-camera-b');
  assert.equal(a.frame.observation.status, 'FAILED');
  assert.equal(b.frame.observation.status, 'PROCESSED_EMPTY');
  assert.equal(b.frame.source_frame_index, 2);
  assert.equal(b.frame.binding.sensor_id, 'synthetic-camera-b:rgb');
  assert.equal(b.frame.timestamp.source, 'PRESENTATION_TIMESTAMP');
  assert.equal(b.frame.timestamp.ticks, 1024);
  assert.equal(b.sourceSeconds, 2 / 30);
  assert.throws(() => replay.selectFrame('camera_0361'), /CAMERA_NOT_FOUND/);
  assert.throws(() => replay.selectFrame('synthetic-camera-b', 1), /FRAME_NOT_FOUND/);
  assert.throws(() => replay.selectFrame('synthetic-camera-a', '2'), /FRAME_NOT_FOUND/);
});

test('a validated selection is independent of edits to the input and returned frame', () => {
  const bundle = fixture();
  const replay = createPhysicalaiReplay(bundle);
  bundle.cameras[0].frames[0].timestamp.ticks = 512;
  replay.selectFrame('synthetic-camera-a').frame.timestamp.ticks = 1024;
  assert.equal(replay.selectFrame('synthetic-camera-a').frame.timestamp.ticks, 0);
});

test('keeps empty distinct from failed, unprocessed and unavailable observations', () => {
  const replay = createPhysicalaiReplay(fixture());
  const observation = index => replay.selectFrame('synthetic-camera-a', index).frame.observation;
  assert.deepEqual(observation(1), { status: 'PROCESSED_EMPTY', boxes: [], reason: null });
  for (const [offset, status] of ['FAILED', 'UNPROCESSED', 'UNAVAILABLE'].entries()) {
    assert.equal(observation(offset + 2).status, status);
    assert.equal(observation(offset + 2).boxes, null);
    assert.ok(observation(offset + 2).reason);
  }
});

test('rejects implicit coverage, spurious boxes and missing reasons', () => {
  const bundle = fixture();
  const frame = bundle.cameras[0].frames[0];
  const boxes = frame.observation.boxes;
  for (const observation of [
    undefined,
    { status: 'PROCESSED_DETECTIONS', boxes: [], reason: null },
    { status: 'PROCESSED_EMPTY', boxes: null, reason: null },
    { status: 'PROCESSED_EMPTY', boxes: [], reason: 'No coverage' },
    { status: 'FAILED', boxes, reason: 'Failure' },
    { status: 'UNPROCESSED', boxes: [], reason: 'Outside selection' },
    { status: 'UNAVAILABLE', boxes: null, reason: null },
    { status: 'UNAVAILABLE', boxes: null, reason: '  ' },
  ]) {
    frame.observation = observation;
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
  }
});

test('rejects duplicate cameras, reused videos and invalid mono sensor bindings', () => {
  for (const field of ['camera_id', 'video_id', 'sensor_id']) {
    const bundle = fixture();
    const [first, second] = bundle.cameras;
    second.binding[field] = first.binding[field];
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_CAMERA_BINDING/);
  }
});

test('rejects each mismatched frame binding field independently', () => {
  for (const field of ['camera_id', 'video_id', 'sensor_id']) {
    const bundle = fixture();
    const [first, second] = bundle.cameras;
    first.frames[0].binding[field] = second.binding[field];
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_FRAME_BINDING/);
  }
});

test('requires ordered, contiguous source frames with explicit observations', () => {
  const bundle = fixture();
  const { frames } = bundle.cameras[0];
  const original = [...frames];
  for (const invalid of [
    [original[0], original[0]],
    [original[1], original[0]],
    [original[0], original[2]],
  ]) {
    bundle.cameras[0].frames = invalid;
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_FRAME_SEQUENCE/);
  }
});

test('rejects PTS for a different source frame and incorrect timestamp provenance', () => {
  const bundle = fixture();
  const frame = bundle.cameras[0].frames[1];
  const timestamp = frame.timestamp;
  frame.timestamp = { ...timestamp, ticks: 1024 };
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_PTS_BINDING/);
  for (const invalid of [
    { ...timestamp, source: 'NOMINAL_FRAME_DERIVED' },
    { ...timestamp, timebase: { ...timestamp.timebase, denominator: 30 } },
    { ...timestamp, ticks: 511.5 },
  ]) {
    frame.timestamp = invalid;
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
  }
});

test('requires finite in-frame XYXY coordinates in the full mono image', () => {
  const bundle = fixture();
  const [box] = bundle.cameras[0].frames[0].observation.boxes;
  const boxes = bundle.cameras[0].frames[0].observation.boxes;
  assert.deepEqual(createPhysicalaiReplay(bundle).selectFrame('synthetic-camera-a').frame.observation.boxes, [box]);
  for (const overrides of [
    { format: 'XYWH' },
    { coordinate_space: 'SENSOR_REGION_DISTORTED_PIXELS' },
    { image_width: 896 },
    { values: [0, 0, 10] },
    { values: [-1, 0, 10, 20] },
    { values: [0, 0, 1921, 20] },
    { values: [0, 0, 10, 1081] },
    { values: [0, 0, Infinity, 20] },
  ]) {
    boxes[0] = { ...box, ...overrides };
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
  }
  for (const values of [[10, 10, 10, 20], [10, 20, 30, 19]]) {
    boxes[0] = { ...box, values };
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_BOX_AREA/);
  }
});

test('rejects publisher namespaces, model artifacts and GT fields', () => {
  const bundle = fixture();
  for (const overrides of [
    { provenance: 'REAL' },
    { evidence_class: 'MODEL_PREDICTION' },
    { scope: { ...bundle.scope, dataset_id: 'physicalai-smartspaces-mtmc2024-scene041' } },
    { ground_truth: [] },
  ]) {
    assert.throws(() => validatePhysicalaiReplayBundle({ ...bundle, ...overrides }), /PHYSICALAI_REPLAY_SCHEMA/);
  }
  bundle.cameras[0].frames[0].observation.ground_truth = [];
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
});

test('rejects Site03 scope and video references even inside otherwise valid fixture data', () => {
  for (const [field, value] of Object.entries({
    dataset_id: 'perceive-multiview-retail-tracking',
    dataset_revision: '6cf0e10',
    site_id: 'site03',
    scene_id: 'site03_scene03',
    session_id: '007_site03_sparse_tracks',
  })) {
    const bundle = fixture();
    bundle.scope[field] = value;
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
  }
  for (const videoId of ['C0001055_v4', 'testcases/007_site03_sparse_tracks/C0001055_v4.mp4']) {
    const bundle = fixture();
    const [camera] = bundle.cameras;
    camera.binding.video_id = videoId;
    for (const frame of camera.frames) frame.binding.video_id = videoId;
    assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
  }
});

test('accepts frame 299 at 153088 ticks and rejects frame 300', () => {
  const bundle = fixture();
  const [camera] = bundle.cameras;
  const [frame] = camera.frames;
  camera.frames = [frame];
  frame.source_frame_index = 299;
  frame.timestamp.ticks = 153088;
  const replay = createPhysicalaiReplay(bundle);
  const selected = replay.selectFrame(camera.binding.camera_id, 299);
  assert.equal(selected.frame.timestamp.ticks, 153088);
  assert.equal(selected.sourceSeconds, 299 / 30);
  assert.throws(() => replay.selectFrame(camera.binding.camera_id, 300), /FRAME_NOT_FOUND/);

  frame.source_frame_index = 300;
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /source_frame_index/);
  frame.timestamp.ticks = 153600;
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
});

test('retains AVAILABLE source PTS when detection observation is UNAVAILABLE', () => {
  const bundle = fixture();
  const replay = createPhysicalaiReplay(bundle);
  const { frame, sourceSeconds } = replay.selectFrame('synthetic-camera-a', 4);
  assert.equal(frame.timestamp.status, 'AVAILABLE');
  assert.equal(frame.timestamp.source, 'PRESENTATION_TIMESTAMP');
  assert.equal(frame.timestamp.ticks, 2048);
  assert.equal(sourceSeconds, 4 / 30);
  assert.equal(frame.observation.status, 'UNAVAILABLE');
  assert.equal(frame.observation.boxes, null);

  bundle.cameras[0].frames[4].timestamp.status = 'UNAVAILABLE';
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /timestamp\/status/);
});

test('enforces the frozen limit of 300 boxes per frame', () => {
  const bundle = fixture();
  const { observation } = bundle.cameras[0].frames[0];
  const [box] = observation.boxes;
  observation.boxes = Array.from({ length: 300 }, (_, index) => ({
    ...box,
    values: [index, 20.5, index + 1, 24],
  }));
  const replay = createPhysicalaiReplay(bundle);
  assert.equal(replay.selectFrame('synthetic-camera-a').frame.observation.boxes.length, 300);
  observation.boxes.push({ ...box, values: [300, 20.5, 301, 24] });
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /must NOT have more than 300 items/);
});

test('rejects scientific metrics at both bundle and observation level', () => {
  const bundle = fixture();
  assert.throws(() => validatePhysicalaiReplayBundle({ ...bundle, metrics: { average_precision: null } }),
    /PHYSICALAI_REPLAY_SCHEMA/);
  bundle.cameras[0].frames[0].observation.metrics = { recall: null };
  assert.throws(() => validatePhysicalaiReplayBundle(bundle), /PHYSICALAI_REPLAY_SCHEMA/);
});

test('demo fixture exposes all five observation states on both camera timelines', () => {
  const bundle = createPhysicalaiDemoFixture();
  const replay = createPhysicalaiReplay(bundle);
  const expected = ['PROCESSED_DETECTIONS', 'PROCESSED_EMPTY', 'FAILED', 'UNPROCESSED', 'UNAVAILABLE'];
  assert.equal(replay.cameraIds.length, 2);
  for (const [index, cameraId] of replay.cameraIds.entries()) {
    const firstFrame = index * 30;
    assert.equal(replay.selectFrame(cameraId).frame.source_frame_index, firstFrame);
    const states = [0, 60, 75, 90, 105].map(offset => {
      const { frame, sourceSeconds } = replay.selectFrame(cameraId, firstFrame + offset);
      assert.equal(frame.timestamp.ticks, (firstFrame + offset) * 512);
      assert.equal(sourceSeconds, (firstFrame + offset) / 30);
      return frame.observation.status;
    });
    assert.deepEqual(states, expected);
  }
});

test('local demo serves the validated fixture and its dedicated viewer assets', async t => {
  const server = createPhysicalaiDemoServer();
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  const url = `http://${address}:${port}`;
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>PhysicalAI Replay/);
  const script = await fetch(`${url}/physicalai-viewer.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /^text\/javascript/);
  await script.text();
  const response = await fetch(`${url}/fixture.json`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), createPhysicalaiDemoFixture());
  for (const path of [
    '/viewer.js',
    '/physicalai.mjs',
    '/datasets/',
    '/datasets/raw/',
    '/.env',
    '/.git/config',
    '/node_modules/',
    '/../package.json',
    '/%2e%2e/package.json',
    '/..%5cpackage.json',
  ]) {
    // Send the literal path so URL normalization cannot hide what the server receives.
    const status = await new Promise((resolve, reject) => {
      get({ host: address, port, path }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, 404, path);
  }
  assert.equal((await fetch(`${url}/fixture.json`, { method: 'POST' })).status, 405);
});

const playwrightPath = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
if (playwrightPath) {
  test('Chrome distinguishes missing observation states and shows no scientific metrics', async t => {
    const require = createRequire(import.meta.url);
    const { chromium } = require(playwrightPath);
    const server = createPhysicalaiDemoServer();
    const browser = await chromium.launch({ channel: 'chrome' });
    t.after(() => browser.close());
    server.listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const select = id => page.locator(`#${id}`);
    await select('workspace').waitFor();

    await select('seek').fill('60');
    assert.equal(await select('observation-status').textContent(), 'Processed empty');
    assert.match(await select('observation-detail').textContent(), /^0 fixture boxes/);

    for (const [frame, label, reason] of [
      [75, 'Failed', /processing failure/],
      [90, 'Unprocessed', /outside the fixture processing selection/],
      [105, 'Unavailable', /supplies no coverage/],
    ]) {
      await select('seek').fill(String(frame));
      assert.equal(await select('observation-status').textContent(), label);
      assert.match(await select('observation-detail').textContent(), reason);
      assert.equal(await select('source-pts').textContent(), `${(frame / 30).toFixed(6)} s`);
      assert.equal(await page.locator('#overlay rect').count(), 0);
    }

    const inspector = page.getByRole('complementary', { name: 'Frame inspection' });
    assert.deepEqual(await inspector.locator('dt').allTextContents(), [
      'Source frame', 'Source PTS', 'PTS timebase', 'Playback cadence',
      'Box format', 'Coordinates', 'Provenance', 'Scientific evaluation', 'Physical synchronization',
    ]);
    assert.equal(await select('scientific-status').textContent(), 'NOT_EVALUATED');
    assert.equal(await select('sync-status').textContent(), 'UNVERIFIED');
    assert.equal(await select('provenance').textContent(), 'SYNTHETIC');
  });
}

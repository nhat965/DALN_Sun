import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { seconds } from './core.mjs';
import { loadPhysicalaiExperiment } from './physicalai-experiment.mjs';
import { loadPhysicalaiMedia, servePhysicalaiMedia } from './physicalai-media.mjs';

const schemaUrl = new URL('../../schemas/physicalai-replay-bundle-1.0.0.schema.json', import.meta.url);
const ajv = new Ajv2020({ strict: true, ownProperties: true });
const validateSchema = ajv.compile(JSON.parse(readFileSync(schemaUrl, 'utf8')));
const ticksPerFrame = 512;

export function validatePhysicalaiReplayBundle(bundle) {
  if (!validateSchema(bundle)) {
    throw new Error(`PHYSICALAI_REPLAY_SCHEMA: ${ajv.errorsText(validateSchema.errors)}`);
  }

  const cameras = new Set();
  const videos = new Set();
  for (const { binding, frames } of bundle.cameras) {
    const { camera_id: cameraId, sensor_id: sensorId, video_id: videoId } = binding;
    if (cameras.has(cameraId) || videos.has(videoId) || sensorId !== `${cameraId}:rgb`) {
      throw new Error(`PHYSICALAI_REPLAY_CAMERA_BINDING: ${cameraId}`);
    }
    cameras.add(cameraId);
    videos.add(videoId);

    const firstFrame = frames[0].source_frame_index;
    for (const [index, frame] of frames.entries()) {
      const sourceFrame = frame.source_frame_index;
      const context = `${cameraId}/${sourceFrame}`;
      if (frame.binding.camera_id !== cameraId ||
          frame.binding.sensor_id !== sensorId ||
          frame.binding.video_id !== videoId) {
        throw new Error(`PHYSICALAI_REPLAY_FRAME_BINDING: ${context}`);
      }
      if (sourceFrame !== firstFrame + index) {
        throw new Error(`PHYSICALAI_REPLAY_FRAME_SEQUENCE: ${context}`);
      }
      // Validate the supplied PTS against the fixture's pinned cadence.
      if (frame.timestamp.ticks !== sourceFrame * ticksPerFrame) {
        throw new Error(`PHYSICALAI_REPLAY_PTS_BINDING: ${context}`);
      }
      for (const { values: [x0, y0, x1, y1] } of frame.observation.boxes ?? []) {
        if (x1 <= x0 || y1 <= y0) {
          throw new Error(`PHYSICALAI_REPLAY_BOX_AREA: ${context}`);
        }
      }
    }
  }
  return bundle;
}

export function createPhysicalaiReplay(bundle) {
  const snapshot = structuredClone(validatePhysicalaiReplayBundle(bundle));
  const cameras = new Map(snapshot.cameras.map(camera => [camera.binding.camera_id, camera]));

  return {
    cameraIds: [...cameras.keys()],
    nominalPlaybackHz: snapshot.nominal_playback_hz,
    selectFrame(cameraId, sourceFrameIndex) {
      const camera = cameras.get(cameraId);
      if (!camera) throw new Error('PHYSICALAI_REPLAY_CAMERA_NOT_FOUND');

      const firstFrame = camera.frames[0].source_frame_index;
      const selected = sourceFrameIndex === undefined ? firstFrame : sourceFrameIndex;
      if (!Number.isSafeInteger(selected) || selected < firstFrame ||
          selected >= firstFrame + camera.frames.length) {
        throw new Error('PHYSICALAI_REPLAY_FRAME_NOT_FOUND');
      }

      const frame = camera.frames[selected - firstFrame];
      return {
        frame: structuredClone(frame),
        sourceSeconds: seconds(frame.timestamp),
      };
    },
  };
}

export function createPhysicalaiDemoFixture() {
  const image = {
    layout: 'FULL_MONO_VIEW_NO_CROP',
    color_model: 'RGB',
    width: 1920,
    height: 1080,
    coordinate_space: 'MONO_ENCODED_PIXELS',
  };
  const box = values => ({
    format: 'XYXY',
    coordinate_space: image.coordinate_space,
    image_width: image.width,
    image_height: image.height,
    values,
  });
  const missing = [
    { status: 'FAILED', boxes: null, reason: 'The fixture marks this frame as a processing failure.' },
    { status: 'UNPROCESSED', boxes: null, reason: 'This frame is outside the fixture processing selection.' },
    { status: 'UNAVAILABLE', boxes: null, reason: 'The fixture supplies no coverage for this frame.' },
  ];
  const cameras = ['a', 'b'].map((suffix, cameraIndex) => {
    const cameraId = `synthetic-camera-${suffix}`;
    const binding = {
      camera_id: cameraId,
      sensor_id: `${cameraId}:rgb`,
      video_id: `synthetic-video-${suffix}`,
    };
    const frames = Array.from({ length: 120 }, (_, index) => {
      const sourceFrame = cameraIndex * 30 + index;
      const x = 690 + cameraIndex * 60 + index * 3;
      let observation;
      if (index < 60) {
        observation = {
          status: 'PROCESSED_DETECTIONS',
          boxes: [box([x, 437, x + 194, 855]), box([1174 - index, 401, 1310 - index, 705])],
          reason: null,
        };
      } else if (index < 75) {
        observation = { status: 'PROCESSED_EMPTY', boxes: [], reason: null };
      } else {
        observation = missing[Math.floor((index - 75) / 15)];
      }
      return {
        binding: { ...binding },
        source_frame_index: sourceFrame,
        timestamp: {
          status: 'AVAILABLE',
          source: 'PRESENTATION_TIMESTAMP',
          ticks: sourceFrame * ticksPerFrame,
          timebase: { numerator: 1, denominator: 15360, unit: 'second' },
        },
        observation: structuredClone(observation),
      };
    });
    return { binding, frames };
  });

  return validatePhysicalaiReplayBundle({
    schema_version: '1.0.0',
    contract_id: 'smartstore-physicalai-replay-bundle-1.0.0',
    evidence_class: 'SYNTHETIC_FIXTURE',
    provenance: 'SYNTHETIC',
    scope: {
      dataset_id: 'synthetic-physicalai-replay',
      dataset_revision: 'synthetic-v1',
      site_id: 'synthetic-replay-site',
      scene_id: 'synthetic-replay-scene',
      session_id: 'synthetic-replay-session',
    },
    nominal_playback_hz: 30,
    image,
    physical_synchronization_status: 'UNVERIFIED',
    scientific_accuracy_status: 'NOT_EVALUATED',
    cameras,
  });
}

export function createPhysicalaiDemoServer({ experiment = false, defense = false } = {}) {
  const experimentMode = experiment || defense;
  const data = experimentMode ? loadPhysicalaiExperiment(undefined, { annotations: defense }) : createPhysicalaiDemoFixture();
  let media = new Map();
  if (defense) {
    try {
      media = loadPhysicalaiMedia(data);
    } catch {
      // The verified prediction view remains available in box-only mode.
    }
  }
  const page = readFileSync(new URL('./physicalai-viewer.html', import.meta.url), 'utf8');
  const responses = new Map([
    ['/', ['text/html; charset=utf-8', experimentMode ? page.replace('<body>', '<body data-replay-mode="experiment">') : page]],
    ['/physicalai-viewer.js', ['text/javascript; charset=utf-8', readFileSync(new URL('./physicalai-viewer.js', import.meta.url))]],
    [experimentMode ? '/experiment.json' : '/fixture.json',
      ['application/json; charset=utf-8', JSON.stringify(data)]],
  ]);
  responses.set('/physicalai-viewer.html', responses.get('/'));

  return createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'");
    const port = request.socket.localPort;
    if (defense && (request.socket.remoteAddress !== '127.0.0.1' ||
        ![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host) ||
        request.headers['sec-fetch-site'] === 'cross-site')) {
      response.writeHead(403).end();
      return;
    }
    const video = media.get(request.url);
    if (video) {
      servePhysicalaiMedia(request, response, video);
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    const asset = responses.get(request.url);
    if (!asset) {
      response.writeHead(request.url === '/favicon.ico' ? 204 : 404).end();
      return;
    }
    const [contentType, body] = asset;
    response.writeHead(200, { 'Content-Type': contentType }).end(body);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || !['--experiment', '--defense'].includes(args[0]))) {
    throw new Error('Usage: node packages/replay2d/physicalai.mjs [--experiment|--defense]');
  }
  const experiment = args[0] === '--experiment';
  const defense = args[0] === '--defense';
  const port = 18766;
  createPhysicalaiDemoServer({ experiment, defense }).listen(port, '127.0.0.1', () => {
    console.log(`PhysicalAI ${defense ? 'defense' : experiment ? 'experiment' : 'fixture'} replay at http://127.0.0.1:${port}/`);
  });
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCITICView, validateCITICView, validateWorkerPredictions } from '../packages/spatial_foundation/bundle.mjs';
import { buildSpatialModel } from '../packages/spatial_foundation/geometry.mjs';

// Synthetic contract fixture. The source identifiers describe the interface
// under test. No publisher frames, calibration or observations are used.
const scope = {
  datasetId: 'citic-mtmc',
  revision: '7b2f3a6e2564f179ef33947bf2ef890d82817b02',
  siteId: 'CITIC', sceneId: 'HA', sessionId: 'capture3',
  coordinateFrame: 'citic_publisher_map', unit: 'metre',
};
const cameraIds = ['HallSeg', 'HallWide'];
const roomMap = {
  image: { pix_per_m: 25, pix_offset: [0, 0], normal_y_axis: false },
  room_map: [
    { name: 'HA', rect: [[0, 0], [4, 4]], doors: [[0, 2]] },
    ...Array.from({ length: 8 }, (_, i) => ({
      name: `R${i}`, rect: [[5 + i, 5], [6 + i, 6]], doors: [],
    })),
    { entry_points: [], exit_points: [] },
  ],
};
const visibility = [[0, 0], [2, 0], [2, 2], [0, 2]];
const cameraNodes = [
  {
    name: 'HallSeg', image: { width: 720, height: 576 }, position: [1, 1, 3],
    visibility_polygon: visibility, calibration: { homography: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 1]] },
  },
  {
    name: 'HallWide', image: { width: 1280, height: 720 }, position: [1, 1, 3],
    visibility_polygon: visibility,
    calibration: {
      distortion: false, map_coord_direction: 'left-handed',
      intr_mtx: [[100, 0, 0], [0, 100, 0], [0, 0, 1]],
      rvec: [0, 0, 0], tvec: [0, 0, 5], R_t_mat: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 5]],
    },
  },
];

const firstIndex = 500;
const timeline = Array.from({ length: 8 }, (_, i) => {
  const index = firstIndex + i;
  return { index, pts: index * 512 };
});
const timebase = { numerator: 1, denominator: 12800 };

function predictionFrame(id, frame, segment, xyxy, state = 'OBSERVED') {
  const detection = xyxy && { detectionRef: `${id}:${frame.index}:1`, xyxy, score: 0.9 };
  return {
    ...frame,
    status: detection ? 'PROCESSED_WITH_DETECTIONS' : 'PROCESSED_EMPTY',
    detections: detection ? [detection] : [],
    observations: [{
      id: `${id}:local-1`, segment, state,
      trackerState: { OBSERVED: 'ACTIVE', MISSING: 'LOST', TERMINATED: 'TERMINATED' }[state],
      ...(detection || { detectionRef: null, xyxy: null, score: null }),
    }],
  };
}

function predictions() {
  const insideBox = [8, 8, 12, 15]; // bottom-centre 10,15 maps to 1,1.5
  const outsideCoverageBox = [28, 8, 32, 15]; // maps to 3,1.5, inside HA
  const outsideMapBox = [398, 8, 402, 15]; // maps to 40,1.5, outside raster
  return {
    schemaVersion: 1,
    source: 'citic-mtmc-capture3',
    dataMode: 'PREDICTED',
    coordinateFrame: 'MONO_RECTIFIED_ENCODED_PIXELS',
    timebase,
    modelSha256: '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7',
    cameras: [
      {
        id: cameraIds[0],
        frames: [
          predictionFrame(cameraIds[0], timeline[0], 1, insideBox),
          predictionFrame(cameraIds[0], timeline[1], 1, insideBox),
          predictionFrame(cameraIds[0], timeline[2], 1, null, 'MISSING'),
          predictionFrame(cameraIds[0], timeline[3], 2, insideBox),
          predictionFrame(cameraIds[0], timeline[4], 2, insideBox),
          predictionFrame(cameraIds[0], timeline[5], 2, outsideCoverageBox),
          predictionFrame(cameraIds[0], timeline[6], 2, outsideMapBox),
          predictionFrame(cameraIds[0], timeline[7], 2, null, 'TERMINATED'),
        ],
      },
      {
        id: cameraIds[1],
        frames: timeline.map((frame, offset) => offset === 0
          ? predictionFrame(cameraIds[1], frame, 1, [18, 20, 22, 30])
          : offset === 1 ? predictionFrame(cameraIds[1], frame, 1, null, 'TERMINATED')
            : { ...frame, status: 'PROCESSED_EMPTY', detections: [], observations: [] }),
      },
    ],
  };
}

function model() {
  return buildSpatialModel({ scope, roomMap, cameraNodes, imageUrl: '/fixture/map.png' });
}

const windowSelection = { start: firstIndex, count: timeline.length };

function view(input = predictions(), spatialModel = model()) {
  return buildCITICView({ predictions: input, model: spatialModel, ...windowSelection });
}

test('CITIC replay preserves full mono boxes, source PTS and scoped projection flags', () => {
  const replay = view();
  assert.equal(replay.mode, 'RESEARCH');
  assert.equal(replay.dataMode, 'PREDICTED');
  assert.deepEqual(replay.timeline.frames, timeline.map(({ index, pts }) => ({ index, ticks: pts })));
  assert.deepEqual(replay.timeline.timebase, timebase);
  assert.equal(replay.timeline.syncStatus, 'UNVERIFIED');
  assert.equal(replay.scientific.localization, 'NOT_EVALUATED');
  assert.equal(replay.scientific.association, 'NOT_EVALUATED');
  assert.equal(replay.scope.classification, 'REAL_NON_RETAIL_RESEARCH');
  assert.deepEqual(replay.bounds, [0, 0, 30.6, 16.2]);
  assert.equal(replay.map.normalYAxis, false);
  assert.equal(replay.map.pixelsPerMetre, 25);

  const [seg, wide] = replay.cameras;
  assert.deepEqual([seg.width, seg.height, wide.width, wide.height], [720, 576, 1280, 720]);
  assert.equal(seg.frames[0].url, '/twin/citic-media/HallSeg/000500.jpg');
  assert.deepEqual(seg.frames[5].boxes[0].xyxy, [28, 8, 32, 15]);
  assert.deepEqual(seg.frames[6].boxes[0].xyxy, [398, 8, 402, 15]);
  assert.deepEqual(replay.tracks.map(({ id, cameraId }) => [id, cameraId]), [
    ['HallSeg:local-1', 'HallSeg'], ['HallWide:local-1', 'HallWide'],
  ]);
  const points = replay.tracks[0].points;
  assert.deepEqual(points[0].position, [1, 1.5, 0]);
  assert.equal(points[0].uncertainty, 'UNKNOWN');
  assert.equal(points[0].mappingStatus, 'VALID');
  assert.deepEqual([points[2].state, points[2].position, points[2].sourceDetectionRef], ['MISSING', null, null]);
  assert.equal(points[3].segment, 2);
  assert.deepEqual([points[5].position, points[5].mappingStatus], [null, 'OUTSIDE_PUBLISHER_COVERAGE']);
  assert.deepEqual([points[6].position, points[6].mappingStatus], [null, 'OUTSIDE_PUBLISHER_MAP']);
  assert.ok(points[5].sourceDetectionRef);
  assert.ok(points[6].sourceDetectionRef);
  assert.deepEqual([points[7].state, points[7].position], ['TERMINATED', null]);
  assert.deepEqual(replay.mappingCounts, {
    HallSeg: { accepted: 4, rejected: 2 },
    HallWide: { accepted: 1, rejected: 0 },
  });
});

test('CITIC occupancy, dwell and heat count only valid contiguous camera-local spans', () => {
  const { analytics } = view();
  const [seg, wide] = analytics.cameras;
  assert.deepEqual(seg.occupancy.map(x => x.count), [1, 1, 0, 1, 1, 0, 0, 0]);
  assert.deepEqual(wide.occupancy.map(x => x.count), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(seg.zoneVisits.map(v => [v.zoneId, v.startFrame, v.endFrame, v.observedSeconds, v.censored]), [
    ['HA', 500, 501, 0.04, true], ['HA', 503, 504, 0.04, true],
  ]);
  assert.equal(seg.observedSpansSeconds, 0.08);
  assert.equal(wide.observedSpansSeconds, 0);
  assert.deepEqual(seg.zoneTransitions, []);
  assert.deepEqual(analytics.heatmap.cameras[0].cells, [{ x: 1, y: 1.5, seconds: 0.08 }]);
  assert.deepEqual(analytics.heatmap.cameras[1].cells, []);
  assert.equal(analytics.uniqueCustomers.status, 'UNAVAILABLE');
  assert.equal(analytics.queue.status, 'UNAVAILABLE');
});

test('CITIC rejects wrong scope, time, lineage, identities and missing-position evidence', () => {
  const badCases = [
    ['wrong site', p => { p.source = 'perceive-site03'; }, /CITIC_PREDICTION_SCOPE/],
    ['evaluation mode', p => { p.dataMode = 'GROUND_TRUTH'; }, /CITIC_PREDICTION_SCOPE/],
    ['wrong timebase', p => { p.timebase = { numerator: 1, denominator: 25 }; }, /CITIC_PREDICTION_SCOPE/],
    ['wrong native pixel space', p => { p.coordinateFrame = 'STEREO_CROP'; }, /CITIC_PREDICTION_SCOPE/],
    ['wrong PTS', p => { p.cameras[1].frames[1].pts -= 512; }, /CITIC_FRAME_PTS/],
    ['wrong camera identity', p => { p.cameras[1].frames[0].observations[0].id = 'HallSeg:local-1'; }, /CITIC_OBSERVATION/],
    ['fake box lineage', p => { p.cameras[0].frames[0].observations[0].xyxy = [9, 8, 12, 15]; }, /CITIC_OBSERVATION_LINEAGE/],
    ['missing with box', p => { p.cameras[0].frames[2].observations[0].xyxy = [8, 8, 12, 15]; }, /CITIC_MISSING_POSITION/],
    ['gap with same segment', p => { p.cameras[0].frames[3].observations[0].segment = 1; }, /CITIC_CONTINUITY/],
  ];
  for (const [name, mutate, expected] of badCases) {
    const p = predictions();
    mutate(p);
    assert.throws(() => validateWorkerPredictions(p, windowSelection), expected, name);
  }
  assert.throws(() => view(predictions(), { ...model(), scope: { ...scope, siteId: 'Site03' } }), /CITIC_MODEL_SCOPE/);
});

test('CITIC replay validation rejects promoted accuracy and mapped points outside camera coverage', () => {
  const replay = view();
  replay.scientific.localization = 'VALIDATED';
  assert.throws(() => validateCITICView(replay), /CITIC_SCIENTIFIC_CLAIM/);
  replay.scientific.localization = 'NOT_EVALUATED';
  replay.tracks[0].points[0].position = [3, 1.5, 0];
  assert.throws(() => validateCITICView(replay), /CITIC_VIEW_POINT/);
});

test('CITIC prediction validation prevents annotations and identity metadata at every input level', () => {
  const injections = [
    ['worker envelope', p => p, 'groundTruth'],
    ['camera record', p => p.cameras[0], 'publisherIdentity'],
    ['frame record', p => p.cameras[0].frames[0], 'groundTruth'],
    ['detection record', p => p.cameras[0].frames[0].detections[0], 'phone'],
    ['track event', p => p.cameras[0].frames[0].observations[0], 'globalTrackId'],
    ['track event GT', p => p.cameras[0].frames[0].observations[0], 'groundTruthTrackId'],
  ];
  for (const [name, select, field] of injections) {
    const p = predictions();
    select(p)[field] = 'synthetic-qa-marker';
    assert.throws(() => validateWorkerPredictions(p, windowSelection), /CITIC_/u, name);
  }
});

test('CITIC product view rejects extra top-level data and nested private or annotation fields', () => {
  const unknown = view();
  unknown.unexpectedPayload = [];
  assert.throws(() => validateCITICView(unknown), /CITIC_VIEW_METADATA/u);
  for (const field of ['groundTruth', 'phone', 'username', 'ble', 'persistent_id', 'face_id', 'demographics']) {
    const replay = view();
    replay.sourceRefs.syntheticQA = { rows: [{ [field]: 'synthetic-qa-marker' }] };
    assert.throws(() => validateCITICView(replay), /CITIC_VIEW_METADATA/u, field);
  }
});

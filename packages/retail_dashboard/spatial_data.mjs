import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { authorizedFile, prepareReplay } from '../replay2d/index.mjs';

const CAMERAS = ['C0001055_v4', 'C0001056_v2'];
const SENSOR = 'sensor0';
const FRAME_COUNT = 100;
const WIDTH = 896;
const HEIGHT = 672;
const TIMEBASE = { numerator: 1, denominator: 15360 };
const CELL_SIZE = 1;
const SCENE = 'datasets/raw/perceive/calibration/scenes/site03_scene03.json';
const ACCOUNTING = 'reports/generated/person-detection/p1-10-postcommit-fe56124-detection/frame-accounting.jsonl';

function verify(condition, context) {
  if (!condition) throw new Error(`Site03 spatial evidence invalid: ${context}`);
}

function readVerified(root, relative, expected) {
  const bytes = readFileSync(authorizedFile(root, relative, 1024 * 1024));
  verify(createHash('sha256').update(bytes).digest('hex') === expected, 'pinned artifact digest');
  return bytes.toString('utf8');
}

const finiteTuple = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
const makeCameraMap = () => new Map(CAMERAS.map(camera => [camera, new Map()]));
const plainId = (prefix, number) => `${prefix}${String(number).padStart(2, '0')}`;

function validateTimestamp(timestamp) {
  verify(timestamp?.status === 'AVAILABLE' && timestamp.source === 'PRESENTATION_TIMESTAMP'
    && Number.isSafeInteger(timestamp.ticks) && timestamp.ticks >= 0
    && timestamp.timebase?.numerator === TIMEBASE.numerator
    && timestamp.timebase.denominator === TIMEBASE.denominator && timestamp.timebase.unit === 'second', 'timestamp');
  return timestamp.ticks;
}

function readFrames(root, timeline) {
  const accounting = readVerified(root, ACCOUNTING, '065a61edef9cd07f59aeb293fff8adade02228768438ddd8852689c62de56adc');
  const rows = accounting.trimEnd().split('\n').map(line => JSON.parse(line));
  verify(rows.length === CAMERAS.length * FRAME_COUNT && timeline.length === FRAME_COUNT, 'complete frame count');
  const byCamera = makeCameraMap();
  const detectionFrames = new Map();
  for (const row of rows) {
    const { camera_id: camera, sensor_id: sensor, source_frame_index: index, frame, detection_refs: refs } = row;
    const cameraFrames = byCamera.get(camera);
    verify(cameraFrames && sensor === SENSOR && frame.camera_id === camera && frame.sensor_id === sensor
      && Number.isInteger(index) && index >= 0 && index < FRAME_COUNT && timeline[index].frame === index
      && frame.source_frame_index === index && frame.video_asset_id === `video:${camera}` && !cameraFrames.has(index)
      && frame.synchronization_status === 'UNVERIFIED' && frame.image.width === WIDTH && frame.image.height === HEIGHT
      && frame.image.coordinate_space === 'SENSOR_REGION_DISTORTED_PIXELS', 'frame accounting scope');
    verify(Array.isArray(refs) && (refs.length ? row.status === 'PROCESSED_WITH_DETECTIONS' : row.status === 'PROCESSED_EMPTY'), 'frame processing status');
    cameraFrames.set(index, { index, ticks: validateTimestamp(frame.timestamp), status: row.status });
    for (const ref of refs) {
      verify(typeof ref === 'string' && !detectionFrames.has(ref), 'unique detection lineage');
      detectionFrames.set(ref, { camera, index });
    }
  }
  const frames = [...byCamera.get(CAMERAS[0]).values()].sort((a, b) => a.index - b.index);
  const otherFrames = byCamera.get(CAMERAS[1]);
  verify(frames.length === FRAME_COUNT && otherFrames.size === FRAME_COUNT && frames.every(({ index, ticks }) =>
    otherFrames.get(index)?.ticks === ticks && (index === 0 || ticks > frames[index - 1].ticks)), 'shared nominal timeline');
  return { frames: frames.map(({ index, ticks }) => ({ index, ticks })), byCamera, detectionFrames };
}

function readScene(root) {
  const scene = JSON.parse(readVerified(root, SCENE, '32a986770ecccca5e15225f62d52ce1b3ca21bbd592d2cb02a5c7deef5ec047b'));
  const bounds = scene['hist-aabb'];
  const keys = scene['bcam-keys'];
  const transforms = scene['bcam-transforms'];
  verify(scene['scene-key'] === 'site03_scene03_v1' && scene['store-id'] === 0 && scene['cad-model-key'] === ''
    && finiteTuple(bounds, 4) && bounds[0] < bounds[2] && bounds[1] < bounds[3]
    && Array.isArray(keys) && Array.isArray(transforms) && keys.length === transforms.length
    && new Set(keys).size === keys.length, 'scene calibration scope');
  const positions = CAMERAS.map(camera => transforms[keys.indexOf(camera)]?.translation);
  verify(positions.every(position => finiteTuple(position, 3)), 'camera origins');
  return { bounds, positions };
}

function trajectories(rows, frames) {
  const records = new Map();
  const ordered = [...rows].sort((a, b) => a.camera.localeCompare(b.camera) || a.frame - b.frame || a.id.localeCompare(b.id));
  for (const row of ordered) {
    verify(CAMERAS.includes(row.camera) && row.sensor === SENSOR && typeof row.id === 'string'
      && typeof row.segment === 'string' && frames[row.frame]?.ticks === validateTimestamp(row.timestamp), 'trajectory scope');
    if (!records.has(row.id)) {
      records.set(row.id, { id: plainId('T', records.size + 1), cameraId: row.camera, points: [], segments: new Map() });
    }
    const track = records.get(row.id);
    verify(track.cameraId === row.camera && (track.points.at(-1)?.frame ?? -1) < row.frame, 'camera-local trajectory ordering');
    if (!track.segments.has(row.segment)) track.segments.set(row.segment, plainId('S', track.segments.size + 1));
    const observed = row.observation_state === 'OBSERVED' && row.lifecycle_state !== 'TERMINATED';
    verify(observed ? finiteTuple(row.position, 3) : row.position === null && row.observation_state === 'MISSING', 'trajectory position state');
    track.points.push({ frame: row.frame, position: observed ? row.position : null,
      segment: track.segments.get(row.segment), state: observed ? 'OBSERVED' : row.lifecycle_state === 'TERMINATED' ? 'TERMINATED' : 'MISSING',
      uncertainty: 'UNKNOWN' });
  }
  return { tracks: [...records.values()].map(({ id, cameraId, points }) => ({ id, cameraId, points })),
    bySourceId: records };
}

function detectionBoxes(predicted, detectionFrames, bySourceId) {
  const boxes = makeCameraMap();
  const observedTracks = new Map();
  for (const track of predicted.tracks) {
    if (track.observation_status !== 'OBSERVED' || !track.detection_ref) continue;
    const frame = detectionFrames.get(track.detection_ref);
    verify(frame?.camera === track.camera && frame.index === track.frame && track.sensor === SENSOR
      && !observedTracks.has(track.detection_ref), 'detection track lineage');
    const linked = bySourceId.get(track.global_id);
    verify(!linked || linked.cameraId === track.camera, 'detection trajectory camera');
    observedTracks.set(track.detection_ref, linked?.id ?? null);
  }
  const sharedRefs = new Set();
  for (const detection of predicted.detections) {
    const frame = detectionFrames.get(detection.id);
    const box = detection.box;
    const xyxy = box?.values;
    verify(frame?.camera === detection.camera && frame.index === detection.frame && detection.sensor === SENSOR
      && !sharedRefs.has(detection.id) && box.format === 'XYXY' && box.coordinate_space === 'SENSOR_REGION_DISTORTED_PIXELS'
      && box.image_width === WIDTH && box.image_height === HEIGHT && finiteTuple(xyxy, 4)
      && xyxy[0] >= 0 && xyxy[1] >= 0 && xyxy[0] < xyxy[2] && xyxy[1] < xyxy[3]
      && xyxy[2] <= WIDTH && xyxy[3] <= HEIGHT, 'detection box');
    sharedRefs.add(detection.id);
    const camera = boxes.get(detection.camera);
    if (!camera.has(detection.frame)) camera.set(detection.frame, []);
    camera.get(detection.frame).push({ trackId: observedTracks.get(detection.id) ?? null, xyxy });
  }
  verify(sharedRefs.size === detectionFrames.size, 'complete boxed detection lineage');
  return boxes;
}

function trackHeatmap(tracks, frames) {
  const cameras = makeCameraMap();
  for (const { cameraId, points } of tracks) {
    const cells = cameras.get(cameraId);
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      if (!start.position || !end.position || end.frame !== start.frame + 1 || end.segment !== start.segment) continue;
      const ticks = frames[end.frame].ticks - frames[start.frame].ticks;
      if (ticks <= 0) continue;
      const [x, y] = start.position.slice(0, 2).map(value => Math.floor(value / CELL_SIZE) * CELL_SIZE);
      const key = `${x}:${y}`;
      if (!cells.has(key)) cells.set(key, { x, y, seconds: 0 });
      cells.get(key).seconds += ticks * TIMEBASE.numerator / TIMEBASE.denominator;
    }
  }
  return { cellSize: CELL_SIZE, cameras: [...cameras].map(([id, cells]) => ({ id,
    cells: [...cells.values()].sort((a, b) => a.y - b.y || a.x - b.x) })) };
}

export function loadSite03Spatial(repoRoot) {
  const replay = prepareReplay(repoRoot);
  const predicted = replay.modes.PREDICTED;
  const { site_id: siteId, scene_id: sceneId, session_id: sessionId } = predicted.scope;
  verify(siteId === 'site03' && sceneId === 'site03_scene03' && sessionId === '007_site03_sparse_tracks'
    && replay.physical_synchronization_status === 'UNVERIFIED' && replay.scientific_accuracy_status === 'NOT_EVALUATED'
    && replay.coordinate_frame === 'dataset_world' && replay.unit === 'metre', 'canonical replay scope');
  const { frames, byCamera, detectionFrames } = readFrames(repoRoot, predicted.timeline);
  const { bounds, positions } = readScene(repoRoot);
  const { tracks, bySourceId } = trajectories(predicted.points, frames);
  const boxes = detectionBoxes(predicted, detectionFrames, bySourceId);
  const cameras = CAMERAS.map((id, cameraIndex) => ({ id, sensor: SENSOR, position: positions[cameraIndex], width: WIDTH, height: HEIGHT,
    frames: frames.map(({ index }) => ({ index, status: byCamera.get(id).get(index).status,
      url: `/replay/frames/${id}/frame-${String(index + 1).padStart(6, '0')}.jpg`,
      boxes: boxes.get(id).get(index) ?? [] })) }));
  return { schemaVersion: 1, status: 'AVAILABLE',
    scope: { classification: 'REAL_RETAIL_RESEARCH', siteId, sceneId, sessionId, layoutStatus: 'NO_SITE_CAD' },
    bounds, units: replay.unit, timeline: { frames, timebase: { ...TIMEBASE }, syncStatus: replay.physical_synchronization_status },
    cameras, tracks, heatmap: trackHeatmap(tracks, frames),
    evidence: { acceptedLinks: predicted.summary.accepted_cross_camera_links, ambiguousCandidates: predicted.summary.ambiguous_candidates,
      scientificAccuracy: replay.scientific_accuracy_status } };
}

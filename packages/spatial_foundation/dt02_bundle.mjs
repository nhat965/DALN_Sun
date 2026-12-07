
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorizedFile } from '../replay2d/index.mjs';
import { digest, MODEL_SHA } from './bundle.mjs';
import { analyzeDT02, dt02Bounds, dt02FrameCount, dt02InBounds, dt02Scope,
  dt02Ticks, dt02Timebase, finiteTuple, validateDT02Geometry } from './dt02_analysis.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../datasets/manifests/perceive-site03-scenario007.json', import.meta.url), 'utf8'));
const calibrationSha = '763b5aee87eb3fa7a5cf7eef717c76b5b971c51de317e74f449bb014acee5b26';
const cameras = ['C0001056_v2','C0001055_v4','C0001029_v2','C0001020_v1','C0001025_v1','C0001053_v5'];
const geometryName = 'spatial-model.json';
const sealName = 'dt02-bundle.json';
const calibrationName = 'site03-calibration-contract.json';
export const dt02DataPath = '/twin/dt02.json';
export const dt02Mode = 'PTS_ALIGNED_FILE_REPLAY';
export const dt02SourceRoot = fileURLToPath(new URL('../../', import.meta.url));

const checked = (ok, message) => { if (!ok) throw new TypeError(message); };
const parse = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/u, ''));
const pin = bytes => ({ bytes: bytes.length, sha256: digest(bytes) });
const read = (root, name, cap) => readFileSync(authorizedFile(root, name, cap));
const same = (a,b) => a?.bytes === b.bytes && a.sha256 === b.sha256;

function readInputs(root) {
  const geometry = read(root, geometryName, 512 * 1024);
  const calibration = read(root, calibrationName, 128 * 1024);
  checked(digest(calibration) === calibrationSha, 'DT02_CALIBRATION_CONTRACT_PIN');
  return { geometry, calibration };
}

function readCamera(root, id) {
  return { replay: read(root, 'replays/' + id + '.json', 2 * 1024 * 1024),
    video: read(root, 'replays/' + id + '.mp4', 20 * 1024 * 1024) };
}

function checkReplay(replay, id, videoPin, contract) {
  const evidence = replay.evidence;
  const raw = manifest.cameras.find(camera => camera.id === id);
  const calibration = contract.calibrations.find(camera => camera.camera_id === id);
  checked(replay.schemaVersion === 1 && replay.mode === dt02Mode && replay.cameraId === id && replay.sensorId === 'sensor0' &&
    replay.width === 896 && replay.height === 672 && replay.sourceRevision === manifest.dataset_revision &&
    replay.clipFilename === id + '.mp4' && replay.frames?.length === dt02FrameCount &&
    replay.nativeTimebase?.numerator === dt02Timebase.numerator && replay.nativeTimebase?.denominator === dt02Timebase.denominator &&
    Object.entries(dt02Scope).every(([key, value]) => replay[key] === value), 'DT02_REPLAY_SCOPE');
  checked(evidence?.actualInference === true && evidence.modelSha256 === MODEL_SHA &&
    evidence.physicalSynchronization === 'UNVERIFIED' && evidence.sourceProvenance === 'real' &&
    evidence.predictionsProvenance === 'reconstructed' && evidence.sourceVideoSha256 === raw.sha256 &&
    evidence.calibrationSha256 === calibration.sha256 && evidence.sceneCalibrationSha256 === contract.scene.sha256 &&
    evidence.clipSha256 === videoPin.sha256 && evidence.clipBytes === videoPin.bytes, 'DT02_REPLAY_PIN');
  let processed = 0;
  let count = 0;
  for (const [index, frame] of replay.frames.entries()) {
    checked(frame.index === index && frame.pts === index * dt02Ticks && frame.playbackPts === frame.pts &&
      Number.isFinite(frame.playbackSeconds) && Math.abs(frame.playbackSeconds - index / 15) < 1e-6 &&
      typeof frame.processed === 'boolean' && Array.isArray(frame.boxes) && frame.boxes.length <= 300 &&
      (frame.processed || (frame.boxes.length === 0 && frame.invalidReason === 'VISUALLY_UNQUALIFIED_SOURCE_FRAME')), 'DT02_NATIVE_FRAME');
    processed += Number(frame.processed);
    count += frame.boxes.length;
    const ids = new Set();
    for (const { xyxy, score, floorPoint, localId } of frame.boxes) {
      checked(finiteTuple(xyxy, 4) && xyxy[0] >= 0 && xyxy[1] >= 0 && xyxy[2] <= replay.width &&
        xyxy[3] <= replay.height && xyxy[0] < xyxy[2] && xyxy[1] < xyxy[3] &&
        Number.isFinite(score) && score >= 0 && score <= 1, 'DT02_BOX');
      if (localId !== null) {
        checked(typeof localId === 'string' && localId.startsWith(id + ':sensor0:') &&
          !ids.has(localId), 'DT02_CAMERA_LOCAL_ID');
        ids.add(localId);
      }
      checked(floorPoint === null || (localId !== null && finiteTuple(floorPoint, 3) &&
        Math.abs(floorPoint[2]) <= 1e-9 && dt02InBounds(floorPoint)), 'DT02_GROUND_POINT');
    }
  }
  checked(processed === evidence.processedFrames && count === evidence.detectionCount, 'DT02_FRAME_ACCOUNTING');
}

export function checkDT02Video(probe) {
  const [track] = probe.streams ?? [];
  checked(probe.streams?.length === 1 && track.codec_type === 'video' && track.codec_name === 'h264' &&
    track.width === 896 && track.height === 672 && track.time_base === '1/15360' && track.avg_frame_rate === '15/1' &&
    probe.frames?.length === dt02FrameCount && probe.frames.every((frame,index) => frame.pts === index * dt02Ticks),
  'DT02_CLIP_TIMEBASE');
}

export function sealDT02Bundle(root, probeVideo) {
  const inputs = readInputs(root);
  validateDT02Geometry(parse(inputs.geometry));
  const contract = parse(inputs.calibration);
  const entries = {};
  for (const id of cameras) {
    if (!existsSync(path.join(root, 'replays', id + '.json'))) continue;
    const source = readCamera(root, id);
    const videoPin = pin(source.video);
    checkReplay(parse(source.replay), id, videoPin, contract);
    checkDT02Video(probeVideo(authorizedFile(root, 'replays/' + id + '.mp4', 20 * 1024 * 1024)));
    checked(digest(read(root, 'replays/' + id + '.mp4', 20 * 1024 * 1024)) === videoPin.sha256, 'DT02_CLIP_CHANGED');
    entries[id] = { replay: pin(source.replay), video: videoPin };
  }
  checked(Object.keys(entries).length >= 2, 'DT02_TWO_SOURCES_REQUIRED');
  const seal = { schemaVersion: 1, mode: dt02Mode, scope: dt02Scope, frameCount: dt02FrameCount,
    geometry: pin(inputs.geometry), calibration: pin(inputs.calibration), cameras: entries };
  writeFileSync(path.join(root, sealName), JSON.stringify(seal, null, 2) + '\n', { flag: 'wx' });
  return seal;
}

export function loadDT02Bundle(root, policy) {
  const seal = parse(read(root, sealName, 16 * 1024));
  const inputs = readInputs(root);
  checked(seal.schemaVersion === 1 && seal.mode === dt02Mode && seal.frameCount === dt02FrameCount &&
    Object.entries(dt02Scope).every(([key, value]) => seal.scope?.[key] === value) &&
    same(seal.geometry, pin(inputs.geometry)) && same(seal.calibration, pin(inputs.calibration)), 'DT02_SEAL_INTEGRITY');
  const geometry = validateDT02Geometry(parse(inputs.geometry));
  const contract = parse(inputs.calibration);
  const indexed = new Map();
  for (const id of cameras) {
    const entry = seal.cameras?.[id];
    if (!entry) continue;
    const bytes = readCamera(root, id);
    const videoPin = pin(bytes.video);
    checked(same(entry.replay, pin(bytes.replay)) && same(entry.video, videoPin), 'DT02_CAMERA_INTEGRITY');
    const replay = parse(bytes.replay);
    checkReplay(replay, id, videoPin, contract);
    const videoUrl = '/twin/dt02-video/' + id + '.mp4';
    const replayUrl = '/twin/dt02-replay/' + id + '.json';
    const analysis = analyzeDT02(replay, geometry, policy);
    indexed.set(id, { info: { id, sensorId: replay.sensorId, width: replay.width, height: replay.height,
      frameCount: dt02FrameCount, videoUrl, replayUrl },
    replay: { ...replay, videoUrl }, analysis, video: bytes.video });
  }
  checked(indexed.size >= 2, 'DT02_TWO_SOURCES_REQUIRED');
  return { indexed, calibration: contract, view: { status: 'AVAILABLE', mode: dt02Mode,
    physicalSynchronization: 'UNVERIFIED', identityFusion: 'NOT_QUALIFIED', bounds: dt02Bounds,
    geometry, cameras: [...indexed.values()].map(entry => entry.info) } };
}

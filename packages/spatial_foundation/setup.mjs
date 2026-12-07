import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { authorizedFile } from '../replay2d/index.mjs';
import { buildSpatialModel, containsPoint } from './geometry.mjs';
import { SCOPE } from './bundle.mjs';

const POLICY = 'configs/sources/citic-capture3-1.0.0.json';
const POLICY_HASH = 'edca71562bad07a40e61a8f043dd7cd69597338f320be10403b583705cb034f1';
const RAW = 'datasets/raw/citic-mtmc/' + SCOPE.revision;
const OUTPUT_PARENT = 'reports/generated';
const OUTPUT_DIR = 'citic-spatial-setup';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const require = (condition, code) => { if (!condition) throw new Error(code); };

function pinnedRead(root, file, bytes, hash) {
  const value = readFileSync(authorizedFile(root, file, bytes));
  require(value.length <= bytes && sha256(value) === hash, 'CITIC_SETUP_SOURCE_HASH');
  return value;
}

export function readCITICSource(repoRoot, assetRoot = repoRoot) {
  const policy = JSON.parse(pinnedRead(repoRoot, POLICY, 8 * 1024, POLICY_HASH));
  require(policy.datasetRoot === RAW && policy.revision === SCOPE.revision &&
    policy.classification === 'REAL_NON_RETAIL' && policy.capture === SCOPE.sessionId, 'CITIC_SETUP_SCOPE');
  function read(id) {
    const asset = policy.assets.find(row => row.id === id);
    require(asset, 'CITIC_SETUP_UNKNOWN_ASSET');
    const relativePath = RAW + '/' + asset.path;
    const bytes = pinnedRead(assetRoot, relativePath, asset.bytes, asset.sha256);
    return { bytes, ref: { relativePath, sha256: asset.sha256, bytes: asset.bytes, provenance: asset.provenance } };
  }
  return { policy, read };
}

export function validateCITICSetup(repoRoot, assetRoot = repoRoot) {
  const { policy, read } = readCITICSource(repoRoot, assetRoot);
  const layout = read('layout:rooms');
  const raster = read('layout:raster');
  const ids = ['HallSeg', 'HallWide'];
  const calibrations = ids.map(id => read('calibration:' + id));
  const sourceRefs = { roomMap: layout.ref, raster: raster.ref, calibrations: calibrations.map(value => value.ref) };
  const model = buildSpatialModel({
    scope: SCOPE, sourceRefs, roomMap: JSON.parse(layout.bytes),
    cameraNodes: calibrations.map(value => JSON.parse(value.bytes)),
  });
  require(raster.bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    raster.bytes.readUInt32BE(16) === model.map.imageWidth &&
    raster.bytes.readUInt32BE(20) === model.map.imageHeight, 'CITIC_SETUP_RASTER_GEOMETRY');
  const hall = model.map.rooms.find(room => room.id === SCOPE.sceneId);
  require(model.cameras.every(camera => containsPoint(camera.position.slice(0, 2), hall.polygon)),
    'CITIC_SETUP_CAMERA_ROOM_MISMATCH');
  const videos = ids.map(id => ({ cameraId: id, source: read('video:' + id).ref }));
  const [left, top, right, bottom] = model.map.boundsMetres;
  return {
    schemaVersion: 1, setupKind: 'CITIC_CAPTURE3_OFFLINE_RESEARCH',
    status: 'DRAFT_VALIDATED_RESEARCH_ONLY', deploymentReadiness: 'NOT_READY',
    mode: 'RESEARCH', classification: 'REAL_NON_RETAIL', scope: model.scope,
    layout: {
      supportedFormat: 'PINNED_CITIC_ROOM_MAP_JSON_WITH_MATCHING_PUBLISHER_PNG',
      widthMetres: right - left, heightMetres: bottom - top, boundsMetres: model.map.boundsMetres,
      mapPixelsPerMetre: model.map.pixelsPerMetre, groundPlaneZ: model.registration.groundPlaneZ,
      groundPlaneMeaning: model.registration.groundPlaneMeaning,
      roomZones: model.map.rooms, businessZones: [], businessZoneStatus: 'NOT_CONFIGURED_NON_RETAIL',
      entryPoints: model.map.entryPoints, exitPoints: model.map.exitPoints,
    },
    cameras: model.cameras,
    recordings: {
      adapter: 'PINNED_OFFLINE_MONO_MP4', fps: 25,
      metadataTimebase: { numerator: 1, denominator: 12800, ticksPerFrame: 512 },
      encodedFrameCount: 4094, operationalFrameWindow: [0, 750], windowEndExclusive: true,
      timelineStatus: 'PUBLISHER_VIDEO_LOCAL_PTS_PREVIOUSLY_VERIFIED', videos,
    },
    provenance: { sources: sourceRefs, rawLicense: policy.dataLicense, datasetDoi: policy.datasetDoi },
    checks: {
      pinnedSourceBytes: 'PASS', sameSiteGeometry: 'PASS', offlineAdapterConfiguration: 'PASS',
      physicalSynchronization: 'UNVERIFIED', physicalAccuracy: 'NOT_EVALUATED',
      privacyReview: 'REQUIRED_BEFORE_DEPLOYMENT', realRetailPilot: 'NOT_CONNECTED',
    },
  };
}

export function parseSetupArguments(args) {
  if (args.length === 0) return {};
  require(args.length === 2 && args[0] === '--export-draft' && typeof args[1] === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,63}$/u.test(args[1]),
    'Usage: validate_spatial_setup.mjs [--export-draft <new-lowercase-run-name>]');
  return { exportName: args[1] };
}

export function exportCITICSetup(repoRoot, draft, name) {
  parseSetupArguments(['--export-draft', name]);
  const root = realpathSync.native(repoRoot);
  let parent = root;
  for (const part of [...OUTPUT_PARENT.split('/'), OUTPUT_DIR]) {
    parent = path.join(parent, part);
    try { mkdirSync(parent); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    require(lstatSync(parent).isDirectory() && realpathSync.native(parent) === parent,
      'CITIC_SETUP_OUTPUT_PATH_UNAUTHORIZED');
  }
  const target = path.join(parent, name + '.json');
  const partial = path.join(parent, randomUUID() + '.part');
  writeFileSync(partial, JSON.stringify(draft, null, 2) + '\n', { flag: 'wx' });
  try {
    require(realpathSync.native(parent) === parent, 'CITIC_SETUP_OUTPUT_PATH_UNAUTHORIZED');
    linkSync(partial, target);
  } finally {
    unlinkSync(partial);
  }
  return OUTPUT_PARENT + '/' + OUTPUT_DIR + '/' + name + '.json';
}

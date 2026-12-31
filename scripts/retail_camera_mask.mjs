// Independent camera diagnostic. Neither the inputs nor outputs enter retail decisions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { authorizedFile } from '../packages/replay2d/index.mjs';
import { loadDT02Bundle } from '../packages/spatial_foundation/dt02_bundle.mjs';
import { dt02FrameCount, dt02Bounds, dt02Scope } from '../packages/spatial_foundation/dt02_analysis.mjs';
import { containsPoint } from '../packages/spatial_foundation/geometry.mjs';

const config = JSON.parse(readFileSync(new URL('../configs/research/site03-replay-continuity-1.json', import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sealSha = 'a973db9e992f085b2c4eb6efdb980c42e3a21256b5493aa13faf20eb983b1f61';
const [left, top, right, bottom] = dt02Bounds;
const cellSide = 0.5;
const cols = (right - left) / cellSide;
const size = cols * (bottom - top) / cellSide;
function cell([x, y]) {
  const i = Math.min(cols - 1, Math.floor((x-left)/cellSide));
  const j = Math.min(size/cols - 1, Math.floor((y-top)/cellSide));
  assert.ok(i >= 0 && j >= 0 && i < cols && j < size/cols);
  return j*cols+i;
}

// One bit per camera, never per object. The denominator stays the same for every
// mask. Center projectability cannot establish an unobstructed physical view.
export function frameCoverage(frameCount, views, centers, regionIds) {
  assert.ok(views.length >= 2 && views.length <= 6 && Number.isInteger(frameCount) && frameCount > 0);
  assert.equal(new Set(views.map(v => v.camera)).size, views.length);
  const full = (1 << views.length) - 1;
  const signal = new Uint8Array(frameCount * centers.length);
  const observed = new Uint8Array(signal.length);
  const domain = new Uint8Array(centers.length);
  const regions = new Uint8Array(frameCount * regionIds.length);
  const rows = views.map(({ camera, canSee, frames }, i) => {
    assert.equal(frames.length, frameCount);
    const flag = 1 << i;
    let points = 0, outsideCenterSupport = 0, validFrames = 0, withoutPoint = 0;
    const reachable = centers.map((k, j) => {
      if (!canSee.has(k)) return false;
      domain[j] |= flag;
      return true;
    });
    frames.forEach(({ processed, boxes }, h) => {
      assert.ok(processed || boxes.length === 0);
      if (!processed) return;
      validFrames++;
      const first = points;
      for (let j = 0; j < reachable.length; j++) if (reachable[j]) signal[h*centers.length + j] |= flag;
      for (const { floorPoint } of boxes) {
        if (!floorPoint) continue;
        points++;
        const index = centers.indexOf(cell(floorPoint));
        if (index === -1 || !reachable[index]) outsideCenterSupport++;
        else observed[h*centers.length + index] |= flag;
        for (let j = 0; j < regionIds.length; j++) {
          if (containsPoint(floorPoint.slice(0, 2), regionIds[j].coordinates)) regions[h*regionIds.length+j] |= flag;
        }
      }
      if (first === points) withoutPoint++;
    });
    return { camera, points, validFrames, withoutPoint, withoutSignal: frameCount - validFrames, outsideCenterSupport };
  });
  const masks = [];
  for (let i = -1; i < views.length; i++) {
    const keep = i === -1 ? full : full ^ (1 << i);
    let noSignal = 0, noPoint = 0, detected = 0, lostSignal = 0, lostWithSignal = 0, multi = 0;
    for (let j = 0; j < signal.length; j++) {
      if (!domain[j % centers.length]) continue;
      const n = signal[j] & keep;
      if (!n) noSignal++;
      else if (!(observed[j] & keep)) noPoint++;
      else detected++;
      if (n & (n-1)) multi++;
      if (observed[j] && !(observed[j] & keep)) {
        if (n) lostWithSignal++;
        else lostSignal++;
      }
    }
    const remaining = rows.filter((_, j) => j !== i);
    const projectable = domain.filter(v => v & keep).length;
    const total = domain.filter(Boolean).length * frameCount;
    assert.equal(noSignal + noPoint + detected, total);
    if (masks.length) assert.equal(detected + lostSignal + lostWithSignal, masks[0].cellFramesWithPoint);
    masks.push({ excluded: i === -1 ? null : views[i].camera,
      projectedBoxes: remaining.reduce((n, r) => n + r.points, 0), projectableCenters: projectable,
      cellFrames: total, cellFramesWithPoint: detected, cellFramesNoSignal: noSignal,
      cellFramesSignalNoPoint: noPoint, cellFramesTwoOrMoreSignals: multi,
      lostPointNoSignal: lostSignal, lostPointWithOtherSignal: lostWithSignal,
      regionsWithPointByFrame: regions.filter(v => v & keep).length,
      framesWithPointByRegion: Object.fromEntries(regionIds.map(({ id }, j) =>
        [id, regions.filter((v, idx) => idx % regionIds.length === j && (v & keep)).length])) });
  }
  return { cameras: rows, masks };
}

function reference(bundle, projections) {
  const { geometry } = bundle.view;
  assert.equal(bundle.indexed.size, 6);
  assert.equal(bundle.view.physicalSynchronization, 'UNVERIFIED');
  assert.equal(geometry.coverage.cellSize, cellSide);
  assert.equal(geometry.coverage.meaning, 'PUBLISHER_Z0_CENTER_PIXEL_PROJECTABLE_OCCLUSION_UNKNOWN');
  assert.equal(bundle.calibration.scene.sha256, config.sceneSha256);
  assert.equal(bundle.calibration.dataset.session_id, dt02Scope.sessionId);
  const regions = geometry.objects.filter(o => o.type === 'walkable_region' && o.analysisQualified);
  assert.ok(regions.length > 0 && regions.every(o => o.geometryStatus === 'RECONSTRUCTED'));
  const views = config.order.map((camera, i) => {
    const entry = bundle.indexed.get(camera);
    const { replay, analysis } = entry;
    assert.equal(replay.sensorId, 'sensor0');
    assert.equal(replay.evidence.calibrationSha256, config.calibration[i]);
    const centers = geometry.coverage.byCamera[camera].map(cell).sort((a,b) => a-b);
    assert.deepEqual(centers, projections[camera], 'P0-08/DT-02 grid mismatch for ' + camera);
    return { camera, frames: replay.frames, canSee: new Set(centers), projection: analysis.placement.projected };
  });
  const result = frameCoverage(dt02FrameCount, views, Array.from({ length: size }, (_, i) => i), regions);
  assert.deepEqual(result.cameras.map(r => r.points), views.map(v => v.projection));
  return { session: dt02Scope.sessionId, sealSha256: sealSha, geometryRevision: geometry.geometryRevision,
    reconstructedFloorRegions: regions.map(z => z.id), ...result };
}

function run() {
  const { values } = parseArgs({ options: { existing: { type: 'string' }, bundle: { type: 'string' },
    stage: { type: 'string', default: 'D:/SmartStore_Datasets/Perceive-Site03' } } });
  assert.ok(values.bundle && values.existing, 'Pass --existing <public perceive root> --bundle <sealed semantic DT-02>');
  const bundlePath = path.resolve(values.bundle);
  assert.equal(sha(readFileSync(authorizedFile(bundlePath, 'dt02-bundle.json', 16_384))), sealSha);
  const bundle = loadDT02Bundle(bundlePath);
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const python = path.join(cwd, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const end = Date.parse(process.env.RETAIL_JOB_END ?? new Date(Date.now()+240000).toISOString());
  const signal = [];
  let measured;
  for (const role of ['reference', 'secondary']) {
    const left = Math.trunc(end - Date.now() - 5000);
    assert.ok(left > 0);
    const child = spawnSync(python, ['-B', '-m', 'scripts.site03_projection_signal',
      '--existing', path.resolve(values.existing), '--stage', path.resolve(values.stage), '--role', role],
    { timeout: Math.min(105000, left), encoding: 'utf8', cwd, windowsHide: true, stdio: ['ignore','pipe','inherit'] });
    assert.equal(child.status, 0, child.error?.message ?? 'Public Site03 support check failed');
    const { cells, ...summary } = JSON.parse(child.stdout);
    assert.equal(summary.session, config[role]);
    assert.equal(summary.manifestSha256, config[role + 'Manifest']);
    if (role === 'reference') measured = reference(bundle, cells);
    signal.push({ ...summary, projectionSha256: sha(JSON.stringify(cells)) });
  }
  console.log(JSON.stringify({ schemaVersion: 'site03.mask.v1', revision: config.revision, source: config.source,
    credit: 'PRCV Labs, Perceive / Aaron Michaux', license: config.license, use: config.use,
    evidence: 'REAL_PRIVACY_PROCESSED_VIDEO', mode: 'RESEARCH_ONLY', physicalSynchronization: 'UNVERIFIED',
    geometry: 'RECONSTRUCTED', physicalAccuracy: 'NOT_EVALUATED', signal, dt02: measured }, null, 2));
}
if (import.meta.main) run();

import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';

const [base, canonical, output] = process.argv.slice(2);
const id = 'studio-file-fixture';
const cameraId = 'fixture-camera';
const mediaSource = path.join(canonical, 'reports/generated/dt-01/2026-12-08-site03');
const endpoint = (route, query) => new URL(route + '?' + new URLSearchParams(query), base);

async function upload(kind, file, contentType) {
  const name = path.basename(file);
  const response = await fetch(endpoint('/studio/asset', { storeId: id, cameraId, kind, name }),
    { method: 'POST', body: readFileSync(file), headers: { 'Content-Type': contentType } });
  const row = await response.json();
  assert.equal(response.status, 201, JSON.stringify(row));
  return row;
}
const reference = await upload('reference', path.join(mediaSource,
  'camera-frames/C0001056_v2-sensor0-f000045.png'), 'image/png');
const video = await upload('video', path.join(mediaSource, 'site03-C0001056_v2-sensor0.mp4'), 'video/mp4');
const previous = await fetch(endpoint('/studio/stores', { storeId: id }));
const revision = previous.ok ? (await previous.json()).revision : 0;
const rows = [[30,30],[860,38],[860,645],[38,638],[431,45],[501,625],[176,241],[731,486]];
const landmarks = rows.map((image, i) => ({
  id: 'fixture-gcp-' + i, image, world: image.map(px => px / 100), split: i < 6 ? 'construction' : 'holdout',
}));
const request = {
  schemaVersion: 1, id, revision, name: 'Site03 · kiểm kỹ thuật với mặt phẳng mô phỏng',
  provenance: 'synthetic', workflow: 'measured',
  coordinateSystem: { unit: 'metre', floorZ: 0, frame: 'store-local-xy' },
  design: { bounds: [0,0,8.96,6.72], objects: [{ id: 'fixture-floor', label: 'Mặt phẳng kiểm thử mô phỏng',
    type: 'floor_surface', coordinates: [[0,0],[8.96,0],[8.96,6.72],[0,6.72]], heightMetres: 0,
    geometryStatus: 'APPROXIMATE' }] },
  cameras: [{ id: cameraId, sourceType: 'local-file', width: 896, height: 672, fps: 15,
    coverageNotes: 'Video thật thuộc Site03. Hiệu chuẩn kiểm thử mô phỏng 0,01 m mỗi pixel. Không phải phép đo không gian vật lý.',
    reference, video, calibration: { width: 896, height: 672, referenceSha256: reference.sha256,
      videoSha256: video.sha256, landmarks } }],
};
const save = await fetch(new URL('/studio/stores',base), { method: 'PUT',
  headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request) });
const store = await save.json();
assert.equal(save.status,200,JSON.stringify(store));
const result = await fetch(endpoint('/studio/inference', { storeId: id, cameraId, revision:store.revision, maxFrames:60 }),
  { method:'POST' });
assert.equal(result.status,200,await result.clone().text());
const events = (await result.text()).trim().split('\n').map(line => JSON.parse(line)).map(({jpegBase64,...row})=>row);
const start = events[0];
const end = events.at(-1);
assert.equal(start.firstPts, 0);
assert.equal(start.projectionStatus, 'CALIBRATED');
assert.equal(end.frames, 60);
assert.ok(end.projected > 0 && end.heatmap.seconds > 0);
const timeline = events.slice(1,-1);
for (const [i, row] of timeline.entries()) {
  assert.equal(row.pts, i*1024);
  assert.equal(row.timestampSeconds,i/15);
  assert.equal(row.runId,start.runId);
  for (const box of row.boxes) {
    if (!box.floorPoint) continue;
    const [x,y,z] = box.floorPoint;
    assert.ok(Math.abs(x - box.footpoint[0]/100) < 1e-8);
    assert.ok(Math.abs(y - box.footpoint[1]/100) < 1e-8);
    assert.equal(z,0);
  }
}
writeFileSync(output, JSON.stringify({sourceClass:'real_publisher_video', calibrationClass:'synthetic_affine_test_fixture',
  physicalAccuracy:'NOT_EVALUATED', store, events},null,2)+'\n');
console.log(JSON.stringify({id,cameraId,revision:store.revision,sourceSha256:video.sha256,
  referenceSha256:reference.sha256, end},null,2));

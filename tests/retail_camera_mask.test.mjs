import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { frameCoverage } from '../scripts/retail_camera_mask.mjs';

test('camera loss, a present signal without a projected point, and unknown coverage stay separate', () => {
  const point = { processed: true, boxes: [{ floorPoint: [-5.9,-2.9,0] }] };
  const quiet = { processed: true, boxes: [] };
  const invalid = { processed: false, boxes: [] };
  const a = { camera: 'a', canSee: new Set([0,1]), frames: [point,point,invalid] };
  const b = { camera: 'b', canSee: new Set([0]), frames: [quiet,invalid,quiet] };
  const { cameras, masks: [all, left, right] } = frameCoverage(3, [a,b], [0,1,2], []);
  assert.equal(cameras[1].withoutPoint, 2);
  assert.equal(cameras[1].withoutSignal, 1);
  assert.equal(all.cellFrames, 6);
  assert.equal(all.cellFramesWithPoint, 2);
  assert.equal(left.projectableCenters, 1);
  assert.equal(left.cellFramesNoSignal, 4);
  assert.equal(left.cellFramesSignalNoPoint, 2);
  assert.equal(left.lostPointNoSignal, 1);
  assert.equal(left.lostPointWithOtherSignal, 1);
  assert.equal(right.cellFramesWithPoint, 2);
  assert.throws(() => frameCoverage(3, [a, a], [0,1,2], []));
  assert.throws(() => frameCoverage(2, [a, b], [0,1,2], []));
});

test('recorded public Site03 signal losses reconcile without moving the 007 floor geometry to 006', () => {
  const report = JSON.parse(readFileSync(new URL('../reports/tasks/retail_alert_policy_v2/site03_mask.json', import.meta.url)));
  assert.equal(report.license, 'CC-BY-NC-4.0');
  assert.equal(report.physicalSynchronization, 'UNVERIFIED');
  assert.equal(report.physicalAccuracy, 'NOT_EVALUATED');
  assert.equal(report.dt02.session, '007_site03_sparse_tracks');
  assert.equal(report.signal[1].session, '006_site03_tracks');
  assert.notEqual(report.signal[0].manifestSha256, report.signal[1].manifestSha256);
  for (const r of report.signal) {
    const all = r.masks[0];
    assert.equal(r.samples, Math.ceil(r.slots/r.rule.stride));
    assert.equal(r.grid, all.withSignal + r.outsideDomain);
    assert.equal(r.masks.length, 7);
    for (const [i, m] of r.masks.entries()) {
      if (i) assert.equal(r.cameras[i-1].camera, m.excluded);
      assert.equal(m.withSignal + m.lostSignal, all.withSignal);
      assert.equal(m.withSignalNoChange + m.changedCellIntervals, m.withSignal * (r.samples-1));
      assert.equal(m.lostChangeNoSignal + m.lostChangeWithOtherSignal, all.changedCellIntervals-m.changedCellIntervals);
    }
  }
  const base = report.dt02.masks[0];
  for (const [i,m] of report.dt02.masks.entries()) {
    const n = i ? report.dt02.cameras[i-1].points : 0;
    assert.equal(m.projectedBoxes + n, base.projectedBoxes);
    assert.equal(m.cellFrames, m.cellFramesWithPoint + m.cellFramesNoSignal + m.cellFramesSignalNoPoint);
    assert.equal(m.lostPointNoSignal + m.lostPointWithOtherSignal, base.cellFramesWithPoint - m.cellFramesWithPoint);
  }
});

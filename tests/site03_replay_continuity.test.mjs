import assert from 'node:assert/strict';
import test from 'node:test';
import { dt02Ticks } from '../packages/spatial_foundation/dt02_analysis.mjs';
import { continuity } from '../scripts/site03_replay_continuity.mjs';

test('Site03 continuity counts only common on-grid slots and never fills a gap', () => {
  const series = (camera, ticks, hashes) => ({ camera, pts: ticks.map(t => t * dt02Ticks), hashes });
  const a = series('a', [0, 1, 1, 2.5, 3, 2], ['a', 'a', 'a', 'b', 'c', 'd']);
  const b = series('b', [0, 3], ['e', 'f']);
  const r = continuity([a, b], 5);
  assert.deepEqual([r.completeSlots, r.missingAll, r.frameCoverage], [2, 1, 0.4]);
  const { duplicate, offGrid, reversed, consecutiveIdentical } = r.cameras[0];
  assert.deepEqual([duplicate, offGrid, reversed, consecutiveIdentical], [1, 1, 1, 1]);
  assert.deepEqual(r.leaveOneOut.map(v => v.unobserved), [3, 1]);
  assert.throws(() => continuity([a, a], 5));
  assert.throws(() => continuity([a, b], 4.5));
});

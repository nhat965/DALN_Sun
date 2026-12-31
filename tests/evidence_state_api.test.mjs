import assert from 'node:assert/strict';
import test from 'node:test';
import { buildModernData } from '../packages/retail_dashboard/modern_data.mjs';

test('evidence state API returns simulation bundle with traceable operational objects', () => {
  const modern = buildModernData();
  const result = modern.handleQuery('/store/evidence-state.json');
  assert.equal(result.status, 200);
  assert.equal(result.body.mode, 'SIMULATION_ONLY');
  assert.equal(result.body.snapshot.evidenceSummary.status, 'CANDIDATE');
  assert.equal(result.body.decision.state, 'CANDIDATE');
  assert.equal(result.body.alert.decisionReference, result.body.decision.decisionId);
  assert.equal(result.body.workItem.alertReference, result.body.alert.alertId);
  assert.match(result.body.workItem.replayReference, /^replay:/u);
  assert.equal(result.body.replay.deterministic, true);
  assert.equal(JSON.stringify(result.body).includes('payload'), false);
});

test('evidence state API exposes conflict and stale failure paths without verified claims', () => {
  const modern = buildModernData();
  const conflict = modern.handleQuery('/store/evidence-state.json', 'conflict=1');
  assert.equal(conflict.status, 200);
  assert.equal(conflict.body.snapshot.releaseState, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.body.decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.body.alert.lifecycle, 'OPEN');
  assert.equal(conflict.body.workItem.status, 'OPEN');
  const stale = modern.handleQuery('/store/evidence-state.json', 'stale=1');
  assert.equal(stale.status, 200);
  assert.equal(stale.body.snapshot.observationsApplied.length, 0);
  assert.equal(stale.body.releaseLimitation.groundTruthRelease, 'BLOCKED');
  assert.equal(modern.handleQuery('/store/evidence-state.json', 'unknown=1').status, 400);
});

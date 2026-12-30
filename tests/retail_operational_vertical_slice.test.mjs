import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { buildOperationalVerticalSlice, buildOperationalVerticalSliceReceipt, replayOperationalVerticalSlice,
  sha256, validateOperationalVerticalSlice } from '../packages/retail_dashboard/operational_vertical_slice.mjs';

test('canonical state carries lineage and observed state is immutable', () => {
  const slice = buildOperationalVerticalSlice();
  assert.equal(slice.scenarioId, 'inventory-policy-v1');
  assert.equal(slice.observed.lineage.provenance, 'synthetic');
  assert.equal(slice.observed.evidenceStatus, 'diagnostic');
  assert.throws(() => { slice.observed.freshness = 'FRESH'; }, /read only|Cannot assign/i);
  assert.throws(() => { slice.observed.entities[0].currentValue.status = 'VERIFIED'; }, /read only|Cannot assign/i);
  assert.equal(slice.replay.observedStateChecksumBefore, slice.replay.observedStateChecksumAfter);
});

test('simulation is isolated and rollback returns the observed checksum', () => {
  const slice = replayOperationalVerticalSlice();
  assert.equal(slice.replay.runs, 2);
  assert.equal(slice.replay.inputChecksum, slice.inputChecksum);
  assert.equal(slice.replay.outputChecksum, slice.replay.repeatOutputChecksum);
  assert.equal(slice.replay.observedStateChecksumBefore, slice.replay.observedStateChecksumAfter);
  assert.notEqual(slice.replay.observedStateChecksumAfter, slice.replay.simulatedStateChecksum);
  assert.equal(slice.observed.operationalState.inventoryRisk, 'CANDIDATE');
  assert.equal(slice.simulated.operationalState.inventoryRisk, 'SIMULATED_REPLENISHMENT_PROPOSAL');
});

test('decision, alert and work queue retain traceability and lifecycle guards', () => {
  const slice = buildOperationalVerticalSlice();
  assert.equal(slice.decision.reasonCode, 'INVENTORY_RISK_CANDIDATE');
  assert.equal(slice.decision.state, 'CANDIDATE');
  assert.equal(slice.decision.releaseState, 'CANDIDATE_OR_BLOCKED');
  assert.equal(slice.alert.decisionId, slice.decision.decisionId);
  assert.equal(slice.alert.stateSnapshotId, slice.observed.snapshotId);
  assert.equal(slice.alert.currentStatus, 'OPEN');
  assert.equal(slice.workQueue.items[0].alertId, slice.alert.alertId);
  assert.equal(slice.workQueue.items[0].status, 'OPEN');
  assert.equal(slice.workQueue.items[0].ownerGroup, 'STORE_OPERATIONS');
  assert.equal(slice.workQueue.items[0].evidenceStatus, 'diagnostic');
  assert.ok(slice.workQueue.items[0].replayReference);
  assert.equal(slice.businessImpact.causalClaim, false);
});

test('missing, stale and conflicting inputs fail closed', () => {
  const missing = buildOperationalVerticalSlice({ sourceStatus: 'UNAVAILABLE' });
  assert.equal(missing.status, 'BLOCKED');
  assert.equal(missing.observed, null);
  const stale = buildOperationalVerticalSlice({ freshness: 'STALE' });
  assert.equal(stale.observed.freshness, 'STALE');
  assert.equal(stale.observed.evidenceStatus, 'blocked');
  const conflict = buildOperationalVerticalSlice({ conflict: true });
  assert.equal(conflict.observed.conflicts[0].resolutionPolicy, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.decision.state, 'HOLD_FOR_REVIEW');
  assert.equal(conflict.alert.currentStatus, 'HOLD_FOR_REVIEW');
});

test('malformed state, missing lineage and missing evidence are rejected', () => {
  const base = buildOperationalVerticalSlice();
  assert.throws(() => validateOperationalVerticalSlice({ ...base, mode: 'REAL' }), /MALFORMED/);
  const noLineage = structuredClone(base); delete noLineage.observed.lineage.source;
  assert.throws(() => validateOperationalVerticalSlice(noLineage), /LINEAGE_MISSING/);
  const noEvidence = structuredClone(base); noEvidence.observed.evidenceStatus = 'unknown';
  assert.throws(() => validateOperationalVerticalSlice(noEvidence), /EVIDENCE_MISSING/);
});

test('receipt integrity binds output and dashboard route is sanitized', async t => {
  const slice = buildOperationalVerticalSlice();
  const receipt = buildOperationalVerticalSliceReceipt(slice, { branch: 'feature/operational-vertical-slice-v1-hardening',
    commit: 'test-commit', baseCommit: '49b73c7eb9edbc2f922743d20e460c6b999570d9' });
  assert.equal(receipt.replayChecksum, slice.replay.outputChecksum);
  assert.equal(receipt.observedStateChecksumBefore, receipt.observedStateChecksumAfter);
  assert.equal(sha256(receipt), sha256({ ...receipt }));
  const server = createRetailProductServer(process.cwd());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/retail/operational-vertical-slice.json`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.mode, 'SIMULATION');
  assert.equal(body.simulationOnly, true);
  assert.equal(body.replay.deterministic, true);
  assert.equal(body.alert.currentStatus, 'OPEN');
  assert.doesNotMatch(JSON.stringify(body), /receipt-|customer|PII/iu);
});

test('unsupported research shelf route is a deliberate 404', async t => {
  const server = createRetailProductServer(process.cwd());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/research/shelf.json`);
  assert.equal(response.status, 404);
});

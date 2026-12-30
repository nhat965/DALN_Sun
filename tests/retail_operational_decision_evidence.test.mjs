import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';
import { readRetailSales } from '../packages/retail_dashboard/retail_sales.mjs';
import { buildOperationalVerticalSlice, buildOperationalVerticalSliceReceipt, replayOperationalVerticalSlice,
  sha256, validateOperationalVerticalSlice } from '../packages/retail_dashboard/operational_vertical_slice.mjs';

test('the existing SS-05 closing balance selects the out-of-stock SKU before low stock', () => {
  const fixture = buildUnifiedStoreFixture();
  const { inventory } = readRetailSales(fixture, { start: 0, end: 240 });
  const slice = replayOperationalVerticalSlice();
  const { decision, observed, alert, replay } = slice;
  const item = slice.workQueue.items[0];
  const stockouts = inventory.rows.filter(row => row.status === 'STOCKOUT');
  assert.equal(stockouts.length, 1);
  assert.equal(stockouts[0].sku, 'VN-MAT-01');
  assert.equal(decision.objectReference, stockouts[0].sku);
  assert.equal(decision.reasonCode, 'INVENTORY_RISK_CANDIDATE');
  assert.deepEqual(decision.basis, { source: 'R12_SYNTHETIC_WINDOW_BALANCE', throughSeconds: 240,
    status: 'STOCKOUT', onHand: 0 });
  assert.equal(observed.eventTime, inventory.throughSeconds);
  assert.deepEqual(observed.lineage.balanceWindow, [0, 240]);
  assert.equal(alert.zoneId, 'product-low');
  assert.equal(item.zoneId, alert.zoneId);
  assert.deepEqual(decision.evidenceReferences, [observed.snapshotId, slice.input.balanceChecksum, slice.input.zoneChecksum]);
  assert.equal(item.replayReference, 'frame:' + replay.frameIndex);
  assert.deepEqual([replay.eventTime, decision.createdEventTime, item.createdTime, item.dueTime], [240, 240, 240, 1140]);
  assert.equal(item.ownerGroup, 'STORE_OPERATIONS');
  assert.equal(item.priority, decision.severity);
  assert.equal(slice.simulated.simulation.policyOnly, true);
  assert.equal(slice.businessImpact.causalClaim, false);
  assert.equal(slice.businessImpact.releaseStatus, 'CANDIDATE_OR_BLOCKED');
});

test('stale and conflicting inputs hold the entire chain without proposing a policy', () => {
  const baseline = replayOperationalVerticalSlice();
  for (const options of [{ freshness: 'STALE' }, { conflict: true }, { freshness: 'STALE', conflict: true }]) {
    const slice = replayOperationalVerticalSlice(options);
    const { observed, simulated, alert, decision, businessImpact } = slice;
    const item = slice.workQueue.items[0];
    assert.notEqual(observed.snapshotId, baseline.observed.snapshotId);
    for (const row of [observed, ...observed.entities, simulated, ...simulated.entities, decision, alert, item, businessImpact]) {
      assert.equal(row.evidenceStatus, 'blocked');
    }
    assert.equal(decision.reasonCode, options.conflict ? 'SOURCE_CONFLICT' : 'STALE_SOURCE');
    assert.equal(alert.reasonCode, decision.reasonCode);
    for (const status of [observed.operationalState.inventoryRisk, simulated.operationalState.inventoryRisk,
      decision.state, alert.currentStatus, item.status]) assert.equal(status, 'HOLD_FOR_REVIEW');
    assert.equal(item.resolution, null);
    assert.equal(simulated.simulation.alternativeMetrics, undefined);
    assert.equal(businessImpact.level, 'blocked');
    assert.equal(businessImpact.causalClaim, false);
    assert.equal(sha256(observed), slice.replay.observedStateChecksumBefore);
    assert.deepEqual(validateOperationalVerticalSlice(JSON.parse(JSON.stringify(slice))), slice);
  }
});

test('one build makes no replay claim and a receipt requires a matching independent run', () => {
  const single = buildOperationalVerticalSlice();
  assert.equal(single.dashboard.replayStatus, 'NOT_RUN');
  assert.equal(single.replay.deterministic, false);
  const pair = replayOperationalVerticalSlice(single.input);
  assert.equal(pair.dashboard.replayStatus, 'PASS');
  assert.equal(pair.replay.runs, 2);
  assert.deepEqual(pair, replayOperationalVerticalSlice());
  for (const key of ['zoneChecksum', 'balanceChecksum', 'policyChecksum']) {
    assert.throws(() => replayOperationalVerticalSlice({ ...single.input, [key]: '0'.repeat(64) }), /INPUT_DRIFT/);
  }
  const includedFiles = ['packages/retail_dashboard/operational_vertical_slice.mjs'];
  const receipt = buildOperationalVerticalSliceReceipt(single, { includedFiles });
  assert.deepEqual(receipt.includedFiles, includedFiles);
  assert.notEqual(receipt.includedFiles, includedFiles);
  assert.equal(receipt.status, 'AVAILABLE');
  assert.equal(receipt.replayRuns, 2);
  assert.equal(receipt.balanceChecksum, pair.input.balanceChecksum);
  assert.equal(receipt.zoneChecksum, pair.input.zoneChecksum);
  assert.equal(receipt.policyChecksum, pair.input.policyChecksum);
  assert.equal(receipt.testResults.deterministicReplay, true);
  assert.equal(receipt.replayChecksum, pair.replay.outputChecksum);
  assert.equal(receipt.observedStateChecksumBefore, sha256(pair.observed));
  assert.equal(receipt.observedStateChecksumAfter, sha256(pair.observed));
  assert.equal(receipt.simulatedStateChecksum, sha256(pair.simulated));
  assert.equal(receipt.workItemId, pair.workQueue.items[0].workItemId);
});

test('rejects altered data even when the supplied output checksums agree with each other', () => {
  const base = replayOperationalVerticalSlice();
  for (const change of [
    s => { s.decision.state = 'VERIFIED'; },
    s => { s.decision.basis.onHand = 2; },
    s => { s.alert.currentStatus = 'CLOSED'; },
    s => { s.workQueue.items[0].resolution = 'AUTO'; },
    s => { s.workQueue.items[0].decisionId = 'other'; },
    s => { s.workQueue.items[0].replayReference = null; },
    s => { s.workQueue.items[0].dueTime = 1; },
    s => { s.businessImpact.causalClaim = true; },
    s => { s.workQueue.items.push(structuredClone(s.workQueue.items[0])); },
    s => { s.observed.entities[0].currentValue.onHand += 1; },
    s => { s.simulated.evidenceStatus = 'verified'; },
    s => { s.dashboard.alert.status = 'CLOSED'; },
    s => { s.replay.outputOrdering.reverse(); },
    s => { s.replay.runs = 1; },
  ]) {
    const changed = structuredClone(base);
    change(changed);
    changed.replay.outputChecksum = sha256(Object.fromEntries(changed.replay.outputOrdering.map(key => [key, changed[key]])));
    changed.replay.repeatOutputChecksum = changed.replay.outputChecksum;
    assert.throws(() => buildOperationalVerticalSliceReceipt(changed), /VERTICAL_SLICE|OBSERVED_STATE_MUTATED/);
  }
});

test('malformed source options and hidden payloads in blocked responses are rejected', () => {
  for (const options of [null, { freshness: null }, { conflict: 'false' }, { sourceStatus: 'REAL' },
    { sourceStatus: null }, { scenarioId: 'unknown' }, { handoffRoot: 'unused' }]) {
    assert.throws(() => buildOperationalVerticalSlice(options), /VERTICAL_SLICE/);
  }
  const blocked = replayOperationalVerticalSlice({ sourceStatus: 'UNAVAILABLE' });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.observed, null);
  assert.equal(buildOperationalVerticalSliceReceipt(blocked).testResults.observedImmutable, false);
  assert.throws(() => validateOperationalVerticalSlice({ ...blocked, alert: {} }), /BLOCKED_PAYLOAD/);
  assert.throws(() => validateOperationalVerticalSlice({ ...blocked, unexpected: 'marker' }), /EVIDENCE_MISMATCH/);
});

test('the facade serves two-run evidence on both routes with no ledger or journey records', async t => {
  const server = createRetailProductServer(process.cwd());
  t.after(() => server.close());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const expected = replayOperationalVerticalSlice();
  for (const prefix of ['retail', 'product']) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/' + prefix + '/operational-vertical-slice.json');
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.deepEqual(payload, expected);
    assert.equal(payload.replay.runs, 2);
    assert.equal(payload.replay.outputChecksum, payload.replay.repeatOutputChecksum);
    assert.doesNotMatch(JSON.stringify(payload), /journeyId|receipt-|customer|payment|transactionId|handoffRoot/iu);
  }
});

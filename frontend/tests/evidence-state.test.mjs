import assert from 'node:assert/strict';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { onlineManager, QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { evidenceChecksum } from '../../packages/contracts/evidence_state.mjs';
import {
  buildOperationalBundle, buildSyntheticObservations, buildSyntheticOperationalBundle, reduceObservations,
} from '../../packages/retail_dashboard/evidence_state_engine.mjs';
import { buildEvidenceStore, syntheticSource } from '../../packages/retail_dashboard/evidence_state_simulation.mjs';
import { createDecisionContextQuery } from '../../packages/retail_dashboard/decision_context.mjs';
import { createRetailContextQuery } from '../../packages/retail_dashboard/retail_context.mjs';
import { retailForecast } from '../../packages/retail_dashboard/retail_forecast.mjs';
import { evidenceStateSchema, matchesShelfForecast, verifyEvidenceView } from '../src/evidence-state.ts';
import { readWorkspace } from '../src/workspaceContext.ts';

const nominal = buildSyntheticOperationalBundle();
const held = buildSyntheticOperationalBundle({ conflict: true });
const stale = buildSyntheticOperationalBundle({ stale: true });

async function dashboardServer(t) {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: 'automatic' },
  });
  t.after(() => vite.close());
  return vite;
}

test('dashboard accepts only linked, isolated evidence from the simulation contract', () => {
  for (const sample of [nominal, held, stale]) assert.ok(evidenceStateSchema.parse(sample));
  for (const change of [
    b => { delete b.snapshot; }, b => { delete b.observedState; }, b => { b.mode = 'REAL_STORE'; },
    b => { b.schemaVersion = '2.0.0'; }, b => { b.scope.storeId = 'other'; },
    b => { b.snapshot.sessionId = 'other'; }, b => { b.snapshot.geometrySummary = ['different']; },
    b => { b.snapshot.calibrationSummary = []; }, b => { b.snapshot.clockSummary = ['VERIFIED']; },
    b => { b.snapshot.evidenceSummary.reasons.push('PRIVACY_UNREVIEWED'); },
    b => { b.snapshot.lineage.forEach(row => { row.sourceVersion = 'UNKNOWN'; }); },
    b => { b.decision.confidence = 0; }, b => { b.decision.createdEventTime = '2030-01-01T00:00:00Z'; },
    b => { b.simulatedState.candidate.stockoutDays = 999; }, b => { b.simulatedState.baseline.dailyDemand = 101; },
    b => { b.simulatedState.candidate.orderedUnits = 9999; }, b => { b.replay.timeline.frames.push(1); },
    b => { b.snapshot.payload = { extra: true }; }, b => { b.alert.sku = 'UNKNOWN'; },
    b => { b.workItem.priority = b.decision.priority = 'REVIEW'; },
    b => { b.snapshot.calibrationSummary = ['UNKNOWN']; },
    b => { b.snapshot.lineage[0].sourceId = b.snapshot.freshnessSummary[0].sourceId = b.snapshot.lineage[1].sourceId; },
    b => {
      b.snapshot.lineage.pop();
      b.snapshot.freshnessSummary.pop();
      b.snapshot.observationsApplied.pop();
      b.decision.evidenceReferences.pop();
      b.observedState[b.decision.objectReference].sourceReferences.pop();
    },
    b => { b.snapshot.freshnessSummary[0].status = 'STALE'; }, b => { b.snapshot.lineage = []; },
    b => { b.snapshot.decisionReferences = []; }, b => { b.alert.lifecycle = 'CLOSED'; },
    b => { b.workItem.status = 'CLOSED'; }, b => { b.workItem.alertReference = 'alert:' + 'a'.repeat(32); },
    b => { b.workItem.zoneId = 'different'; }, b => { b.decision.state = 'VERIFIED'; },
    b => { b.decision.sourceManifestReferences = ['different']; }, b => { b.replay.deterministic = false; },
    b => { b.replay.observedAfterChecksum = 'a'.repeat(64); },
    b => { b.replay.simulatedChecksum = b.replay.observedBeforeChecksum; },
    b => { b.simulatedState.sku = 'other'; }, b => { b.releaseLimitation.realDataReplay = 'PASS'; },
    b => { b.releaseLimitation.groundTruthRelease = 'VERIFIED'; },
    b => { b.releaseLimitation.businessImpactRelease = 'VERIFIED'; },
  ]) {
    const changed = structuredClone(nominal);
    change(changed);
    assert.equal(evidenceStateSchema.safeParse(changed).success, false, String(change));
  }
  assert.equal(evidenceStateSchema.safeParse({ ...held, simulatedState: nominal.simulatedState }).success, false);
  assert.equal(evidenceStateSchema.safeParse({ ...stale, decision: nominal.decision }).success, false);
});

test('the browser recomputes public hashes before presenting an action or replay success', async () => {
  for (const sample of [nominal, held, stale, buildSyntheticOperationalBundle({ stale: true, conflict: true })]) {
    const parsed = evidenceStateSchema.parse(JSON.parse(JSON.stringify(sample)));
    assert.deepEqual(await verifyEvidenceView(parsed), sample);
  }
  for (const tamper of [
    b => { b.simulatedState.candidate.orderedUnits = 8; },
    b => { b.replay.replayChecksum = '0'.repeat(64); },
    b => { b.decision.confidence = 0.4; },
    b => { b.snapshot.lineage[0].ingestTime = '2026-12-01T00:04:02.000Z'; },
    b => { b.replay.inputChecksum = '1'.repeat(64); },
    b => { b.workItem.workItemId = 'work:' + 'f'.repeat(32); },
    b => { b.replay.alertChecksum = 'a'.repeat(64); },
  ]) {
    const changed = structuredClone(nominal);
    tamper(changed);
    const parsed = evidenceStateSchema.parse(changed);
    await assert.rejects(verifyEvidenceView(parsed), /không khớp/);
  }
});

// Simulate a publisher bug before hashing. Matching bytes alone cannot show
// which source reported a disputed value or whether a forecast balances.
function publish(sample, change) {
  const data = structuredClone(sample);
  change(data);
  const { replay, scope, mode, schemaVersion, snapshot, releaseLimitation } = data;
  const observed = evidenceChecksum(data.observedState);
  snapshot.currentStateChecksum = data.simulatedState.parentStateChecksum = observed;
  replay.observedBeforeChecksum = replay.observedAfterChecksum = observed;
  replay.decisionChecksum = evidenceChecksum(data.decision);
  replay.alertChecksum = evidenceChecksum(data.alert);
  replay.workQueueChecksum = evidenceChecksum(data.workItem);
  replay.viewChecksum = evidenceChecksum({ schemaVersion, mode, scope, snapshot });
  replay.simulatedChecksum = evidenceChecksum(data.simulatedState);
  const { replayChecksum, runs, deterministic, ...components } = replay;
  replay.replayChecksum = evidenceChecksum({ ...components, releaseLimitation });
  return data;
}

test('a matching digest cannot justify impossible timing, history or shelf outcomes', async () => {
  const empty = buildEvidenceStore();
  empty.command.alerts = [];
  const missing = buildSyntheticOperationalBundle({}, empty);
  assert.deepEqual(await verifyEvidenceView(evidenceStateSchema.parse(missing)), missing);
  const ingest = (row, seconds) => { row.ingestTime = new Date(Date.parse(row.eventTime) + seconds * 1000).toISOString(); };
  for (const [sample, change] of [
    [nominal, b => { ingest(b.snapshot.lineage[1], 999); }],
    [nominal, b => { b.snapshot.lineage.forEach(row => ingest(row, syntheticSource.maxAgeSeconds + 0.001)); }],
    [nominal, b => { b.snapshot.lineage.forEach(row => { row.sourceVersion = '2.0.0'; }); }],
    [stale, b => { b.snapshot.lineage.forEach(row => ingest(row, syntheticSource.maxAgeSeconds)); }],
    [nominal, b => { b.snapshot.previousStateChecksum = b.snapshot.currentStateChecksum; }],
    [nominal, b => { b.snapshot.stateVersion = 2; }],
    [nominal, b => { b.simulatedState.baseline.etaDays = b.simulatedState.candidate.etaDays; }],
    [nominal, b => { b.replay.timeline.frames.unshift(0); b.replay.timeline.index = 1; }],
    [held, b => { b.decision.floorId = b.alert.floorId = b.workItem.floorId = 'other'; }],
    [held, b => { b.snapshot.conflicts[0].reasonCode = 'SYNTHETIC_ONLY'; }],
    [held, b => {
      const entry = b.observedState[b.decision.objectReference];
      entry.sourceReferences.push(entry.sourceReferences[0]);
    }],
    [stale, b => { b.observedState = structuredClone(nominal.observedState); }],
    [missing, b => { b.replay.timeline = structuredClone(nominal.replay.timeline); }],
  ]) {
    const data = publish(sample, change);
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
});

test('the public clock requires exact UTC milliseconds and keeps the 60-second boundary inclusive', async () => {
  const stamp = (sample, value) => publish(sample, ({ snapshot }) => {
    for (const row of snapshot.lineage) row.ingestTime = value;
    for (const record of snapshot.conflicts) record.createdAt = value;
  });
  const limit = new Date(Date.parse(nominal.snapshot.lineage[0].eventTime) + syntheticSource.maxAgeSeconds * 1000);
  const after = new Date(limit.getTime() + 1).toISOString();
  for (const sample of [nominal, held, stale, buildSyntheticOperationalBundle({ stale: true, conflict: true })]) {
    const fresh = sample.snapshot.freshnessSummary[0].status === 'FRESH';
    const valid = stamp(sample, fresh ? limit.toISOString() : after);
    assert.deepEqual(await verifyEvidenceView(evidenceStateSchema.parse(valid)), valid);
    // Date.parse would silently discard the last digit beyond the milliseconds.
    const between = stamp(sample, limit.toISOString().replace('Z', '1Z'));
    assert.equal(evidenceStateSchema.safeParse(between).success, false);
    const shifted = publish(sample, ({ snapshot, decision }) => {
      const event = snapshot.lineage[0].eventTime.replace('Z', '9Z');
      for (const row of snapshot.lineage) row.eventTime = event;
      for (const record of snapshot.conflicts) record.eventTimes.fill(event);
      if (decision) decision.createdEventTime = event;
    });
    assert.equal(evidenceStateSchema.safeParse(shifted).success, false);
  }
});

test('the simulation view binds the public scope to its registered fixture and clock', () => {
  const empty = buildEvidenceStore();
  empty.command.alerts = [];
  for (const sample of [nominal, held, stale, buildSyntheticOperationalBundle({}, empty)]) {
    for (const update of [
      b => { b.scope.fixtureRevision = 'other'; if (b.snapshot.sessionId) b.snapshot.sessionId = 'other'; },
      b => { b.scope.clockId = 'other'; if (b.replay.timeline) b.replay.timeline.timeline_id = 'other'; },
      b => { b.scope.placementRevision = 'other'; }, b => { b.scope.layoutRevision++; },
      b => { b.scope.start++; }, b => { b.scope.end++; },
      b => { b.scope.layoutVersion = 'other'; if (b.snapshot.lineage.length) b.snapshot.geometrySummary[0] = 'other'; },
      b => { b.scope.storeId = 'other'; if (b.snapshot.storeId) b.snapshot.storeId = 'other'; },
      b => { b.scope.floorId = 'other'; if (b.decision) b.decision.floorId = b.alert.floorId = b.workItem.floorId = 'other'; },
    ]) assert.equal(evidenceStateSchema.safeParse(publish(sample, update)).success, false, String(update));
  }
});

test('relabeling both source references and calibration cannot substitute a different shelf signal', async () => {
  for (const sample of [nominal, held, stale, buildSyntheticOperationalBundle({ stale: true, conflict: true })]) {
    for (const [type, id] of [['INVENTORY', 'other-stock'], ['CAMERA', 'synthetic-camera-a']]) {
      const altered = publish(sample, ({ snapshot }) => {
        const index = snapshot.lineage.findIndex(row => row.sourceType === type);
        snapshot.lineage[index].sourceId = snapshot.freshnessSummary[index].sourceId = id;
        if (type === 'CAMERA') snapshot.calibrationSummary[0] = 'r12-nadir-v1-' + id;
        for (const record of snapshot.conflicts) record.sourceIds[index] = id;
      });
      await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(altered)), /không khớp/);
    }
  }
  const inflated = publish(nominal, data => { data.decision.confidence = 1; });
  await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(inflated)), /không khớp/);
});

// The reducer can represent other shelves. The public v1 endpoint is limited
// to the registered shelf, even when the other review is internally valid.
function alternativeReview(source, change) {
  const observations = buildSyntheticObservations({ conflict: true });
  for (const row of observations) Object.assign(row.payload, change);
  const session = reduceObservations(observations);
  const work = buildOperationalBundle(session);
  assert.equal(work.decision.state, 'HOLD_FOR_REVIEW');
  return publish(source, view => {
    for (const field of Object.keys(view.snapshot)) view.snapshot[field] = session[field];
    Object.assign(view, work, { observedState: session.observedState });
    view.replay.inputChecksum = evidenceChecksum({ source: syntheticSource, observations: session.observations });
    view.replay.snapshotChecksum = session.checksum;
    view.replay.replayId = work.workItem.replayReference;
  });
}

test('a review for another item or shelf cannot replace the modeled alert in the overview', async () => {
  for (const change of [{ sku: 'other-sku' }, { statePath: 'shelf.other.stockStatus' }, { zoneId: 'other-zone' }]) {
    const data = alternativeReview(held, change);
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, JSON.stringify(change));
  }
});

test('public action and review identifiers must derive from this snapshot even after rehashing', async () => {
  for (const [sample, change] of [
    [nominal, b => { b.workItem.workItemId = held.workItem.workItemId; }],
    [nominal, b => { b.alert.alertId = b.workItem.alertReference = held.alert.alertId; }],
    [nominal, b => {
      b.decision.decisionId = b.snapshot.decisionReferences[0] = held.decision.decisionId;
      b.alert.decisionReference = b.workItem.decisionReference = held.decision.decisionId;
    }],
    [nominal, b => { b.replay.replayId = b.workItem.replayReference = held.replay.replayId; }],
    [held, b => { b.snapshot.conflicts[0].conflictId = 'conflict:' + 'f'.repeat(32); }],
    [held, b => { b.snapshot.conflicts[0].reviewReference = b.decision.reviewReferences[0] = 'review:' + '0'.repeat(32); }],
  ]) {
    const data = publish(sample, change);
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
});

test('the dashboard checks which source, shelf and observation each disputed value refers to', async () => {
  for (const change of [
    c => { c.sourceIds.reverse(); }, c => { c.observationIds.reverse(); },
    c => { c.freshnessStatuses.pop(); }, c => { c.eventTimes.pop(); },
    c => { c.values.reverse(); }, c => { c.values[0] = null; }, c => { c.values[1] = null; },
    c => { c.sourceVersions[1] = 'other'; }, c => { c.evidenceStatuses = []; },
    c => { c.statePath = 'shelf.other.stockStatus'; }, c => { c.values[1] = c.values[0]; },
    c => { c.createdAt = '2025-12-01T00:00:00.000Z'; },
  ]) {
    const data = publish(held, item => change(item.snapshot.conflicts[0]));
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
  for (const [sample, change] of [
    [stale, data => { data.snapshot.observationsRejected = []; }],
    [stale, data => { data.snapshot.observationsApplied.push(data.snapshot.lineage[0].observationId); }],
    [held, data => {
      data.snapshot.conflicts[0].values.reverse();
      for (const row of data.snapshot.lineage) row.sourceType = row.sourceType === 'CAMERA' ? 'INVENTORY' : 'CAMERA';
    }],
    [buildSyntheticOperationalBundle({ conflict: true, stale: true }), data => { data.snapshot.conflicts[0].values.reverse(); }],
    [nominal, data => { data.snapshot.lineage[0].ingestTime = '2025-12-01T00:00:00.000Z'; }],
  ]) {
    const data = publish(sample, change);
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
});

test('an ETA comparison preserves inbound supply and reconciles lost units and full order quantities', async () => {
  for (const change of [
    sim => { sim.baseline.etaDays = sim.horizonDays; },
    sim => { sim.baseline.etaDays = 30; },
    sim => { sim.candidate.endingPendingUnits--; sim.candidate.endingStock++; },
    sim => { sim.candidate.endingStock = 1000000; },
    sim => { sim.baseline.stockoutDays = 0; },
    sim => { sim.candidate.stockoutDays = 1; },
    sim => { sim.candidate.orderedUnits--; sim.candidate.endingPendingUnits--; },
    sim => { sim.candidate.endingPendingUnits++; },
    sim => { sim.candidate.orderedUnits += 8; sim.baseline.orderedUnits += 8; },
  ]) {
    const data = publish(nominal, item => change(item.simulatedState));
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
});

test('balanced totals cannot fill demand before a shipment or receive an order on its last day', async () => {
  for (const change of [
    sim => Object.assign(sim.baseline, { stockoutDays: 0, lostDemandUnits: 0, endingStock: 5 }),
    sim => Object.assign(sim.candidate, { stockoutDays: 5, lostDemandUnits: 5, endingStock: 10 }),
    sim => Object.assign(sim.candidate, { orderedUnits: 56, endingStock: 53, endingPendingUnits: 0 }),
  ]) {
    const data = publish(nominal, item => change(item.simulatedState));
    await assert.rejects(verifyEvidenceView(evidenceStateSchema.parse(data)), /không khớp/, String(change));
  }
});

test('only received orders can cover a shortage and the closing position respects the reorder point', () => {
  const sku = nominal.decision.sku;
  const forecast = retailForecast(buildEvidenceStore().fixture, sku);
  const catalog = [{ sku, forecast }];
  const { scheduledInbound, assumptions } = forecast.replenishment;
  scheduledInbound.etaDate = '2026-12-09';
  scheduledInbound.units = 10;
  assumptions.leadTimeDays = 2;
  assumptions.reorderPoint = 0;
  Object.assign(forecast.replenishment, {
    eligibleInboundUnits: 0, demandDuringLeadTime: 2, shortfallUnits: 2, shortfallBeforeEtaUnits: 2,
  });
  // Ten pending items keep the position above zero before day four.
  // Starting empty, all four days before that shipment have lost demand.
  const reference = publish(nominal, data => {
    Object.assign(data.simulatedState.baseline, {
      etaDays: 4, orderedUnits: 0, stockoutDays: 4, lostDemandUnits: 4, endingStock: 7,
    });
    Object.assign(data.simulatedState.candidate, { orderedUnits: 0, endingStock: 3, endingPendingUnits: 0 });
  });
  assert.equal(matchesShelfForecast(reference, catalog), true);
  for (const orderedUnits of [0, 8]) {
    const impossible = publish(reference, data => Object.assign(data.simulatedState.baseline, {
      orderedUnits, stockoutDays: 2, lostDemandUnits: 2, endingStock: 5 + orderedUnits,
    }));
    assert.equal(matchesShelfForecast(impossible, catalog), false);
  }
  const extraOrder = publish(nominal, data => {
    data.simulatedState.candidate.orderedUnits += 8;
    data.simulatedState.candidate.endingPendingUnits += 8;
  });
  assert.equal(matchesShelfForecast(extraOrder, [{ sku, forecast: retailForecast(buildEvidenceStore().fixture, sku) }]), false);
});

// The two public contexts publish the same modeled floor and time window.
// Keep the outer compatibility claim positive to test the actual bindings.
const mismatchedFrames = [
  row => { delete row.behaviorScope; },
  row => { row.behaviorScope.storeId = 'different-store'; },
  row => { row.behaviorScope.floorId = 'other-floor'; },
  row => { row.behaviorScope.layoutRevision++; },
  row => { row.behaviorScope.placementRevision = 'old'; },
  row => { row.behaviorScope.timebase.denominator = 25; },
  row => { row.behaviorScope.end--; },
  row => { row.behaviorScope.coverage = 'INCOMPLETE'; },
  row => { row.scope.coordinateRef = 'camera-pixels'; },
  row => { row.scope.coordinateRef = row.behaviorScope.coordinateRef = 'other-frame'; },
  row => { row.behaviorScope.currency = 'other'; },
];

async function shelfRequest(t) {
  const vite = await dashboardServer(t);
  const { loadShelfEvidence } = await vite.ssrLoadModule('/src/ProductOverview.tsx');
  const root = await mkdtemp(join(tmpdir(), 'smartstore-shelf-check-'));
  t.after(() => rmdir(root));
  const compare = createDecisionContextQuery(root);
  const calls = [];
  let evidence, change, controller;
  t.mock.method(globalThis, 'fetch', async (path, { signal }) => {
    assert.equal(signal, controller.signal);
    if (path === '/store/evidence-state.json') return Response.json(evidence);
    const url = new URL(path, 'http://127.0.0.1');
    assert.equal(url.pathname, '/store/decision-context.json');
    const params = Object.fromEntries(url.searchParams);
    calls.push(params);
    const { status, body } = compare(url.search.slice(1));
    assert.equal(status, 200);
    return change(body, controller) ?? Response.json(body);
  });
  return {
    calls,
    load(sample = nominal, edit = () => {}) {
      evidence = sample;
      change = edit;
      controller = new AbortController();
      return loadShelfEvidence(controller.signal);
    },
  };
}

test('the shelf request withholds balanced totals that disagree with the SS-06 schedule', async t => {
  const { load, calls } = await shelfRequest(t);
  // Both rows conserve all units, but the second lot is still pending on day 6.
  const earlyReceipt = publish(nominal, d => Object.assign(d.simulatedState.candidate,
    { endingStock: 13, endingPendingUnits: 0 }));
  const extraShortage = publish(nominal, d => Object.assign(d.simulatedState.baseline,
    { stockoutDays: 2, lostDemandUnits: 2, endingStock: 7 }));
  for (const data of [earlyReceipt, extraShortage]) {
    assert.deepEqual(await verifyEvidenceView(evidenceStateSchema.parse(data)), data);
    await assert.rejects(load(data), /không khớp/);
  }
  assert.deepEqual(await load(), { state: nominal, schedule: { units: 4, leadTimeDays: 3, reorderPoint: 5 } });
  assert.equal(calls.length, 3);
  for (const params of calls) assert.deepEqual(params, {
    mode: 'SIMULATION', kind: 'inventory', layout: 'fixture', objective: 'stockout',
    zone: nominal.decision.zoneId, sku: nominal.decision.sku, etaDays: '0', dailyDemand: '1', orderQuantity: '8',
  });
});

test('the shelf request checks the same workspace and never compares a withheld or unverified claim', async t => {
  const { load, calls } = await shelfRequest(t);
  const empty = buildEvidenceStore();
  empty.command.alerts = [];
  for (const state of [held, stale, buildSyntheticOperationalBundle({}, empty)]) {
    assert.deepEqual(await load(state), { state, schedule: null });
  }
  const drift = structuredClone(nominal);
  drift.replay.replayChecksum = '0'.repeat(64);
  await assert.rejects(load(drift));
  assert.equal(calls.length, 0);
  for (const edit of [
    ...mismatchedFrames,
    d => { d.selected.zone = 'other'; }, d => { d.sku = 'other'; }, d => { d.mode = 'RESEARCH'; },
    d => { d.scope.layoutVersion = 'other'; }, d => { d.scope.placementRevision = 'other'; },
    d => { d.scope.clockId = 'other'; }, d => { d.cutoff.date = '2026-12-06'; },
    d => { d.baseline.parameters.etaDate = d.scheduledInbound.etaDate = '2027-01-01'; },
    d => { d.units.primary = 'boxes'; }, d => { d.units.horizon = 'hours'; },
    d => { d.constraints.status = 'UNSATISFIED'; }, d => { d.constraints.sourceRevision = 'other'; },
    d => { d.source.provenance = 'unknown'; }, d => { d.source.cutoff.anchorSeconds++; },
    d => { d.source.scope.endSeconds++; }, d => { d.recommendation.evidence.baselineValue++; },
    d => { d.horizonDays++; }, d => { d.unit = 'boxes'; }, d => { d.objective.metric = 'lostDemandUnits'; },
    d => { d.candidate.parameters.etaDays++; }, d => { d.baseline.metrics.orderedUnits++; },
    d => { d.candidate.metrics.endingPendingUnits--; }, d => { d.recommendation.humanReview = false; },
    d => { d.unavailable.realImpact = 'VERIFIED'; }, d => { d.status = 'UNAVAILABLE'; },
    () => Response.json({ detail: 'untrusted response' }, { status: 503 }),
  ]) await assert.rejects(load(nominal, edit), /không khớp|chưa khả dụng/, String(edit));
  await assert.rejects(load(nominal, (_, controller) => controller.abort()), { name: 'AbortError' });
  assert.deepEqual((await load()).state, nominal);
});

test('the shelf comparison requires the same SS-06 conclusion, time window and quantities the manager will see', async t => {
  const { load } = await shelfRequest(t);
  // Keep both sets of replay metrics intact. A contradictory SS-06 summary
  // would still change the advice, period or differences in the workspace.
  for (const edit of [
    d => { d.recommendation.objectiveResult = 'BASELINE_BETTER_ON_OBJECTIVE'; },
    d => { delete d.recommendation.objectiveResult; },
    d => { d.recommendation.id = 'inventory-unmet'; }, d => { d.recommendation.category = 'checkout'; },
    d => { d.recommendation.severity = 'INFORMATIONAL'; }, d => { d.id = 'ss06-layout'; },
    d => { d.objective.ranking = 'OTHER'; }, d => { d.expiryDateExclusive = d.cutoff.date; },
    d => { d.forecastProxy.dailyUnits++; }, d => { d.forecastProxy.method = 'unknown'; },
    d => { d.forecastProxy.target = 'other'; }, d => { d.unavailable.financialOptimization = 'VERIFIED'; },
    d => { d.constraints.ranges.etaDays = [1, 30]; }, d => { d.constraints.ranges.dailyDemand = [0, 0]; },
    d => { d.constraints.ranges.orderQuantity = [1, 7]; },
    d => { d.comparison.stockoutDays.absolute = 1; }, d => { d.comparison.stockoutDays.relative = 1; },
    d => { d.comparison.endingPendingUnits.relative = 0; }, d => { d.comparison.endingStock.absolute++; },
    d => { d.comparison.orderedUnits.absolute = 0; }, d => { d.comparison.lostDemandUnits.absolute = 1; },
    d => { d.comparison.ordersPlaced.absolute = 0; },
    // Even matching differences cannot excuse inconsistent order or demand totals.
    d => { d.candidate.metrics.ordersPlaced = 0; d.comparison.ordersPlaced = { absolute: -1, relative: -1 }; },
    d => { d.baseline.metrics.demandUnits = 8; d.comparison.demandUnits = { absolute: -1, relative: -1 / 8 }; },
    d => { d.candidate.metrics.fulfilledUnits = 6; d.comparison.fulfilledUnits = { absolute: 0, relative: 0 }; },
  ]) await assert.rejects(load(nominal, edit), /không khớp|chưa khả dụng/, String(edit));

  // The overview does not retain the daily trace or free text.
  assert.deepEqual(await load(nominal, d => {
    delete d.candidate.days;
    d.recommendation.action = 'Untrusted narrative';
  }), { state: nominal, schedule: { units: 4, leadTimeDays: 3, reorderPoint: 5 } });
});

test('the shelf request preserves cancellation while reading the SS-06 response', async t => {
  const { load } = await shelfRequest(t);
  await assert.rejects(load(nominal, (_, controller) => ({
    ok: true,
    async json() {
      controller.abort();
      throw controller.signal.reason;
    },
  })), { name: 'AbortError' });
});

test('the overview renders the ETA trade-off and withholds the action on stale, conflict and error paths', async t => {
  const vite = await dashboardServer(t);
  const { EvidenceStateSummary } = await vite.ssrLoadModule('/src/EvidenceState.tsx');
  const render = (sample, loading = false) => renderToStaticMarkup(createElement(EvidenceStateSummary, {
    data: sample && evidenceStateSchema.parse(sample), loading, product: 'Mật ong', shelf: 'Kệ đặc sản',
    onRetry() {},
  }));
  const ready = render(nominal);
  assert.match(ready, /7 ngày từ 05\/12\/2026/);
  for (const label of ['Mật ong', 'Kệ đặc sản', 'SIMULATION_ONLY', 'Hết hàng tại giây 240', 'Thử lịch nhập',
    'Ngày hết hàng', 'Số lượng đặt', 'INVENTORY_RISK_CANDIDATE', 'CANDIDATE', 'OPEN', 'Hai lần phát lại trùng khớp',
    'Chưa chạy dữ liệu cửa hàng thật', nominal.snapshot.geometrySummary[0], nominal.snapshot.calibrationSummary[0]]) {
    assert.ok(ready.includes(label), label);
  }
  assert.match(ready, /Ngày hết hàng<\/th><td>1<\/td><td>0<\/td>/);
  assert.match(ready, /Số lượng đặt<\/th><td>8<\/td><td>16<\/td>/);
  assert.match(ready, /Chờ nhận cuối kỳ<\/th><td>0<\/td><td>8<\/td>/);
  assert.match(render(held), /HOLD_FOR_REVIEW/);
  assert.match(render(held), /Các nguồn chưa thống nhất/);
  assert.match(render(stale), /Nguồn đã cũ/);
  assert.match(render(undefined, true), /Đang kiểm tra/);
  assert.match(render(undefined), /Tải lại bằng chứng/);
  for (const invalid of [held, stale, undefined]) {
    assert.doesNotMatch(render(invalid), /Thử lịch nhập|Lịch thử|Nhận sau/);
  }
});

test('shelf evidence separates the observation from the trial and identifies expired conflicting claims without opening details', async t => {
  const vite = await dashboardServer(t);
  const { EvidenceStateSummary } = await vite.ssrLoadModule('/src/EvidenceState.tsx');
  const empty = buildEvidenceStore();
  empty.command.alerts = [];
  const missing = buildSyntheticOperationalBundle({}, empty);
  const both = buildSyntheticOperationalBundle({ conflict: true, stale: true });
  for (const sample of [nominal, held, both, stale, missing]) {
    const data = await verifyEvidenceView(evidenceStateSchema.parse(sample));
    const render = loading => renderToStaticMarkup(createElement(EvidenceStateSummary, { data, loading, onRetry() {} }));
    const html = render(false);
    const [visible, disclosure] = html.split('<details class="shelf-details">');
    assert.ok(disclosure);
    if (sample === both || sample === held) {
      const age = sample === both ? 'Đã cũ' : 'Còn hạn';
      assert.ok(visible.includes('Tồn kho mô phỏng · Hết hàng · ' + age));
      assert.ok(visible.includes('Camera mô phỏng · Còn hàng · ' + age));
      assert.equal(visible.includes('Cần cập nhật cả hai nguồn'), sample === both);
      assert.match(disclosure, /Chưa kết luận do xung đột/);
    }
    if (sample === nominal) {
      assert.match(disclosure, /Trạng thái quan sát<\/dt><dd>Hết hàng · giây 240/);
      assert.match(disclosure, /Sau mô phỏng<\/dt><dd>Còn hàng · sau 7 ngày/);
      assert.match(disclosure, /Ưu tiên cao · Chưa phân công/);
    } else {
      assert.match(disclosure, /Sau mô phỏng<\/dt><dd>Chưa thử lịch nhập/);
      assert.doesNotMatch(html, /Thử lịch nhập|Còn hàng · sau|Lịch thử/);
    }
    if (!data.decision) {
      assert.match(disclosure, /Chưa có quan sát đủ điều kiện/);
      assert.doesNotMatch(disclosure, /Chưa phân công|Cảnh báo đang mở|Không ghi nhận|work:|alert:|decision:/);
    }
    const trace = disclosure.split('<details class="shelf-trace">')[1];
    assert.ok(trace);
    const { snapshot, replay, alert, decision, workItem } = data;
    for (const ref of [snapshot.snapshotId, replay.replayId, replay.replayChecksum,
      replay.observedBeforeChecksum, replay.simulatedChecksum, decision?.decisionId, alert?.alertId, workItem?.workItemId,
      ...snapshot.conflicts.map(row => row.reviewReference),
      ...snapshot.lineage.flatMap(row => [row.sourceId, row.manifestId, row.observationId, row.sourceVersion])].filter(Boolean)) {
      assert.ok(trace.includes(ref), ref);
      assert.ok(!visible.includes(ref), ref);
    }
    for (const row of snapshot.lineage) {
      for (const id of [row.observationId, row.manifestId, row.sourceId]) assert.ok(trace.includes('<code>' + id + '</code>'));
    }
    assert.doesNotMatch(trace, /sourcePath|payload|packages\/|fixtures\/|sourceReference/);
    assert.doesNotMatch(render(true), /shelf-trace|Thử lịch nhập|Phát lại|observation:/);
  }
});

test('returning to the overview with a fresh cache withholds the trial until both reads settle', async t => {
  const vite = await dashboardServer(t);
  const { ProductOverview, retailOverviewSchema } = await vite.ssrLoadModule('/src/ProductOverview.tsx');
  const root = await mkdtemp(join(tmpdir(), 'smartstore-overview-remount-'));
  t.after(() => rmdir(root));
  const sample = createRetailContextQuery(root)('mode=SIMULATION&layout=fixture');
  assert.equal(sample.status, 200);
  const retail = retailOverviewSchema.parse(sample.body);
  const { scheduledInbound, assumptions } = retailForecast(buildEvidenceStore().fixture, nominal.decision.sku).replenishment;
  const schedule = { units: scheduledInbound.units, leadTimeDays: assumptions.leadTimeDays, reorderPoint: assumptions.reorderPoint };

  // SSR exposes React Query's optimistic mount result without issuing a request.
  // Disable the other query to check each dependency independently.
  const render = enabled => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
    for (const key of ['retail', 'evidence-state']) {
      client.setQueryDefaults(['overview', key], { enabled: enabled.includes(key) });
    }
    client.setQueryData(['overview', 'retail'], retail);
    client.setQueryData(['overview', 'evidence-state'], { state: nominal, schedule });
    try {
      return renderToStaticMarkup(createElement(QueryClientProvider, { client },
        createElement(ProductOverview, { mode: 'SIMULATION', onNavigate() {}, onOpenResearch() {} })));
    } finally { client.clear(); }
  };
  const previous = onlineManager.isOnline();
  try {
    onlineManager.setOnline(true);
    assert.match(render([]), /Thử lịch nhập/);
    for (const online of [true, false]) {
      onlineManager.setOnline(online);
      for (const keys of [['retail'], ['evidence-state'], ['retail', 'evidence-state']]) {
        const html = render(keys);
        assert.doesNotMatch(html, /Thử lịch nhập|Lịch thử|Hai lần phát lại|shelf-trace/, JSON.stringify({ online, keys }));
        assert.match(html, online ? /Đang kiểm tra/ : /Đang chờ kết nối/);
        if (!keys.includes('retail')) assert.match(html, /Tình hình cửa hàng/);
      }
    }
  } finally { onlineManager.setOnline(previous); }
});

test('retry cancels an unfinished first comparison and waits for fresh shelf and retail reads', async t => {
  const vite = await dashboardServer(t);
  const { recheckShelf } = await vite.ssrLoadModule('/src/ProductOverview.tsx');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const previous = onlineManager.isOnline();
  onlineManager.setOnline(true);
  client.mount();
  const reads = { retail: 0, evidence: 0, staffing: 0 };
  let finishOld, firstSignal;
  const first = new Promise(resolve => { finishOld = resolve; });
  const observe = (key, queryFn) => new QueryObserver(client, {
    queryKey: ['overview', key], queryFn, staleTime: key === 'staffing' ? 60_000 : 0,
  }).subscribe(() => {});
  const unsubscribe = [
    observe('staffing', () => ++reads.staffing),
    observe('retail', () => {
      if (++reads.retail === 1) throw new Error('context unavailable');
      return reads.retail;
    }),
    observe('evidence-state', ({ signal }) => {
      if (++reads.evidence > 1) return held;
      firstSignal = signal;
      return first;
    }),
  ];
  const evidence = () => client.getQueryState(['overview', 'evidence-state']);
  const retail = () => client.getQueryState(['overview', 'retail']);
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(retail().status, 'error');
    assert.equal(evidence().fetchStatus, 'fetching');
    const retry = recheckShelf(client);
    assert.equal(firstSignal.aborted, true);
    finishOld(nominal);
    await retry;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(evidence().data.decision.state, 'HOLD_FOR_REVIEW');
    assert.equal(retail().data, 2);
    assert.deepEqual(reads, { retail: 2, evidence: 2, staffing: 1 });

    onlineManager.setOnline(false);
    await recheckShelf(client);
    assert.equal(evidence().data, undefined);
    assert.equal(evidence().fetchStatus, 'paused');
    assert.equal(retail().fetchStatus, 'paused');
    assert.deepEqual(reads, { retail: 2, evidence: 2, staffing: 1 });
    onlineManager.setOnline(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(evidence().data.decision.state, 'HOLD_FOR_REVIEW');
    assert.equal(retail().data, 3);
    assert.deepEqual(reads, { retail: 3, evidence: 3, staffing: 1 });
  } finally {
    finishOld(nominal);
    for (const stop of unsubscribe) stop();
    client.unmount();
    client.clear();
    onlineManager.setOnline(previous);
  }
});

test('disconnect cancels a first retail request before it can join newer evidence', async t => {
  const vite = await dashboardServer(t);
  const { recheckShelf } = await vite.ssrLoadModule('/src/ProductOverview.tsx');
  const client = new QueryClient();
  const previous = onlineManager.isOnline();
  onlineManager.setOnline(true);
  client.mount();
  const queryKey = ['overview', 'retail'];
  let finishOld, firstSignal;
  const first = new Promise(resolve => { finishOld = resolve; });
  const stop = new QueryObserver(client, { queryKey, queryFn: ({ signal }) => {
    if (firstSignal) return 'refreshed';
    firstSignal = signal;
    return first;
  } }).subscribe(() => {});
  try {
    onlineManager.setOnline(false);
    const retry = recheckShelf(client);
    assert.equal(firstSignal.aborted, true);
    finishOld('obsolete');
    await retry;
    assert.equal(client.getQueryState(queryKey).fetchStatus, 'paused');
    assert.equal(client.getQueryData(queryKey), undefined);
    onlineManager.setOnline(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(client.getQueryData(queryKey), 'refreshed');
  } finally {
    finishOld('obsolete');
    stop();
    client.unmount();
    client.clear();
    onlineManager.setOnline(previous);
  }
});

test('the overview requires one compatible stock balance and placement before showing a comparison', async t => {
  const vite = await dashboardServer(t);
  const { ProductOverview, retailOverviewSchema } = await vite.ssrLoadModule('/src/ProductOverview.tsx');
  const { sku, zoneId } = nominal.decision;
  const { start, end, layoutRevision, placementRevision } = nominal.scope;
  const root = await mkdtemp(join(tmpdir(), 'smartstore-overview-scope-'));
  t.after(() => rmdir(root));
  const sample = createRetailContextQuery(root)('mode=SIMULATION&layout=fixture');
  assert.equal(sample.status, 200);
  const { scope, behaviorScope, sources, compatibility, behavior } = sample.body;
  const context = {
    schemaVersion: 1, mode: 'SIMULATION', status: 'AVAILABLE', provenance: 'synthetic', layout: 'fixture',
    scope, behaviorScope, sources, compatibility, metricVersion: sample.body.metricVersion,
    catalog: [{ sku, forecast: retailForecast(buildEvidenceStore().fixture, sku) }],
    behavior: { status: behavior.status, metricVersion: behavior.metricVersion, coverage: behavior.coverage,
      arrivals: 0, occupancy: { mean: null, peak: null } },
    sales: { status: 'AVAILABLE', grossRecordedMinor: 0, transactions: 0 },
    inventory: { status: 'AVAILABLE', throughSeconds: end, rows: [{ sku, name: 'Mật ong', onHandUnits: 0, status: 'STOCKOUT' }] },
    placements: [{ sku, zoneId, shelfId: 'specialty-shelf', shelfName: 'Kệ đặc sản', layoutRevision, placementRevision,
      status: 'ACTIVE', provenance: 'synthetic', fromSeconds: start, toSeconds: end }],
  };
  const { scheduledInbound, assumptions } = context.catalog[0].forecast.replenishment;
  const schedule = { units: scheduledInbound.units, leadTimeDays: assumptions.leadTimeDays, reorderPoint: assumptions.reorderPoint };
  const render = (mutate, state = nominal, comparison = state === nominal ? schedule : null) => {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
    const retail = structuredClone(context);
    mutate(retail);
    client.setQueryData(['overview', 'retail'], retailOverviewSchema.parse(retail));
    client.setQueryData(['overview', 'evidence-state'], { state, schedule: comparison });
    try {
      return renderToStaticMarkup(createElement(QueryClientProvider, { client },
        createElement(ProductOverview, { mode: 'SIMULATION', onNavigate() {}, onOpenResearch() {} })));
    } finally { client.clear(); }
  };
  assert.match(render(() => {}), /Thử lịch nhập/);
  assert.match(render(r => r.inventory.rows.push({ ...r.inventory.rows[0] })), /Có nhiều số dư/);
  // A failed cross-source join does not invalidate the inventory ledger.
  for (const edit of [
    r => { delete r.sources.forecast; }, r => { delete r.behaviorScope; },
    r => { r.sources.placement = 'old'; }, r => { r.behavior.coverage.processedSamples--; },
  ]) {
    const html = render(edit);
    assert.match(html, /SKU hết hàng<\/span><strong[^>]*>1<\/strong><small>Tồn tại giây 240/, String(edit));
    assert.doesNotMatch(html, /Tồn kho chưa khả dụng|Thử lịch nhập|Hai lần phát lại/);
  }
  for (const edit of [
    r => { r.scope.timebase.denominator = 25; }, r => { r.inventory.throughSeconds--; },
    r => { r.sources.inventory = 'unknown'; }, r => { r.balanceWindowValid = true; delete r.sources; },
  ]) {
    const html = render(edit);
    assert.match(html, /Tồn kho chưa khả dụng/, String(edit));
    assert.doesNotMatch(html, /Thử lịch nhập|Hai lần phát lại/);
  }
  for (const mutate of [
    r => r.inventory.rows.push({ ...r.inventory.rows[0], onHandUnits: 2, status: 'IN_STOCK' }),
    r => r.inventory.rows.push({ ...r.inventory.rows[0] }), r => { r.inventory.throughSeconds--; },
    r => { r.inventory.rows = []; }, r => { r.inventory.rows[0].onHandUnits = 2; },
    r => { r.placements[0].layoutRevision++; }, r => r.placements.push({ ...r.placements[0] }),
    r => { r.scope.coverage = 'INCOMPLETE'; }, r => { r.scope.quantityUnit = 'cases'; },
    r => { r.scope.classification = 'real'; }, r => { r.scope.timebase.denominator = 30; },
    r => { delete r.scope.timebase; }, r => r.compatibility.mismatches.push('clockId'),
  ]) {
    const html = render(mutate);
    assert.doesNotMatch(html, /Thử lịch nhập|Lịch thử|Nhận sau/, String(mutate));
    assert.match(html, /Tải lại bằng chứng/);
  }
  for (const edit of [
    ...mismatchedFrames,
    r => { delete r.behavior.coverage; }, r => { r.behavior.coverage.processedSamples--; },
    r => { r.behavior.coverage.expectedSamples--; r.behavior.coverage.processedSamples--; },
    r => { r.behavior.status = 'UNAVAILABLE'; }, r => { r.behavior.metricVersion = 'other'; },
    r => { r.shelfWindowValid = true; delete r.behaviorScope; },
    r => { r.sources.placement = 'older'; }, r => { r.sources.behavior = 'other'; },
    r => { r.sources.inventory = 'unknown'; }, r => { delete r.sources.forecast; },
    r => { r.metricVersion = 'unreviewed'; }, r => { r.sources.pos = 'unknown'; },
    r => { delete r.sources; }, r => { r.behaviorScope = null; },
  ]) {
    const html = render(edit);
    assert.match(html, /Tải lại bằng chứng/, String(edit));
    assert.match(html, /Tình hình cửa hàng/);
    assert.doesNotMatch(html, /Thử lịch nhập|Lịch thử|Hai lần phát lại/);
    for (const [state, label] of [[held, /Các nguồn chưa thống nhất/], [stale, /Nguồn đã cũ/]]) {
      const withheld = render(edit, state);
      assert.match(withheld, label);
      assert.doesNotMatch(withheld, /Kệ đặc sản|Mật ong|Thử lịch nhập/);
    }
  }
  const review = render(r => { r.placements[0].layoutRevision++; }, held);
  assert.match(review, /Các nguồn chưa thống nhất/);
  assert.doesNotMatch(review, /Kệ đặc sản|Thử lịch nhập/);

  // The aggregate replay can be internally consistent but describe another
  // SS-06 calendar. Withhold this action without losing the rest of the page.
  const unavailable = html => {
    assert.match(html, /Tình hình cửa hàng/);
    assert.match(html, /lịch nhận hàng|Lịch nhận hàng/);
    assert.match(html, /Tải lại bằng chứng/);
    assert.doesNotMatch(html, /Thử lịch nhập|Lịch thử|Hai lần phát lại/);
  };
  for (const change of [
    sim => { sim.baseline.etaDays = 3; },
    sim => { sim.cutoffDate = '2027-01-22'; },
    sim => { sim.horizonDays++; },
    sim => { sim.baseline.endingStock++; sim.candidate.endingStock++; },
    sim => { sim.baseline.dailyDemand++; sim.candidate.dailyDemand++; },
    sim => { sim.baseline.orderQuantity = sim.candidate.orderQuantity = 4; },
  ]) unavailable(render(() => {}, publish(nominal, data => change(data.simulatedState)), schedule));
  for (const comparison of [null, { ...schedule, units: 5 }, { ...schedule, leadTimeDays: 2 }, { ...schedule, reorderPoint: 6 }]) {
    unavailable(render(() => {}, nominal, comparison));
  }
  for (const edit of [
    r => { delete r.catalog; }, r => r.catalog.push({ ...r.catalog[0] }),
    r => { r.catalog[0].sku = 'another'; }, r => { r.catalog[0].forecast = null; },
    r => { r.catalog[0].forecast.status = 'UNAVAILABLE'; },
    r => { r.catalog[0].forecast.method = 'other'; },
    r => { r.catalog[0].forecast.cutoff.clockId = 'another'; },
    r => { r.catalog[0].forecast.cutoff.anchorSeconds--; },
    r => { r.catalog[0].forecast.cutoff.timeZone = 'UTC'; },
    r => { r.catalog[0].forecast.replenishment.sku = 'another'; },
    r => { r.catalog[0].forecast.replenishment.onHandUnits++; },
    r => { r.catalog[0].forecast.replenishment.assumptions.leadTimeDays = 0; },
    r => { r.catalog[0].forecast.replenishment.assumptions.leadTimeDays = 2; },
    r => { r.catalog[0].forecast.replenishment.assumptions.reorderPoint = 6; },
    r => { r.catalog[0].forecast.replenishment.scheduledInbound.etaDate = '2026-12-07'; },
    r => { r.catalog[0].forecast.replenishment.scheduledInbound.units++; },
  ]) unavailable(render(edit));
  assert.match(render(r => r.catalog.unshift({ sku: 'other', forecast: null })), /Thử lịch nhập/);
  assert.match(render(r => { delete r.catalog; }, held), /Các nguồn chưa thống nhất/);
  assert.match(render(r => { delete r.catalog; }, stale), /Nguồn đã cũ/);
});

test('the SS-07 comparison button restores the shelf and both SS-06 outcomes, including a day-zero arrival', async t => {
  const vite = await dashboardServer(t);
  const { EvidenceStateSummary } = await vite.ssrLoadModule('/src/EvidenceState.tsx');
  const render = data => renderToStaticMarkup(createElement(EvidenceStateSummary, { data, loading: false, onRetry() {} }));
  const form = render(nominal).match(/<form\b[^>]*>.*?<\/form>/s)?.[0] ?? '';
  assert.match(form, /<button\b[^>]*type="submit"[^>]*>Thử lịch nhập/);
  assert.match(form, /method="get"/i);
  const action = form.match(/action="([^"]+)"/)?.[1];
  assert.equal(action, '#what-if-inventory');
  const page = new URL('http://127.0.0.1/app/?layout=saved&revision=9&zone=other&inventory.etaDays=5#overview');
  const submitted = new URL(action, page);
  const params = new URLSearchParams();
  for (const [input] of form.matchAll(/<input\b[^>]*>/g)) {
    assert.match(input, /type="hidden"/);
    const key = input.match(/\bname="([^"]+)"/)?.[1];
    const value = input.match(/\bvalue="([^"]+)"/)?.[1];
    assert.ok(key && value && !params.has(key));
    params.append(key, value);
  }
  submitted.search = params.toString();
  assert.equal(submitted.pathname, page.pathname);
  assert.equal(submitted.origin, page.origin);
  const view = readWorkspace(submitted);
  assert.equal(view.invalid, false);
  assert.equal(view.route, 'what-if-inventory');
  assert.equal(view.mode, 'SIMULATION');
  assert.deepEqual(view.analytics, { layout: 'fixture', start: nominal.scope.start, end: nominal.scope.end,
    sku: nominal.decision.sku, zone: nominal.decision.zoneId });
  assert.equal(view.decisions.inventory.etaDays, '0');
  assert.equal(view.decisions.inventory.sku, view.analytics.sku);
  const root = await mkdtemp(join(tmpdir(), 'smartstore-shelf-workspace-'));
  t.after(() => rmdir(root));
  const result = createDecisionContextQuery(root)(new URLSearchParams({
    ...view.decisions.inventory, mode: view.mode, kind: 'inventory', zone: view.analytics.zone,
  }).toString());
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'AVAILABLE');
  assert.equal(result.body.objective.metric, 'stockoutDays');
  assert.equal(result.body.scope.placementRevision, nominal.scope.placementRevision);
  assert.equal(result.body.cutoff.date, nominal.simulatedState.cutoffDate);
  assert.equal(result.body.horizonDays, nominal.simulatedState.horizonDays);
  for (const arm of ['baseline', 'candidate']) {
    const model = result.body[arm];
    for (const [key, expected] of Object.entries(nominal.simulatedState[arm])) {
      assert.equal(model.parameters[key] ?? model.metrics[key], expected, arm + '.' + key);
    }
  }
  for (const blocked of [held, stale, undefined]) assert.doesNotMatch(render(blocked), /#what-if-inventory/);
});

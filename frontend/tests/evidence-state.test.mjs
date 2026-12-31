import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { buildSyntheticOperationalBundle } from '../../packages/retail_dashboard/evidence_state_engine.mjs';
import { evidenceStateSchema, verifyEvidenceView } from '../src/evidence-state.ts';

const nominal = buildSyntheticOperationalBundle();
const held = buildSyntheticOperationalBundle({ conflict: true });
const stale = buildSyntheticOperationalBundle({ stale: true });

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

test('the overview renders the ETA trade-off and withholds the action on stale, conflict and error paths', async t => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: 'automatic' },
  });
  t.after(() => vite.close());
  const { EvidenceStateSummary } = await vite.ssrLoadModule('/src/EvidenceState.tsx');
  const render = (sample, loading = false) => renderToStaticMarkup(createElement(EvidenceStateSummary, {
    data: sample && evidenceStateSchema.parse(sample), loading, product: 'Mật ong', shelf: 'Kệ đặc sản',
    onRetry() {}, onCompare() {},
  }));
  const ready = render(nominal);
  for (const label of ['Mật ong', 'Kệ đặc sản', 'SIMULATION_ONLY', 'Hết hàng tại giây 240', 'Thử lịch nhập',
    'Ngày hết hàng', 'Số lượng đặt', 'INVENTORY_RISK_CANDIDATE', 'CANDIDATE', 'OPEN', 'Hai lần phát lại trùng khớp',
    'Chưa chạy dữ liệu cửa hàng thật', nominal.snapshot.geometrySummary[0], nominal.snapshot.calibrationSummary[0]]) {
    assert.ok(ready.includes(label), label);
  }
  assert.match(ready, /Ngày hết hàng<\/th><td>1<\/td><td>0<\/td>/);
  assert.match(ready, /Số lượng đặt<\/th><td>8<\/td><td>16<\/td>/);
  assert.match(render(held), /HOLD_FOR_REVIEW/);
  assert.match(render(held), /Các nguồn chưa thống nhất/);
  assert.match(render(stale), /Nguồn đã cũ/);
  assert.match(render(undefined, true), /Đang kiểm tra/);
  assert.match(render(undefined), /Tải lại bằng chứng/);
  for (const invalid of [held, stale, undefined]) {
    assert.doesNotMatch(render(invalid), /Thử lịch nhập|Lịch thử|Nhận sau/);
  }
});

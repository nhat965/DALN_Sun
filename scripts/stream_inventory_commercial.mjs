// Bounded by the registered 4 regions × 15 labels × (52 weeks + one separate window).
// Send compact projections to the independent verifier over stdout. No raw source export.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openCommercial } from '../packages/dataset_manifest/inventory_commercial.mjs';
import { reduceCommercialInventory } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { commercialFrame } from '../packages/retail_dashboard/inventory_commercial_api.mjs';
import { commercialSensitivity } from '../packages/retail_dashboard/inventory_ledger.mjs';

const start = performance.now(), cpu = process.cpuUsage();
const reader = openCommercial(defaultStudy());
const rows = [], checks = createHash('sha256'), seen = new Map(), memory = [];
let duplicates = 0, scenarios = 0;
try {
  for (const region of Object.keys(reader.doc.regions)) {
    for (const commodity of Object.keys(reader.products)) {
      const ordinary = reader.select(region, commodity, 52, { history: true });
      const combined = reader.select(region, commodity, 52, { combined: true });
      for (const selection of [...ordinary, ...combined]) {
        const { state: s, observations, decision, alert, workItem, anomalies } = commercialFrame(selection);
        const l = s.ledger, week = s.period.week;
        for (const row of observations) {
          assert(row.period.week <= week && row.availableAt === s.knownAt && row.ingestTime === s.knownAt);
          assert.equal(row.corroboration.quantity, row.quantity);
          assert.equal(row.storeId, null);
          assert.equal(row.quantityUnit, 'tonne');
          const line = row.lineage.row;
          if (seen.has(line)) assert.equal(seen.get(line), row.checksum);
          seen.set(line, row.checksum);
        }
        assert.equal(s.knownSales, null);
        assert.equal(s.storeId, null);
        assert.equal(s.releaseState, 'BLOCKED_PREFLIGHT');
        assert.equal(s.evidenceReferences.length, observations.length);
        assert.equal(s.conflictStatus === 'HOLD_FOR_REVIEW', decision?.state === 'HOLD_FOR_REVIEW');
        assert.equal(Boolean(decision), Boolean(alert && workItem));
        assert.equal(anomalies.length, Number(Boolean(decision)));
        if (decision) {
          assert.equal(alert.decisionReference, decision.decisionId);
          assert.equal(workItem.alertReference, alert.alertId);
          assert.equal(workItem.ownerGroup, null);
          assert.equal(workItem.status, 'OPEN');
          assert.equal(workItem.replayReference, s.replayReference);
          assert.equal(workItem.locationId, region);
          assert.equal(decision.snapshotChecksum, s.checksum);
          assert.equal(decision.sku, null);
        }
        const scenario = l.unexplainedNetFlow === null ? null : commercialSensitivity(s);
        if (scenario) {
          scenarios++;
          assert.equal(scenario.observedSnapshotChecksum, s.checksum);
          assert.equal(l.missingFlows.length, 3);
          assert(l.missingFlows.every(key => l.flows[key] === null));
          assert.equal(scenario.withoutReceipt.flows.StockReceipt, null);
          assert.equal(scenario.withoutDispatch.flows.Dispatch, null);
        }
        const reversed = [...observations, ...observations].reverse();
        const replay = reduceCommercialInventory(reversed, selection.knownAt, selection);
        assert.deepEqual(replay, s);
        duplicates++;
        const ids = [s.checksum, decision?.decisionId, alert?.alertId, workItem?.workItemId, scenario?.outputChecksum];
        checks.update(JSON.stringify(ids) + '\n');
        rows.push({ region, commodity, week, combined: s.combined, comparison: s.comparison,
          opening: l.previousOnHand, closing: s.onHand, receipts: s.knownReceipts, dispatch: s.knownDispatch,
          delta: l.observedDelta, net: l.knownNetFlow, residual: l.unexplainedNetFlow, status: l.status,
          maskedReceipt: scenario?.withoutReceipt.unexplainedNetFlow ?? null,
          maskedDispatch: scenario?.withoutDispatch.unexplainedNetFlow ?? null, bound: s.roundingBound,
          action: decision?.action ?? null, reason: decision?.reasonCode ?? null,
          lines: observations.map(o => o.lineage.row).sort((a, b) => a-b) });
      }
      memory.push(process.memoryUsage().rss);
    }
  }
  assert(reader.unchanged());
} finally {
  reader.close();
}
const duration = (performance.now()-start)/1000;
const usage = process.cpuUsage(cpu);
const summary = { index: reader.sha256, uniqueObservations: seen.size, replayedWithDuplicates: duplicates,
  scenarioChecks: scenarios, digest: checks.digest('hex'), timing: { seconds: duration,
    cpuSeconds: (usage.user+usage.system)/1e6, snapshotsPerSecond: rows.length / duration,
    peakRss: process.resourceUsage().maxRSS*1024, memorySamples: memory.length,
    meanSampledRss: Math.round(memory.reduce((a,b) => a+b)/memory.length) } };
console.log(JSON.stringify({ rows, summary }));

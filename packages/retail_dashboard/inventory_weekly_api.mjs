import { assertEvidenceData, evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { serviceProfile, serviceRules } from './inventory_service.mjs';
import { verifiedInventory } from './inventory_ledger.mjs';
import { challenge, openChallenge, periodClose, weeklyComparison, weeklyRules as rules } from './inventory_weekly.mjs';

// A VN2 balance is an input to a separate scenario. The as-of state remains a weekly
// availability observation with no known physical quantity or supplier movement.
export function weeklyReader(root) {
  let book;
  return {
    simulate(reader, state, input) {
      try { assertEvidenceData(input); } catch { check(false, 'INVALID_SCENARIO'); }
      check(input?.mode === 'VN2' && typeof input.review === 'boolean' &&
        Number.isInteger(input.percentile) && input.percentile >= 1 && input.percentile <= 99 &&
        typeof input.snapshot === 'string' && /^[a-f0-9]{64}$/.test(input.snapshot) &&
        Object.keys(input).length === 4, 'INVALID_SCENARIO');
      check(verifiedInventory(state) && state.datasetId === 'set-a' && reader.dataset === 'set-a' &&
        state.businessDate === state.knownAt && state.knownAt >= rules.knownThrough && state.onHand === null &&
        state.knownAt <= periodClose(rules.weeks) && state.conflictStatus === 'NONE' &&
        state.channelId === '-' && state.timePrecision === 'WEEK', 'BLOCKED_EVIDENCE');
      check(state.checksum === input.snapshot, 'STALE_SELECTION');
      if (book && (!book.unchanged() || book.source !== reader.sha256)) { book.close(); book = null; }
      book ??= openChallenge(root, reader);
      const { storeId, productId, businessDate } = state;
      const record = reader.product(storeId, productId, state.channelId, businessDate);
      const through = input.review ? periodClose(rules.weeks) : businessDate;
      const { lines } = reader.series(record, reader.summary.first, through);
      const simulation = weeklyComparison(lines, book, storeId, productId, input.percentile / 100, input.review);
      check(book.fit.protocol === serviceRules.parentProtocolSha256, 'INCOMPATIBLE_INDEX');
      const service = serviceProfile(lines.slice(0, rules.weeklyHistory));
      const signature = {
        datasetId: state.datasetId, storeId, productId, start: businessDate, through,
        mode: input.review ? 'POST_REVIEW' : 'AS_OF', observedSnapshotChecksum: input.snapshot,
        modelVersion: 'vn2.historical-quantile.1', scenarioVersion: challenge.schema, modelChecksum: evidenceChecksum(book.fit),
        source: reader.sha256, revision: challenge.revision, scenarioIndex: book.sha256, protocol: book.fit.protocol,
        configuration: { leadWeeks: rules.leadWeeks, firstClose: rules.knownThrough, holdingCents: rules.holdingCents,
          missedCents: rules.missedCents, percentile: input.percentile },
        serviceChecksum: service.checksum, seed: rules.seed, deterministic: true, comparisonReference: input.review ? 'published' : 'mean13',
        replayReference: state.replayReference,
      };
      const result = { ...signature, ...simulation, service, inputChecksum: evidenceChecksum(signature),
        status: 'SIMULATION_ONLY', realOrders: false, inventoryEvidence: 'CHALLENGE_INPUT_ONLY',
        assumptions: ['REPORTED_SALES_AS_DEMAND', 'LOST_SALES', 'FULL_DELIVERY', 'CONTEST_COSTS', 'NO_WASTE'] };
      check(state.checksum === input.snapshot && book.unchanged() && reader.unchanged(), 'STALE_SELECTION');
      return freezeEvidence({ ...result, outputChecksum: evidenceChecksum(result) });
    },
    close() { book?.close(); book = null; },
  };
}

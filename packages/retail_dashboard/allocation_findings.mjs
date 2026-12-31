// All aggregate and event outcomes, including the LT transfer, are only
// reachable from an explicit postmortem query. Never attach them to replay.
import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkAllocation as check, policies } from './allocation.mjs';
import { protocolSha256, selectorSha256, study, transferSha256 } from './allocation_index.mjs';
import { readPublicJson } from './retail_history.mjs';

export function verifiedSummary(root, descriptor, expectedName) {
  const file = path.join(root, expectedName);
  const stat = lstatSync(file);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 500000 && stat.size === descriptor.bytes &&
    descriptor.name === expectedName);
  const buffer = readFileSync(file);
  check(createHash('sha256').update(buffer).digest('hex') === descriptor.sha256);
  return buffer;
}

function storeResult(root, group, result, store) {
  const rows = verifiedSummary(root, result.storeTable, group + '-stores.csv').toString('utf8').trim().split('\n');
  check(rows.length === 899);
  const keys = rows[0].split(',');
  const values = rows[store+1].split(',').map(Number);
  check(values.length === keys.length && values.every(n => Number.isSafeInteger(n) && n >= 0));
  const s = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
  check(s.store === store && s.storeDays === 7 * result.weeks.length);
  return { store, days: s.storeDays, products: s.catalog, both: s.both, p2Only: s.p2Only,
    p0Only: s.p0Only, neither: s.neither, policies: policies.map(policy => {
      const [issued, early, near, falseCount, exhausted] =
        ['issued', 'early', 'near', 'false', 'exhausted'].map(k => s[policy + '_' + k]);
      check(issued === early + near + falseCount && issued <= 10 * s.storeDays);
      return { policy, issued, early, near, false: falseCount, exhausted };
    }) };
}

function delta(result) {
  const contrast = result.combined.bootstrap.contrasts['P2-P0'];
  return { early: contrast.early, false: contrast.false };
}

function transferResult(root) {
  let once;
  try {
    once = readPublicJson(root, 'lt-once.json');
    const locked = readPublicJson(root, 'lt-lock.json');
    const registered = JSON.parse(readFileSync(new URL('../../reports/tasks/retail_alert_policy_v2/lt_lock.json', import.meta.url)));
    check(evidenceChecksum(registered) === evidenceChecksum(locked) && once.inputSha256 === locked.inputSha256 &&
      once.modelSha256 === locked.modelSha256 && locked.transferSha256 === transferSha256 &&
      locked.protocolSha256 === protocolSha256 && locked.selectorSha256 === selectorSha256);
    const result = JSON.parse(verifiedSummary(root, once.results, 'transfer-results.json'));
    const [week] = result.weeks;
    check(result.population === 'transfer' && result.scope === 'TEMPORAL_TRANSFER' && result.weeks.length === 1 &&
      week.fold === 'lt' && week.foldSha256 === once.foldSha256 && week.modelSha256 === locked.modelSha256 &&
      result.protocolSha256 === protocolSha256 && week.protocolSha256 === protocolSha256 &&
      week.threshold === locked.threshold && week.selectorSha256 === selectorSha256 &&
      week.mismatches === 0 && week.dataSha256 === locked.quality.eval.sha256);
    return { status: 'AVAILABLE', days: result.combined.policies.P0.storeDays, stores: week.cohort.scoredStores,
      threshold: week.threshold, start: week.firstDate, delta: delta(result) };
  } catch (e) { return { status: !once && e.code === 'ENOENT' ? 'NOT_RUN' : 'UNAVAILABLE' }; }
}

export function allocationFindings(root, folds, store, group) {
  const publication = folds.get(study.folds[group][0]).publication;
  const result = JSON.parse(verifiedSummary(root, publication.review, group + '-results.json'));
  check(result.population === group && result.protocolSha256 === protocolSha256 &&
    result.scope === 'RETROSPECTIVE_ONLY' && result.weeks.length === study.folds[group].length &&
    result.weeks.every((w, i) => w.fold === study.folds[group][i] && w.mismatches === 0 &&
      w.foldSha256 === folds.get(w.fold)?.meta.foldSha256 && w.selectorSha256 === selectorSha256));
  const examples = Object.entries(result.examples).map(([kind, x]) => {
    check(['saved', 'lost', 'near'].includes(kind) && study.folds[group].includes(x.fold));
    const hour = x.policies[kind === 'lost' ? 'P0' : 'P2'].hour;
    return { kind, store: x.store, product: x.product, date: x.date, hour, onset: x.onset };
  });
  const storeReview = storeResult(root, group, result, store);
  return { group, examples, storeReview, paired: result.combined.paired, transfer: transferResult(root),
    delta: delta(result), summary: policies.map(policy => {
      const x = result.combined.policies[policy];
      check(x.issued === x.early + x.near + x.false && x.issued <= 10 * x.storeDays &&
        x.storeDays === 7 * 898 * result.weeks.length && x.overBudget === 0 && x.duplicates === 0);
      return { policy, days: x.storeDays, issued: x.issued, early: x.early, near: x.near, false: x.false,
        precision: x.precision, recall: x.reachableRecall, budgetMiss: x.miss.exhausted };
    }) };
}

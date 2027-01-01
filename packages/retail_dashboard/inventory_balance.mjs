// Optional retrospective rank for recorded Set D balance transitions. It cannot create an order or a work item.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { inventoryRevision, checkInventory as check, isDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { verifyExplanation } from './inventory_predictions.mjs';

const protocol = 'configs/research/inventory-balance-risk-v1.json';
const text = name => readFileSync(new URL('../../'+name, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const plan = JSON.parse(text(protocol));
const hash = s => createHash('sha256').update(s).digest('hex');
const digests = names => Object.fromEntries(names.map(path => [path, hash(text(path))]));
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const probability = p => Number.isFinite(p) && p >= 0 && p <= 1;
const contains = (start, end, day) => start <= day && day <= end;

function verify(contract, source) {
  if (!digest(contract.origins)) return false;
  const inputs = { schema: 'inventory.balance-features.1', source, protocol: hash(text(protocol)), revision: inventoryRevision,
    builders: digests(['scripts/stream_inventory_balance.mjs','packages/dataset_validation/inventory_balance_features.py',
      'packages/dataset_manifest/inventory_reader.mjs','packages/contracts/inventory_source.mjs',
      'packages/contracts/inventory_observation.mjs','packages/contracts/evidence_state.mjs',
      'packages/retail_dashboard/inventory_store.mjs','packages/retail_dashboard/inventory_ledger.mjs',
      'packages/retail_dashboard/evidence_state_reducer.mjs']) };
  const expected = { schema: 'inventory.balance-risk.1', inputs, origins: contract.origins,
    builders: digests(['packages/dataset_validation/inventory_balance.py','packages/dataset_validation/inventory_forecast.py',
      'packages/retail_dashboard/inventory_features.py','packages/retail_dashboard/retail_metrics.py',
      'configs/research/inventory-forecast-v1.json']), engine: '4.6.0', numpy: '2.2.6', seed: plan.seed };
  return evidenceChecksum(expected) === evidenceChecksum(contract);
}

function table(db, metadata) {
  const models = new Map();
  for (const { id, fit } of db.prepare('SELECT id,fit FROM models LIMIT 4').all()) {
    check(fit.length <= 16384 && id === hash(fit) && metadata.models.includes(id));
    const m = JSON.parse(fit);
    check(plan.evaluation.some(([first, last]) => m.first === first && m.last === last) &&
      isDay(m.trainingCutoff) && isDay(m.calibrationCutoff) && m.trainingCutoff <= m.calibrationCutoff &&
      m.calibrationCutoff <= m.first && probability(m.thresholds.lightgbm) && m.models.length === 2 &&
      m.models[0].objective === 'interval-lightgbm' && m.models.every(r => r.cutoff === m.trainingCutoff &&
        r.dataset === 'set-d' && r.horizon === 1 && digest(r.sha256)) &&
      m.fitByLevel.length === plan.bucketUpper.length+1 && m.fitByLevel.every(n => Number.isSafeInteger(n) && n >= 0) &&
      m.fitByLevel.reduce((n, v) => n+v, 0) === m.train && m.balanceRates.every(probability));
    const h = m.historical;
    check(isDay(h.first) && isDay(h.last) && h.first <= h.last && h.last < m.first &&
      h.evaluated === m.calibration && [h.hits,h.crossed,h.evaluated].every(n => Number.isSafeInteger(n) && n >= 0) &&
      h.hits <= h.crossed && h.crossed <= h.evaluated);
    models.set(id, m);
  }
  check(models.size === plan.evaluation.length && models.size === metadata.models.length);
  const lookup = db.prepare('SELECT * FROM scores WHERE store=? AND sku=? AND channel=? AND day=?');
  return { source: metadata.contract.inputs.source, at(state) {
    const { storeId, productId, channelId, businessDate, onHand } = state;
    const r = lookup.get(storeId, productId, channelId, businessDate);
    check(r && r.snapshot === state.checksum && probability(r.risk) && probability(r.baseline));
    const m = models.get(r.model);
    const level = plan.bucketUpper.filter(x => x < onHand).length;
    check(contains(m.first, m.last, r.day) && r.baseline === m.balanceRates[level]);
    const explanation = verifyExplanation({ horizon: 1, risk: r.risk, explanation: r.explanation });
    check(explanation.drivers.every(d => plan.features.includes(d.feature)));
    return { status: 'AVAILABLE', snapshot: r.snapshot, origin: r.day, model: r.model, modelSha256: m.models[0].sha256,
      trainingCutoff: m.trainingCutoff, calibrationCutoff: m.calibrationCutoff,
      risk: r.risk, baseline: r.baseline, support: m.fitByLevel[level], threshold: m.thresholds.lightgbm,
      historical: m.historical, explanation, crossed: r.risk >= m.thresholds.lightgbm };
  } };
}

export function balancePredictions(root) {
  let opened;
  function read(reader, state) {
    const unavailable = status => ({ status });
    if (state.datasetId !== 'set-d' || state.knownAt !== state.businessDate ||
        state.sourceQuality !== 'OBSERVED' || !(state.onHand > 0 && state.knownSales > 0) ||
        state.knownReturns !== null) return unavailable('INELIGIBLE');
    if (!plan.evaluation.some(([a, b]) => contains(a, b, state.businessDate))) return unavailable('OUTSIDE_STUDY');
    try {
      if (opened && (!opened.unchanged() || opened.source !== reader.sha256)) {
        opened.close();
        opened = null;
      }
      opened ??= openInventoryArtifact(root, 'balance-set-d', meta => verify(meta.contract, reader.sha256), table);
      const point = opened.at(state);
      check(opened.unchanged() && reader.unchanged());
      return freezeEvidence({ ...point, target: 'NEXT_ZERO_BALANCE', mode: 'EXPLORATORY',
        version: plan.schema, checksum: opened.sha256, changesPriority: false });
    } catch { return unavailable('INDEX_NOT_READY'); }
  }
  return { read, close() { opened?.close(); opened = null; } };
}

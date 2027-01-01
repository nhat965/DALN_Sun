import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check, isDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';

const hash = file => createHash('sha256').update(readFileSync(new URL(file, import.meta.url))).digest('hex');
const expected = () => ({
  protocol: hash('../../configs/research/inventory-forecast-v1.json'),
  features: hash('./inventory_features.py'), code: hash('../dataset_validation/inventory_forecast.py'),
  engine: '4.6.0', numpy: '2.2.6', seed: 23017,
});
const issued = new WeakMap();

// The caller supplies the chosen statistic and the previously displayed index, never forecast quantities.
// Require the prediction read on the server for this exact SKU and close.
export function forecastAssumption(prediction, state, source) {
  check(source && Object.keys(source).length === 3 && ['point', 'q90'].includes(source.statistic) &&
    digest(source.index) && digest(source.model), 'INVALID_SCENARIO');
  const scope = issued.get(prediction);
  const row = prediction?.current?.find(p => p.horizon === 7);
  check(scope?.dataset === 'set-c' && scope.dataset === state.datasetId && scope.store === state.storeId &&
    scope.sku === state.productId && scope.date === state.businessDate && state.channelId === '-' &&
    prediction.checksum === source.index && row?.model === source.model, 'STALE_SELECTION');
  return { index: source.index, model: row.model, statistic: source.statistic,
    version: prediction.version, origin: row.day, cutoff: row.cutoff, horizon: row.horizon,
    units: row[source.statistic], target: 'OBSERVED_SALES', evidence: 'EXPLORATORY' };
}

const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const nonNegative = n => Number.isFinite(n) && n >= 0;
export function verifyExplanation(row) {
  if (row.risk === null) {
    check(row.explanation === null);
    return null;
  }
  check(row.horizon === 1 && nonNegative(row.risk) && row.risk <= 1 && row.explanation.length < 4096);
  const { drivers, base, remainder } = JSON.parse(row.explanation);
  check(Number.isFinite(base) && Number.isFinite(remainder) && Array.isArray(drivers) && drivers.length === 2);
  let raw = base + remainder;
  for (const { feature, value, logOdds } of drivers) {
    check(/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(feature) && (value === null || Number.isFinite(value)) && Number.isFinite(logOdds));
    raw += logOdds;
  }
  check(Math.abs(1 / (1 + Math.exp(-raw)) - row.risk) < 1e-6);
  return { drivers, base, remainder };
}

function readSensitivity(row) {
  if (row.censor === null) return null;
  check(row.horizon === 1 && row.risk === null && row.censor.length < 512);
  const { observed, priorCount, matched, scenario } = JSON.parse(row.censor);
  check(nonNegative(observed) && Number.isInteger(priorCount) && Number.isInteger(matched) &&
    matched >= 0 && matched <= priorCount && priorCount <= 28 && (
      priorCount >= 14 && matched >= 5 ? nonNegative(scenario) && scenario >= observed : scenario === null));
  return { observed, priorCount, matched, scenario, upperBound: null, evidence: 'EXPLORATORY' };
}

function forecastTable(db, meta) {
  const models = new Map();
  for (const record of db.prepare('SELECT * FROM models LIMIT 7').all()) {
    const manifest = JSON.parse(record.manifest);
    check(digest(record.id) && evidenceChecksum(manifest) === record.id && isDay(record.cutoff));
    check(manifest.every(m => digest(m.sha256) && m.dataset === meta.dataset &&
      isDay(m.cutoff) && m.cutoff <= record.cutoff && m.horizon === manifest[0].horizon));
    const digests = Object.fromEntries(manifest.map(m => [m.objective, m.sha256]));
    check(record.sales === digests.poisson && record.risk === (digests.binary ?? null) &&
      ['positive', 'nonzero', 'q10', 'q50', 'q90'].every(k => digest(digests[k])));
    models.set(record.id, { cutoff: record.cutoff, horizon: manifest[0].horizon, digests });
  }
  check(models.size === (meta.dataset === 'set-c' ? 6 : 3));
  const range = db.prepare('SELECT day,horizon,model,point,q10,q50,q90,risk,hurdle,explanation,censor FROM predictions ' +
    'WHERE store=? AND sku=? AND day BETWEEN ? AND ? ORDER BY day,horizon LIMIT 361');
  function at({ store, sku, date }, from) {
    const rows = range.all(store, sku, from, date);
    check(rows.length <= 360);
    const current = [], timeline = [];
    for (const row of rows) {
      const model = models.get(row.model);
      check(model?.horizon === row.horizon && model.cutoff <= row.day && row.day <= date && isDay(row.day));
      check([row.point, row.hurdle, row.q10, row.q50, row.q90].every(nonNegative) &&
        row.q10 <= row.q50 && row.q50 <= row.q90);
      if (row.horizon === 1) timeline.push({ day: row.day, mean: row.point, median: row.q50, risk: row.risk });
      if (row.day === date) {
        const { censor, ...prediction } = row;
        current.push({ ...prediction, ...model, explanation: verifyExplanation(row), sensitivity: readSensitivity(row) });
      }
    }
    return { status: current.length ? 'AVAILABLE' : 'OUTSIDE_STUDY', current, timeline };
  }
  return { at, source: meta.source };
}

// Predictions are optional. A missing or incompatible study must never invalidate the observed balance.
export function inventoryPredictions(root) {
  const open = new Map();
  function read(reader, selection, first) {
    const { dataset, sha256 } = reader;
    const unavailable = status => ({ status, current: [], timeline: [] });
    if (dataset === 'set-d' || dataset === 'bhagwati') return unavailable('UNSUPPORTED');
    try {
      let index = open.get(dataset);
      if (index && (!index.unchanged() || index.source !== sha256)) {
        index.close();
        open.delete(dataset);
        index = null;
      }
      if (!index) {
        index = openInventoryArtifact(root, 'forecast-' + dataset,
          m => m.dataset === dataset && m.source === sha256 && m.version === 'inventory.forecast.1' &&
            evidenceChecksum(m.signature) === evidenceChecksum(expected()), forecastTable);
        open.set(dataset, index);
      }
      const bundle = freezeEvidence({ ...index.at(selection, first), version: 'inventory.forecast.1', checksum: index.sha256,
        target: dataset === 'set-a' ? 'NEXT_UNAVAILABLE_WEEK' :
          dataset === 'test-shop' ? 'NEXT_ZERO_LEDGER_WEEK' : 'NEXT_ZERO_BALANCE', mode: 'EXPLORATORY' });
      issued.set(bundle, { dataset, store: selection.store, sku: selection.sku, date: selection.date });
      return bundle;
    } catch { return unavailable('INDEX_NOT_READY'); }
  }
  return { read, close() { for (const index of open.values()) index.close(); open.clear(); } };
}

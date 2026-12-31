import { readFileSync } from 'node:fs';
import { evidenceChecksum, freezeEvidence, requireEvidence } from '../contracts/evidence_state.mjs';
import { dates, publicRetail } from '../contracts/retail_observation.mjs';
import { checkedFile, indexHash, openPublicStore, openReadOnly, readPublicJson } from './retail_history.mjs';

const protocol = JSON.parse(readFileSync(new URL('../../configs/research/freshretailnet-risk-1.json', import.meta.url)));
export const horizons = Object.freeze(protocol.horizons);
export const primary = protocol.primaryHorizon;
export const holdoutDay = publicRetail.files[0].days;
export const capacities = Object.freeze([0, 5, 10, 20, null]);
const check = ok => requireEvidence(ok, 'INVALID_PUBLIC_STUDY', 'Incompatible public forecast and history.');

function verifyStudy(root, profile) {
  const evaluation = readPublicJson(root, 'evaluation.json');
  const training = readPublicJson(root, 'training.json');
  const model = JSON.parse(readFileSync(checkedFile(root, 'models.json', 25_000_000), 'utf8'));
  const digest = indexHash(checkedFile(root, 'models.json', 25_000_000));
  const expectedProtocol = evidenceChecksum(protocol);
  check(training.split === 'train' && training.artifactSha256 === digest && evaluation.artifactSha256 === digest &&
    evaluation.modelVersion === protocol.id + '-' + digest.slice(0, 12) &&
    evaluation.protocolSha256 === expectedProtocol && evaluation.revision === publicRetail.revision &&
    evaluation.split === 'eval' && evaluation.start === dates[holdoutDay] &&
    evaluation.days === dates.length - holdoutDay && evaluation.schemaVersion === 'freshretailnet.risk.v1' &&
    evaluation.index.layout === '<f4 [7,16,4]' && evaluation.index.missing === -1 &&
    evidenceChecksum(evaluation.index.horizons) === evidenceChecksum(horizons));
  for (const input of [model, training]) {
    check(input.revision === publicRetail.revision && input.version === protocol.id &&
      input.manifestSha256 === profile.manifestSha256 && input.trainSha256 === publicRetail.files[0].sha256 &&
      input.protocolSha256 === expectedProtocol);
  }
  const locks = {};
  for (const h of horizons) {
    const selection = model.selection[h];
    const result = evaluation.horizons[h];
    const threshold = selection.thresholds[selection.name];
    const { refitSeconds: ignored, ...decision } = selection;
    const { refitSeconds: timings, ...reportDecision } = training.selection[h];
    check(evidenceChecksum(decision) === evidenceChecksum(reportDecision) &&
      protocol.methods.includes(selection.name) && result.chosen === selection.name &&
      result.scores[result.chosen].threshold === threshold &&
      Number.isFinite(threshold) && threshold > 0 && threshold <= 1 &&
      /^[a-f0-9]{64}$/.test(selection.modelSha256));
    locks[h] = { threshold, modelSha256: selection.modelSha256, method: selection.name };
  }
  // Original run receipts include wall time in the model file. Keep their
  // digest for provenance, but cache by learned content and locked thresholds.
  const modelVersion = protocol.id + '-' + evidenceChecksum({
    protocol: expectedProtocol, train: training.trainSha256, locks,
  }).slice(0, 12);
  check(evidenceChecksum(model.features) === evidenceChecksum(training.features) &&
    evidenceChecksum(model.features) === evidenceChecksum(model.horizons[primary].features));
  // A replay link binds the winning predictors. A different binary encoding
  // of an unused baseline must not break a link to identical forecast content.
  const forecastKey = evidenceChecksum([expectedProtocol, training.trainSha256, model.features,
    horizons.map(h => {
      const { method, threshold } = locks[h];
      const predictor = model.horizons[h][method];
      if (method === 'boost_history' || method === 'boost') check(typeof predictor === 'string' && predictor.length > 0);
      return [h, method, threshold, predictor ?? locks[h].modelSha256];
    })]);
  return freezeEvidence({ evaluation, locks, modelVersion, features: model.features, forecastKey });
}

// Python emits one bounded vector per series, using the same zero-based pair
// ordinal in each split. Do not expose these vectors, paths or SQL to clients.
export function openRiskStudy(root) {
  const source = openPublicStore(root);
  let db;
  try {
    const { evaluation, locks, modelVersion, features, forecastKey } = verifyStudy(root, source.profile);
    db = openReadOnly(root, evaluation.index, 'risk.sqlite');
    check(db.prepare('SELECT count(*) AS n FROM risk').get().n === source.profile.series);
    const lookup = db.prepare('SELECT scores FROM risk WHERE ordinal = ?');
    const cache = new Map();
    function read(store, product) {
      const data = source.read(store, product);
      if (cache.has(data.ordinal)) return cache.get(data.ordinal);
      const block = lookup.get(data.ordinal)?.scores;
      check(block?.byteLength === evaluation.days * 16 * horizons.length * 4);
      const scores = new DataView(block.buffer, block.byteOffset, block.byteLength);
      const series = Object.freeze({
        ...data,
        risk(day, hour, horizon = primary) {
          const col = horizons.indexOf(horizon);
          check(col >= 0 && Number.isInteger(day) && day >= 0 && day < dates.length &&
            Number.isInteger(hour) && hour >= 6 && hour <= 21);
          if (day < holdoutDay) return null;
          const index = ((day - holdoutDay) * 16 + hour - 6) * horizons.length + col;
          const value = scores.getFloat32(index * 4, true);
          check(value === -1 || (value >= 0 && value <= 1));
          return value === -1 ? null : value;
        },
      });
      if (cache.size === 256) cache.delete(cache.keys().next().value);
      cache.set(data.ordinal, series);
      return series;
    }
    return { ...source, evaluation, modelVersion, locks, features, forecastKey, read,
      close() { cache.clear(); db.close(); source.close(); } };
  } catch (error) { db?.close(); source.close(); throw error; }
}

export const rank = (a, b) => b.score - a.score || a.product - b.product;

// Only materialize the prefix. Even a retrospective UI must use this exact
// ranked prefix for the decision and attach the eventual outcome separately.
export function dayPrefix(series, day, through, lock) {
  check(Number.isInteger(through) && through >= 6 && through <= 21 && dates[day]);
  const hours = new Map(), products = new Set();
  for (const item of series) {
    check(item.storeId === series[0].storeId && !products.has(item.productId));
    products.add(item.productId);
  }
  for (let h = 6; h <= through; h++) {
    const bySku = new Map(), ranking = [];
    for (const item of series) {
      const { stock, sale, date, hour, storeId: store, productId: product } = item.hour(day, h);
      const score = item.risk(day, h);
      check((score !== null) === (day >= holdoutDay && stock === 0 && h + primary <= 21));
      const row = { product, category: item.category, store, date, hour, stock, sale, score };
      bySku.set(product, row);
      if (score !== null) ranking.push(row);
    }
    hours.set(h, { bySku, ranking: ranking.sort(rank) });
  }
  return { hours, through, lock };
}

export function checkSchedule(schedule, capacity = 10) {
  check(capacity === 10 && Array.isArray(schedule) && schedule.length === 13 &&
    schedule.at(-1) === capacity && Array.from(schedule).every((n, i) =>
      Number.isInteger(n) && n >= (schedule[i - 1] ?? 0) && n <= capacity));
  return schedule;
}

// The only admission and cooldown path for v1 and the hourly research replay.
// The caller supplies one already ranked frame. No future frame can be consulted.
export function selectHour({ hour, bySku, ranking }, { active, used, capacity, threshold,
  released = capacity, reserve = null, trace, preserveGaps = false }) {
  for (const [sku, until] of active) {
    const stock = bySku.get(sku)?.stock;
    if (until <= hour || stock === 1 || (!preserveGaps && stock !== 0)) active.delete(sku);
  }
  const cutoff = Math.fround(threshold);
  for (const row of ranking) {
    const before = used;
    const score = Math.fround(row.score);
    let reason, floor = cutoff;
    if (score < cutoff) reason = 'BELOW_THRESHOLD';
    else if (active.has(row.product)) reason = 'COOLDOWN';
    else if (capacity !== null && used >= capacity) reason = 'EXHAUSTED';
    else if (released !== null && used >= released) reason = 'DEFERRED';
    else if (reserve && score < (floor = reserve[capacity - used - 1])) reason = 'DEFERRED';
    else {
      reason = 'ISSUED';
      used++;
      active.set(row.product, hour + primary);
    }
    trace(row, reason, before, floor);
  }
  return used;
}

// A ceiling is cumulative. Unused slots carry forward only within this day.
export function selectWork({ hours, lock }, capacity, schedule = null) {
  check(capacities.includes(capacity));
  if (schedule !== null) checkSchedule(schedule, capacity);
  const active = new Map(), work = [];
  for (const [hour, frame] of hours) {
    if (capacity !== null && work.length >= capacity) break;
    selectHour({ ...frame, hour }, { active, used: work.length, capacity,
      threshold: lock.threshold, released: schedule?.[hour - 6] ?? capacity,
      trace(row, reason) {
        if (reason === 'ISSUED') work.push({ ...row, ...lock, horizon: primary });
      } });
  }
  return work;
}

export function outcomeAt(series, day, origin, horizon, through, retrospective) {
  check(horizons.includes(horizon) && origin <= through);
  const nextDay = horizon === 16;
  const first = nextDay ? 6 : origin + 1;
  const target = day + Number(nextDay);
  if (target >= dates.length) return { status: 'NO_FOLLOW_UP', lead: null };
  for (let i = 0; i < horizon; i++) {
    if (!retrospective && (nextDay || first + i > through)) return { status: 'PENDING', lead: null };
    const { stock } = series.hour(target, first + i);
    if (stock === null) return { status: 'INCOMPLETE', lead: null };
    if (stock === 1) return { status: 'HIT', lead: 1 + i + (nextDay ? 8 : 0) };
  }
  return { status: 'CLEAR', lead: null };
}

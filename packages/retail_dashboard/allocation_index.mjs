// A separate immutable index for weekly train replays. No calls to the
// seven-day eval study, no client paths, no SQL or raw vectors in API replies.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { dates, publicHour, publicRetail } from '../contracts/retail_observation.mjs';
import { checkedFile, indexHash, openReadOnly, readPublicJson } from './retail_history.mjs';
import { allocationVersion, checkAllocation as check, hourlyPlans } from './allocation.mjs';

function config(file, digest) {
  const input = readFileSync(new URL('../../configs/research/' + file, import.meta.url));
  check(createHash('sha256').update(input).digest('hex') === digest);
  return freezeEvidence(JSON.parse(input));
}
export const protocolSha256 = 'ef6b8bc4e696b8c187c34f38a7f85b092b5dc5f2d0e1de0c3af2df880cc7922b';
export const transferSha256 = '20bec0066c0460baf4927734df5e4fd46b338b88758ba20d04b4d00144dd49a2';
export const study = config('retail-alert-policy-v2.json', protocolSha256);
const transfer = config('retail-alert-policy-v2-lt.json', transferSha256);
export const studyFolds = Object.freeze([...study.folds.development, ...study.folds.retrospective]);
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hashFile = name => createHash('sha256').update(readFileSync(new URL(name, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex');
export const selectorSha256 = evidenceChecksum(['./allocation.mjs', './retail_policy.mjs'].map(hashFile));
check(study.policyVersion === allocationVersion && transfer.protocolSha256 === protocolSha256 &&
  study.source.revision === publicRetail.revision && study.source.trainSha256 === publicRetail.files[0].sha256 &&
  hashFile('../../datasets/manifests/freshretailnet-50k.json') === study.source.manifestSha256);

export function allocationRoot(env = process.env) {
  const dir = env.SMARTSTORE_POLICY_ROOT ?? 'D:/SmartStore_Runs/retail-alert-policy-v2/replay/study';
  check(path.isAbsolute(dir) && path.basename(dir) === 'study');
  const root = path.resolve(dir);
  check(realpathSync.native(root) === root && lstatSync(root).isDirectory());
  return root;
}

export function allocationTag(fold) {
  check(studyFolds.includes(fold) || fold === 'lt');
  return fold === 'lt' ? fold : 'd' + fold;
}

export function verifyDescriptor(meta, fold) {
  const { foldSha256, ...fields } = meta;
  check(evidenceChecksum(fields) === foldSha256 && meta.protocolSha256 === protocolSha256 &&
    meta.schemaVersion === 'retail.allocation.index.v2' && meta.layout === 'allocation.week.le.v2' &&
    meta.fold === fold && meta.policyVersion === allocationVersion && meta.threshold > 0 && meta.threshold <= 1 &&
    meta.weekBytes === 1750 && meta.historyBytes === 364 &&
    hex(meta.modelSha256) && hex(meta.primarySha256) && hex(meta.inputSha256) &&
    meta.signature === evidenceChecksum([meta.inputSha256, meta.modelSha256]));
  if (fold === 'lt') {
    check(meta.split === 'eval' && meta.transferSha256 === transferSha256 && meta.revision === transfer.revision &&
      meta.dataSha256 === transfer.files[1].sha256 && meta.firstDate === transfer.files[1].start &&
      meta.auxiliary === false && meta.stores === 982 && meta.pairs === 10000);
  } else {
    check(studyFolds.includes(fold) && meta.split === 'train' && meta.revision === study.source.revision &&
      meta.dataSha256 === study.source.trainSha256 && meta.firstDate === dates[fold] && meta.auxiliary === true &&
      meta.stores === 898 && meta.pairs === 50000);
  }
}

export function allocationScope(meta, store, date) {
  return { store, date, fold: meta.fold, threshold: meta.threshold, policyVersion: allocationVersion,
    protocolSha256, dataSha256: meta.dataSha256, modelSha256: meta.modelSha256, foldSha256: meta.foldSha256,
    modelVersion: 'lgbm-' + meta.fold + '-' + meta.primarySha256.slice(0, 16) };
}

const dateOffset = (date, i) => new Date(Date.parse(date + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);

function decode(record, meta, week, index) {
  const { store, product, category, ordinal, slots } = record;
  check(slots.byteLength === meta.weekBytes && Number.isInteger(ordinal) && ordinal >= 0 && ordinal < meta.pairs);
  const b = new DataView(slots.buffer, slots.byteOffset, slots.byteLength);
  // Readers accept a local day (0..6) and a single observed hour only.
  function cell(day, h) {
    check(Number.isInteger(day) && day >= 0 && day < 7 && Number.isInteger(h) && h >= 6 && h <= 21);
    const i = day * 16 + h - 6;
    const stock = b.getUint8(i);
    const sale = b.getFloat64(112 + i * 8, true);
    check(stock <= 1 && Number.isFinite(sale) && sale >= 0);
    return { stock, sale };
  }
  return Object.freeze({
    storeId: store, productId: product, ordinal, category,
    hour(day, h) {
      check(meta.split === 'train'); // LT is a separate namespace without a 50K observation contract.
      const { stock, sale } = cell(day, h);
      return publicHour(ordinal, store, product, meta.fold + day, h, stock, sale);
    },
    origin(day, hour) {
      const { stock, sale } = cell(day, hour);
      const offset = (day * 13 + hour - 6) * 4;
      const score = hour <= 18 ? b.getFloat32(1008 + offset, true) : -1;
      const early = hour <= 18 ? b.getFloat32(1372 + offset, true) : -1;
      const eligible = hour <= 18 && stock === 0;
      check((eligible ? score >= 0 && score <= 1 : score === -1) &&
        (eligible && meta.auxiliary ? early >= 0 && early <= 1 : early === -1));
      return { index, store, product, category, date: week[day], hour, stock, sale,
        score: score < 0 ? null : score, early: early < 0 ? null : early };
    },
    stockAt(day, hour) { return cell(day, hour).stock; },
  });
}

export function openAllocationIndex(root, fold) {
  const tag = allocationTag(fold);
  const meta = freezeEvidence(readPublicJson(root, tag + '.json'));
  verifyDescriptor(meta, fold);
  const name = tag + '-model.json';
  const file = checkedFile(root, name);
  check(meta.model.name === name && lstatSync(file).size === meta.model.bytes && indexHash(file) === meta.model.sha256);
  const model = readPublicJson(root, name);
  check(model.inputSha256 === meta.inputSha256 && model.modelSha256 === meta.modelSha256 &&
    model.parameters.threshold === meta.threshold && evidenceChecksum(model.parameters) === meta.modelSha256 &&
    evidenceChecksum(model.parameters.primary) === meta.primarySha256);
  const db = openReadOnly(root, meta.index, tag + '.sqlite');
  try {
    const week = Object.freeze(Array.from({ length: 7 }, (_, i) => dateOffset(meta.firstDate, i)));
    const stores = db.prepare('SELECT store, COUNT(*) AS products FROM series GROUP BY store ORDER BY store').all();
    check(db.prepare('SELECT signature FROM source').get().signature === meta.signature &&
      stores.length === meta.stores && stores.every(row => row.products >= 1 && row.products <= 512) &&
      stores.reduce((sum, r) => sum + r.products, 0) === meta.pairs);
    const history = db.prepare('SELECT scores FROM prior WHERE store=? ORDER BY product');
    const find = db.prepare('SELECT * FROM series WHERE store=? ORDER BY product');
    const cache = new Map();
    return { meta, week, stores,
      read(store) {
        if (cache.has(store)) return cache.get(store);
        const series = find.all(store).map((r, i) => decode(r, meta, week, i));
        check(series.length && series.length === stores.find(s => s.store === store)?.products);
        const vectors = history.all(store).map(({ scores }) => {
          check(scores.byteLength === meta.historyBytes);
          const b = new DataView(scores.buffer, scores.byteOffset, scores.byteLength);
          return Float32Array.from({ length: 91 }, (_, i) => b.getFloat32(i * 4, true));
        });
        check(fold === 'lt' || vectors.length === series.length);
        const plans = hourlyPlans(vectors, meta.threshold);
        const value = Object.freeze({ series: Object.freeze(series), plans });
        if (cache.size === 12) cache.delete(cache.keys().next().value);
        cache.set(store, value);
        return value;
      },
      close() { cache.clear(); db.close(); },
    };
  } catch (e) { db.close(); throw e; }
}

// Optional local terms for a single scored train observation. This reader
// cannot open the v1 holdout or load a policy outcome / future row.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkAllocation as check } from './allocation.mjs';
import { allocationScope, protocolSha256, studyFolds } from './allocation_index.mjs';
import { decodeTreeTerms } from './retail_explanation.mjs';
import { openReadOnly, readPublicJson } from './retail_history.mjs';

// Python's code_sha keys are paths relative to the repository. Support
// indexes built on Windows and POSIX with the same normalized contents.
function matchesWriter(signature) {
  const files = ['allocation_explanation.py', 'retail_explanation.py'].map(name => [
    'packages/retail_dashboard/' + name,
    createHash('sha256').update(readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n','\n')).digest('hex'),
  ]);
  return ['/', '\\'].some(sep => signature === evidenceChecksum(
    Object.fromEntries(files.map(([key, value]) => [key.replaceAll('/', sep), value]))));
}

export function openTrainReasons(root, meta) {
  check(studyFolds.includes(meta.fold) && meta.split === 'train');
  const name = 'd' + meta.fold + '-reasons';
  if (!existsSync(path.join(root, name + '.json'))) return null;
  const { checksum, ...info } = readPublicJson(root, name + '.json');
  const { inputSha256, batches, blocksSha256, signals, index, maxErrorTimes1e12, ...binding } = info;
  check(checksum === evidenceChecksum(info) && evidenceChecksum(binding) === inputSha256 &&
    info.schemaVersion === 'retail.allocation.tree.v1' && info.split === 'train' && info.mode === 'RESEARCH_ONLY' &&
    info.method === 'TreeSHAP' && info.units === 'log_odds' && info.horizon === 3 &&
    info.protocolSha256 === protocolSha256 && matchesWriter(info.codeSha256) &&
    info.layout === 'ordinal*91 + day*13 + hour-6, float32le[12]' && info.threshold === meta.threshold &&
    ['revision','dataSha256','foldSha256','modelSha256','primarySha256','fold'].every(k => info[k] === meta[k]) &&
    Number.isSafeInteger(maxErrorTimes1e12) && maxErrorTimes1e12 >= 0 && maxErrorTimes1e12 <= 1e6 &&
    Number.isInteger(signals) && signals > 0 && signals <= meta.origins && batches === Math.ceil(meta.pairs/512) &&
    Number.isSafeInteger(index.bytes) && index.bytes > 0 && index.bytes <= 64*1024*1024 && /^[a-f0-9]{64}$/.test(blocksSha256));
  const { parameters } = readPublicJson(root, 'd' + meta.fold + '-model.json');
  check(evidenceChecksum(parameters) === meta.modelSha256 && evidenceChecksum(parameters.features) === evidenceChecksum(info.features));
  const db = openReadOnly(root, index, name + '.sqlite');
  try {
    const signatures = db.prepare('SELECT signature FROM source LIMIT 2').all();
    check(signatures.length === 1 && signatures[0].signature === inputSha256 &&
      db.prepare('SELECT COUNT(*) AS n FROM batches').get().n === batches &&
      db.prepare('SELECT COUNT(*) AS n FROM reasons').get().n === signals);
    const lookup = db.prepare('SELECT payload FROM reasons WHERE k=?');
    return {
      get(series, day, hour) {
        check(Number.isInteger(day) && day >= 0 && day < 7 && Number.isInteger(hour) && hour >= 6 && hour <= 18);
        const { score } = series.origin(day, hour);
        check(score !== null && score >= Math.fround(meta.threshold));
        const key = series.ordinal*91 + day*13 + hour-6;
        const terms = decodeTreeTerms(lookup.get(key)?.payload, score, info.features);
        return { method: info.method, units: info.units, modelSha256: meta.primarySha256, score,
          sourceReference: 'train:' + series.hour(day, hour).row + ':' + hour, ...terms };
      },
      close() { db.close(); },
    };
  } catch (err) { db.close(); throw err; }
}

export function explainAllocation(index, open, store, product, date, hour) {
  const day = index.week.indexOf(date);
  const target = index.read(store).series.find(s => s.productId === product);
  if (!target) return null;
  const { modelVersion, modelSha256, threshold } = allocationScope(index.meta, store, date);
  const { score } = target.origin(day, hour);
  const scope = { store, product, date, hour, modelVersion, modelSha256, threshold, score };
  if (score === null || score < Math.fround(threshold)) return { ...scope, status: 'NOT_ELIGIBLE', explanation: null };
  const reader = open();
  if (!reader) return { ...scope, status: 'NOT_RUN', explanation: null };
  return { ...scope, status: 'AVAILABLE', explanation: reader.get(target, day, hour) };
}

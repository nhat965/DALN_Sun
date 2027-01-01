import { existsSync } from 'node:fs';
import path from 'node:path';
import { evidenceChecksum, requireEvidence } from '../contracts/evidence_state.mjs';
import { publicRetail } from '../contracts/retail_observation.mjs';
import { openReadOnly, readPublicJson } from './retail_history.mjs';

const check = ok => requireEvidence(ok, 'INVALID_LOCAL_EXPLANATION', 'Cannot verify explanation against forecast.');
const start = publicRetail.files[0].days;

// Only the numeric representation is shared. Each split owns its index and provenance.
export function decodeTreeTerms(block, score, features) {
  check(block?.byteLength === 48);
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const numbers = Array.from({ length: 12 }, (_, i) => view.getFloat32(4 * i, true));
  check(numbers.every(Number.isFinite) && numbers[0] === score);
  const [, base, remaining] = numbers;
  const terms = [3, 6, 9].map(i => {
    const [index, value, contribution] = numbers.slice(i, i + 3);
    check(Number.isInteger(index) && index >= 0 && index < features.length);
    return { feature: features[index], value, contribution };
  });
  const margin = terms.reduce((s, t) => s + t.contribution, base + remaining);
  check(new Set(terms.map(t => t.feature)).size === 3 && Math.abs(1 / (1 + Math.exp(-margin)) - score) < 1e-6);
  return { base, remaining, terms };
}

// Each row contains only scalar values available at the forecast origin.
// Attaching a result must never affect candidate ordering, capacity or state.
export function openExplanations(root, { evaluation, locks, features }) {
  if (!existsSync(path.join(root, 'explanations.json')) && !existsSync(path.join(root, 'explanations.sqlite'))) return null;
  const meta = readPublicJson(root, 'explanations.json');
  const lock = locks[3];
  check(meta.schemaVersion === 'freshretailnet.contributions.v1' && meta.mode === 'RESEARCH_ONLY' &&
    meta.revision === publicRetail.revision && meta.split === 'eval' && meta.units === 'log_odds' &&
    meta.riskIndex === evaluation.index.sha256 && meta.horizon === 3 && meta.threshold === lock.threshold &&
    meta.method === lock.method && meta.method === 'boost_history' && meta.modelSha256 === lock.modelSha256 &&
    meta.signals === evaluation.horizons[3].scores[lock.method].alerts &&
    meta.layout === '<f4 [score,base,remaining,(featureIndex,value,contribution)*3]' &&
    meta.maxProbabilityError >= 0 && meta.maxProbabilityError < 1e-6 &&
    evidenceChecksum(meta.features) === evidenceChecksum(features));
  const db = openReadOnly(root, meta.index, 'explanations.sqlite');
  try {
    check(db.prepare('SELECT count(*) AS n FROM explanations').get().n === meta.signals);
    const lookup = db.prepare('SELECT payload FROM explanations WHERE ordinal=? AND slot=?');
    return {
      get(series, day, hour, score) {
        check(day >= start && hour >= 6 && hour <= 18 && series.risk(day, hour, 3) === score &&
          score >= Math.fround(lock.threshold));
        const block = lookup.get(series.ordinal, (day - start) * 16 + hour - 6)?.payload;
        const { base, remaining, terms } = decodeTreeTerms(block, score, features);
        return { method: 'TreeSHAP', units: meta.units, sourceReference: 'eval:' + series.hour(day, hour).row + ':' + hour,
          base, remaining, terms, score, modelSha256: lock.modelSha256 };
      },
      close() { db.close(); },
    };
  } catch (err) { db.close(); throw err; }
}

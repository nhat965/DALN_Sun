import { checkInventory as check, pickupObservation } from '../contracts/inventory_observation.mjs';
import { openPickup, pickupInstant, pickupSource } from '../dataset_manifest/inventory_pickup.mjs';
import { buildInventoryBundle, reduceInventorySignals } from './evidence_state_engine.mjs';

const valid = value => check(value, 'INVALID_QUERY');
function parse(route, raw) {
  valid(typeof raw === 'string' && raw.length < 512);
  const q = Object.create(null);
  const replay = route === 'pickup-replay';
  const keys = replay ? ['dataset', 'index', 'store', 'sku', 'at', 'review', 'move'] : ['dataset', 'index'];
  for (const [name, value] of new URLSearchParams(raw)) {
    valid(keys.includes(name) && !Object.hasOwn(q, name));
    q[name] = value;
  }
  valid(q.dataset === pickupSource.id && (q.index === undefined || /^[a-f0-9]{64}$/.test(q.index)));
  if (replay) {
    valid(/^R[0-9]{3}$/.test(q.store) && /^[A-Z0-9]{5,12}\/[A-Z]$/.test(q.sku));
    if (q.at !== undefined) valid(pickupInstant(q.at));
    if (q.review !== undefined) valid(['0', '1'].includes(q.review));
    if (q.move !== undefined) valid(q.at && q.review !== '1' && ['next', 'previous'].includes(q.move));
  }
  return q;
}

export function pickupReader(root) {
  let reader;
  return {
    query(route, raw) {
      const q = parse(route, raw);
      if (reader && !reader.unchanged()) { reader.close(); reader = null; }
      reader ??= openPickup(root);
      check(!q.index || q.index === reader.sha256, 'STALE_SELECTION');
      const meta = { dataset: pickupSource.id, revision: pickupSource.revision, index: reader.sha256,
        model: pickupSource.schema, release: 'RESEARCH_ONLY', evidence: 'PUBLIC_RESEARCH_DATA', precision: 'SECOND' };
      if (route === 'pickup-catalog') return { ...meta, data: { pairs: reader.pairs, first: reader.start,
        snapshot: reader.snapshot, source: pickupSource.source, license: pickupSource.license } };
      if (q.at) check(q.at >= reader.start && q.at <= reader.snapshot, 'DATE_OUT_OF_RANGE');
      const { rows, ...selection } = reader.select(q);
      const observations = rows.map(pickupObservation);
      const state = reduceInventorySignals(observations, selection.asOf);
      const work = state ? buildInventoryBundle(state) : { decision: null, alert: null, workItem: null, anomalies: [] };
      return { ...meta, data: { ...selection, mode: selection.review ? 'POST_REVIEW' : 'AS_OF',
        availabilityBasis: 'ASSUMED_EVENT_TIME', state, observations, ...work } };
    },
    close() { reader?.close(); reader = null; },
  };
}

import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { dates, publicRetail } from '../packages/contracts/retail_observation.mjs';
import { createRetailSession, reduceObservations, verifySnapshot, buildOperationalBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { openPublicStore, publicRetailRoot } from '../packages/retail_dashboard/retail_history.mjs';

const { values } = parseArgs({ options: {
  store: { type: 'string', default: '0' }, product: { type: 'string', default: '38' },
  from: { type: 'string', default: dates[0] }, to: { type: 'string', default: dates.at(-1) },
  probe: { type: 'boolean', default: false },
} });
const store = openPublicStore(publicRetailRoot());
const start = dates.indexOf(values.from), end = dates.indexOf(values.to);
if (start < 0 || end < start || ![values.store, values.product].every(k => /^(0|[1-9]\d{0,2})$/.test(k))) {
  throw Error('Invalid replay range or scope');
}
const data = store.read(+values.store, +values.product);
const scope = { storeId: data.storeId, productId: data.productId };

// Diagnostic reproduction of the pre-temporal comparator only. The v1 alias
// is not a physical shelf. It cannot authorize geometry or generate work.
function probe() {
  const observations = [20, 21].map(h => {
    const { date, stock } = data.hour(1, h);
    const time = date + 'T' + (h + 1) + ':00:00.000Z';
    return { storeId: 'public-0', sessionId: 'label-probe-' + date, sourceId: 'freshretailnet',
      sourceType: 'INVENTORY', sourceVersion: publicRetail.revision, eventTime: time, ingestTime: time,
      timezone: 'UTC', clockQuality: { clockId: 'dataset-logical-hours', status: 'UNVERIFIED' },
      geometryVersion: 'UNAVAILABLE', calibrationVersion: 'UNAVAILABLE',
      lineage: { manifestId: publicRetail.manifestId, sourcePath: 'datasets/manifests/freshretailnet-50k.json',
        sourceReference: 'train-1-' + h, gates: { privacyReviewed: false, independentEvidencePresent: false,
          calibrationKnown: false, geometryAuthorized: false } },
      freshness: { status: 'FRESH', ageSeconds: 0, maxAgeSeconds: 3600 }, mode: 'RESEARCH',
      privacyClass: 'RESEARCH_AGGREGATE', evidenceStatus: 'DIAGNOSTIC', releaseState: 'BLOCKED_PREFLIGHT',
      confidence: 0, payload: { statePath: 'shelf.sku-38.stockStatus', sku: 'sku-38', value: publicRetail.status[stock] } };
  });
  const legacy = reduceObservations(observations);
  verifySnapshot(legacy);
  const next = createRetailSession(scope).batch([data.hour(1, 20), data.hour(1, 21)]);
  return { legacyStatus: legacy.evidenceSummary.status, legacyChecksum: legacy.checksum,
    reasons: legacy.conflicts.map(c => c.reasonCode), operational: buildOperationalBundle(legacy),
    temporal: next.map(r => [r.frame.value, r.events.map(e => e.eventType)]) };
}

function run(resume) {
  let session = createRetailSession(scope);
  const hash = createHash('sha256');
  const counts = {};
  let n = 0;
  for (let d = start; d <= end; d++) {
    if (resume && d > start) session = createRetailSession(scope, JSON.parse(JSON.stringify(session.checkpoint())));
    for (let h = 0; h < 24; h++) {
      const { frame, events } = session.append(data.hour(d, h));
      hash.update(frame.currentStateChecksum);
      for (const event of events) {
        counts[event.eventType] = (counts[event.eventType] ?? 0) + 1;
        hash.update(event.eventId);
      }
      n++;
    }
  }
  return { n, counts, checkpoint: session.checkpoint().checksum, replayChecksum: hash.digest('hex') };
}
try {
  const first = run(false), resumed = run(true);
  if (JSON.stringify(first) !== JSON.stringify(resumed)) throw Error('Historical replay mismatch');
  if (values.probe && (data.storeId !== 0 || data.productId !== 38)) throw Error('Probe requires store 0 and SKU 38');
  console.log(JSON.stringify({ ...scope, start: values.from, end: values.to, revision: publicRetail.revision,
    first, resumed, ...(values.probe && { probe: probe() }), ...publicRetail.policy }, null, 2));
} finally { store.close(); }

// Retrospective material balance only. The input has neither retail stores nor sales.
import { checkInventory as check, commercialObservation } from '../contracts/inventory_observation.mjs';
import { openCommercial, commercialId } from '../dataset_manifest/inventory_commercial.mjs';
import { reduceCommercialInventory, buildInventoryBundle } from './evidence_state_engine.mjs';
import { commercialSensitivity } from './inventory_ledger.mjs';

const valid = value => check(value, 'INVALID_QUERY');
const hash = value => /^[a-f0-9]{64}$/.test(value);
function parse(route, raw) {
  const replay = route === 'commercial-replay';
  valid((replay || route === 'commercial-catalog') && typeof raw === 'string' && raw.length <= 512);
  const allowed = ['dataset', 'region', 'week', 'review', 'combined', 'index', 'revision'];
  if (replay) allowed.push('commodity', 'snapshot');
  const q = Object.create(null);
  for (const [key, value] of new URLSearchParams(raw)) {
    valid(allowed.includes(key) && !Object.hasOwn(q, key));
    q[key] = value;
  }
  valid(q.dataset === commercialId && q.review === '1' && /^CA-[A-Z]{2}$/.test(q.region) &&
    /^(?:[1-9]|[1-4][0-9]|5[0-2])$/.test(q.week) &&
    [undefined,'0','1'].includes(q.combined) && (q.combined !== '1' || q.week === '52') &&
    ((!replay && q.index === undefined && q.revision === undefined) ||
      hash(q.index) && /^[a-z0-9-]{1,64}$/.test(q.revision ?? '')));
  if (replay) valid(/^[A-Z_]{1,32}$/.test(q.commodity ?? '') && hash(q.snapshot));
  return { ...q, week: Number(q.week), combined: q.combined === '1' };
}

export function commercialFrame(selection) {
  const observations = selection.cells.map(commercialObservation);
  const state = reduceCommercialInventory(observations, selection.knownAt, selection);
  return { state, observations, ...buildInventoryBundle(state) };
}

function point({ state, decision }) {
  const { period, combined, onHand, knownReceipts, knownDispatch, ledger, comparison, checksum } = state;
  return { week: period.week, day: period.day, combined, opening: ledger.previousOnHand, closing: onHand,
    receipts: knownReceipts, dispatch: knownDispatch, delta: ledger.observedDelta, net: ledger.knownNetFlow,
    residual: ledger.unexplainedNetFlow, comparison, action: decision?.action ?? null, snapshot: checksum };
}

function catalog(reader, q) {
  let period;
  const items = Object.entries(reader.products).map(([commodity, name]) => {
    const [selection] = reader.select(q.region, commodity, q.week, { combined: q.combined });
    period ??= selection.period;
    return { commodity, name, ...point(commercialFrame(selection)) };
  });
  return { regions: reader.doc.regions, period, items };
}

function replay(reader, q) {
  const selections = reader.select(q.region, q.commodity, q.week, { history: true, combined: q.combined });
  const frames = selections.map(commercialFrame);
  const current = frames.at(-1);
  const { state } = current;
  check(q.snapshot === state.checksum, 'STALE_SELECTION');
  const scenario = state.ledger.unexplainedNetFlow === null ? null : commercialSensitivity(state);
  return { commodity: q.commodity, ...current, scenario, history: frames.map(point) };
}

export function commercialReader(root) {
  let reader;
  function close() {
    reader?.close();
    reader = null;
  }
  return {
    query(route, raw) {
      const q = parse(route, raw);
      if (reader && !reader.unchanged()) close();
      reader ??= openCommercial(root);
      const { revision, protocol, verifiedOn, source, citation, license, licenseUrl, termsUrl, archiveCalendar } = reader.doc;
      check(!q.index || (q.index === reader.sha256 && q.revision === revision), 'STALE_SELECTION');
      const data = route === 'commercial-catalog' ? catalog(reader, q) : replay(reader, q);
      check(reader.unchanged(), 'STALE_SELECTION');
      return { dataset: commercialId, revision, index: reader.sha256, model: 'inventory.commercial.1',
        release: 'RESEARCH_ONLY', evidence: 'PUBLIC_RESEARCH_DATA', precision: 'WEEK', protocol,
        source, citation, license, licenseUrl, termsUrl, archive: archiveCalendar.url,
        licenceScope: reader.doc.licenceScope, usageRestriction: reader.doc.configuration.release,
        data: { mode: 'POST_REVIEW', vintage: 'FINAL_ONLY', knownAt: verifiedOn, unit: 'tonne',
          region: q.region, week: q.week, combined: q.combined, ...data } };
    },
    close,
  };
}

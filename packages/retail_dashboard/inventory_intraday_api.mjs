// Read-only archive. Normal replay, the polling scenario and the decision all share
// the same publication cutoff. Only a requested post-review can read past it.
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkInventory as check, intradayObservation } from '../contracts/inventory_observation.mjs';
import { intradayDates, intradayItems, intradayName, openIntraday, openIntradayForecast, transferDates } from '../dataset_manifest/inventory_nhi.mjs';
import { buildInventoryBundle, reduceInventorySignals } from './evidence_state_engine.mjs';

const valid = ok => check(ok, 'INVALID_QUERY');
function parse(route, raw) {
  valid(typeof raw === 'string' && raw.length < 512);
  const q = Object.create(null);
  const replay = route === 'intraday-replay';
  const keys = ['dataset', 'date', 'sku', 'step', 'index', ...(replay ? ['store', 'review', 'stride', 'scoreIndex', 'session'] : ['q', 'filter', 'page'])];
  for (const [name, value] of new URLSearchParams(raw)) {
    valid(keys.includes(name) && !Object.hasOwn(q, name));
    q[name] = value;
  }
  valid(q.dataset === intradayName && (intradayDates.includes(q.date) || transferDates.includes(q.date)) && intradayItems.includes(q.sku) &&
    /^(0|[1-9]|[1-5][0-9]|60)$/.test(q.step) && (q.index === undefined || /^[a-f0-9]{64}$/.test(q.index)));
  q.step = Number(q.step);
  if (replay) {
    valid(/^TW-[A-F0-9]{14}$/.test(q.store) && ['0','1'].includes(q.review ?? '0') &&
      (q.scoreIndex === undefined || q.date !== intradayDates[0] && /^(?:[a-f0-9]{64}|absent)$/.test(q.scoreIndex)) &&
      ['1','5','15','30'].includes(q.stride ?? '5'));
    if (q.session !== undefined) valid(q.session === '1' && q.review === '1' && q.index && q.scoreIndex &&
      q.scoreIndex !== 'absent' && q.stride === undefined);
    q.stride = Number(q.stride ?? '5');
  } else {
    valid(/^[A-Za-z0-9-]{0,17}$/.test(q.q ?? '') && /^[1-9][0-9]{0,2}$/.test(q.page ?? '1') &&
      ['all','zero','positive','missing'].includes(q.filter ?? 'all'));
    q.page = Number(q.page ?? '1');
    q.q = (q.q ?? '').toUpperCase();
    q.filter ??= 'all';
  }
  return q;
}

function pollingScenario(selection, state, stride) {
  const { timeline, step, asOf, maxAge } = selection;
  const read = timeline[step - step % stride];
  const ageSeconds = (Date.parse(asOf) - Date.parse(read.instant)) / 1000;
  const carried = read.remaining;
  const guarded = ageSeconds <= maxAge ? carried : null;
  const comparison = state.onHand === null || carried === null ? 'UNKNOWN' :
    state.onHand === carried ? 'SAME' : state.onHand === 0 ? 'FALSE_POSITIVE_BALANCE' :
      carried === 0 ? 'FALSE_ZERO' : 'DIFFERENT_POSITIVE';
  const configuration = { stride, origin: 0, maxAge, unit: 'PUBLICATION' };
  const inputChecksum = evidenceChecksum([state.checksum, configuration, read]);
  const output = { scenarioVersion: 'inventory.nhi.polling.1', modelVersion: 'LAST_SCHEDULED_READING',
    status: 'SIMULATION_ONLY', realOrders: false, seed: null, configuration, inputChecksum,
    observedSnapshotChecksum: state.checksum, replayReference: state.replayReference,
    comparisonReference: 'CURRENT_PUBLICATION', assumptions: ['ARCHIVE_TIME_PROXY', 'NO_INTERPOLATION', 'AGE_SINCE_SOURCE'],
    evidence: 'ARCHIVE_BALANCES_ONLY', readStep: read.step, readAt: read.at, sourceAt: read.instant,
    carried, guarded, ageSeconds, comparison };
  return { ...output, outputChecksum: evidenceChecksum(output) };
}

export function intradayReader(root) {
  let reader, scores;
  function close() {
    scores?.close(); scores = null;
    reader?.close(); reader = null;
  }
  function forecast(date, key, fetch) {
    if (date === intradayDates[0]) return { [key]: null, scoreStatus: 'TRAINING_WINDOW' };
    try {
      if (scores && (!scores.unchanged() || scores.source !== reader.sha256)) {
        scores.close(); scores = null;
      }
      scores ??= openIntradayForecast(root, reader);
      return { [key]: fetch(scores), scoreIndex: scores.sha256, scoreStatus: 'EXPLORATORY' };
    } catch (error) {
      // Missing or incompatible research scores must never hide a reported balance.
      if (error.code === 'STALE_SELECTION') throw error;
      scores?.close(); scores = null;
      if (key === 'session') throw error;
      return { [key]: null, scoreStatus: 'UNAVAILABLE' };
    }
  }
  return {
    query(route, raw) {
      const q = parse(route, raw);
      if (reader && (!reader.dates.includes(q.date) || !reader.unchanged())) close();
      reader ??= openIntraday(root, q.date);
      check(!q.index || q.index === reader.sha256, 'STALE_SELECTION');
      const { revision, source, license, licenseUrl, attribution, archive, protocol } = reader;
      const meta = { dataset: intradayName, revision, index: reader.sha256, model: 'inventory.nhi.1',
        release: 'RESEARCH_ONLY', evidence: 'PUBLIC_RESEARCH_DATA', precision: 'SECOND',
        source, license, licenseUrl, attribution, archive, protocol };
      if (route === 'intraday-catalog') return { ...meta, data: { ...reader.list(q),
        ...forecast(q.date, 'watch', model => model.watch(q.date, q.step)) } };
      const selection = reader.select(q);
      if (q.session === '1') {
        // Deliberately separate from the state, simulation and decision path.
        // Require both hashes even when the selected frame was zero or missing.
        const audit = forecast(q.date, 'session', model => {
          check(q.scoreIndex === model.sha256, 'STALE_SELECTION');
          return model.reviewMorning(reader.select({ ...q, step: 60 }));
        });
        check(audit.session, 'INVALID_INDEX');
        return { ...meta, data: { mode: 'POST_REVIEW', store: q.store, sku: q.sku, date: q.date, step: q.step,
          asOf: selection.asOf, instant: selection.instant, ...audit } };
      }
      const observations = selection.rows.map(intradayObservation);
      const state = reduceInventorySignals(observations, selection.asOf, selection);
      let risk = q.date !== intradayDates[0] && !(state.onHand > 0) ?
        { score: null, scoreStatus: 'NO_POSITIVE_BALANCE' } : forecast(q.date, 'score', model => model.read(selection));
      // A publication can stay valid while its optional ranking is replaced.
      // Never derive work from a different ranking than the one selected.
      if (q.scoreIndex && risk.scoreStatus !== 'NO_POSITIVE_BALANCE' &&
          q.scoreIndex !== (risk.scoreIndex ?? 'absent')) {
        risk = { score: null, scoreStatus: 'UNAVAILABLE', scoreChanged: true };
      }
      const work = buildInventoryBundle(state, null, risk.score);
      const scenario = pollingScenario(selection, state, q.stride);
      const review = q.review === '1';
      return { ...meta, data: { store: q.store, sku: q.sku, date: q.date, step: q.step,
        asOf: selection.asOf, instant: selection.instant, timeline: selection.timeline, state, observations,
        availabilityBasis: 'ARCHIVE_TIME_PROXY', mode: review ? 'POST_REVIEW' : 'AS_OF', ...risk, ...work,
        scenario, ...(review && { review: reader.outcome(q) }) } };
    },
    close,
  };
}

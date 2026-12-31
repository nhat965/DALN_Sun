import { dates } from '../contracts/retail_observation.mjs';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { buildResearchBundle, createRetailSession } from './evidence_state_engine.mjs';
import { dayPrefix, horizons, outcomeAt, primary, rank, selectWork } from './retail_policy.mjs';

// Replay references are scoped to the business day. A partial view cannot
// inherit a future state from a cached SKU or a previously visited date.
function dayTrace(series, day, through) {
  const session = createRetailSession(series);
  const rows = [];
  for (let h = 6; h <= through; h++) rows.push(session.append(series.hour(day, h)));
  return rows;
}

// Hard daily limits stop the very same stream at K. Rank is the position
// after cooldown in this uncapped chronological stream, never a full-day
// reranking by risk. This comparison is separate from issuing actual work.
export function reviewDay(series, day, through, lock) {
  const prefix = dayPrefix(series, day, through, lock);
  const byId = new Map(series.map(item => [item.productId, item]));
  const ranks = new Map();
  selectWork(prefix, null).forEach(({ product, hour }, i) => {
    if (!ranks.has(product)) ranks.set(product, new Map());
    ranks.get(product).set(hour, i + 1);
  });
  return (product, capacity) => {
    const positions = ranks.get(product);
    const traces = dayTrace(byId.get(product), day, through);
    const result = [];
    for (const { frame, events } of traces) {
      const { date, hour, sourceReference } = frame.observation.lineage;
      if (events.some(e => e.eventType === 'AVAILABILITY_RECOVERED')) {
        result.at(-1).recoveredAt = hour;
      }
      if (frame.value !== 'OUT_OF_STOCK') continue;
      if (frame.duration > 1) {
        result.at(-1).last = hour;
        continue;
      }
      // Only the first outage in an origin's horizon is credited. Nothing
      // after this onset enters the choice of the supporting forecast.
      const candidates = [];
      let earlierOut = false, covered = false;
      for (let t = hour - 1; t >= Math.max(6, hour - primary); t--) {
        const { score, stock } = prefix.hours.get(t).bySku.get(product);
        if (stock === 1) earlierOut = true;
        if (score === null) continue;
        covered = true;
        if (!earlierOut) candidates.push({ hour: t, score, rank: positions?.get(t) ?? null,
          reference: traces[t - 6].frame.observation.lineage.sourceReference });
      }
      // Prefer the original admitted signal. For suppressed signals show
      // the highest eligible score, breaking ties by the earliest origin.
      const origin = candidates.find(c => c.rank !== null) ??
        candidates.sort((a, b) => b.score - a.score || a.hour - b.hour)[0] ?? null;
      const reason = !origin ? (covered ? 'NOT_FIRST' : 'NO_ORIGIN')
        : !isAbove(origin.score, lock.threshold) ? 'BELOW_THRESHOLD'
          : origin.rank === null ? 'COOLDOWN'
            : capacity === 0 ? 'DISABLED'
              : capacity !== null && origin.rank > capacity ? 'CAPACITY' : 'WARNED';
      result.push({ date, start: hour, last: hour, recoveredAt: null, leftCensored: frame.leftCensored,
        episodeId: frame.episodeId, reference: sourceReference, origin, reason });
    }
    return result;
  };
}

// A bounded, read-only review of the selected SKU. Even here we stop at the
// requested slot and never complete an episode with unobserved future labels.
export function reviewStockouts(study, { store, product, from, day, hour, capacity }) {
  const series = study.products(store).map(row => study.read(store, row.product));
  const items = [];
  for (let d = from; d <= day; d++) {
    const review = reviewDay(series, d, d === day ? hour : 21, study.locks[primary]);
    items.push(...review(product, capacity));
  }
  const result = { view: 'REVIEW_ONLY', store, product, from: dates[from], date: dates[day], hour, capacity,
    horizon: primary, ...study.locks[primary], items };
  return { ...result, reviewChecksum: evidenceChecksum(result) };
}

// Build a second, read-only prefix only after freezing the decision at its origin.
// Do not infer overnight stock from yesterday's closing label.
function followUp(series, day, origin, horizon, outcome) {
  if (!outcome || !['HIT', 'CLEAR'].includes(outcome.status)) return [];
  const next = horizon === 16;
  const last = next ? 21 : origin + horizon;
  return dayTrace(series, day + Number(next), last).slice(-horizon).map(({ frame }) => {
    const { lineage, payload } = frame.observation;
    return { date: lineage.date, hour: lineage.hour, reference: lineage.sourceReference,
      status: frame.value, sale: payload.sale, snapshotId: frame.snapshotId };
  });
}

function contextBefore(series, day, hour) {
  const days = Math.min(day, 7);
  let out = 0, sameHourOut = 0, sales = 0, yesterdayOut = 0;
  for (let d = day - days; d < day; d++) {
    for (let h = 6; h <= 21; h++) {
      const v = series.hour(d, h);
      out += v.stock;
      if (d === day - 1) yesterdayOut += v.stock;
      if (h === hour) sameHourOut += v.stock;
      sales += v.sale;
    }
  }
  let today = 0;
  for (let h = 6; h <= hour; h++) today += series.hour(day, h).sale;
  return { days, sameHourOut, yesterdayOut, outRate: days ? out / (days * 16) : null,
    mean: days ? sales / (days * 16) : null, today, salesVsUsual: days ? today / ((hour - 5) * sales / (days * 16) + .05) : null };
}

function historyThrough(series, from, day, hour) {
  const history = [];
  for (let d = from; d <= day; d++) {
    const last = d === day ? hour : 21;
    let out = 0, sales = 0;
    for (let h = 6; h <= last; h++) {
      const row = series.hour(d, h);
      out += row.stock;
      sales += row.sale;
    }
    history.push({ date: dates[d], hours: last - 5, out, sales });
  }
  return history;
}

const pageOf = (array, page, size) => array.slice(page * size, (page + 1) * size);
const isAbove = (score, threshold) => score !== null && score >= Math.fround(threshold);
const activityFor = (series, day, review) => review ? series.context(day).activity : null;

function inventoryRanking(prefix, byId, params, threshold) {
  const { day, hour, horizon, review, category, promotion, risk, view, page, size } = params;
  const rows = [];
  let countOut = 0, countRisk = 0, eligible = 0;
  for (const row of prefix.hours.get(hour).bySku.values()) {
    const series = byId.get(row.product);
    const score = series.risk(day, hour, horizon);
    const activity = activityFor(series, day, review);
    const above = isAbove(score, threshold);
    countOut += Number(row.stock === 1);
    countRisk += Number(above);
    eligible += Number(score !== null);
    if (category !== null && row.category !== category) continue;
    if (promotion !== 'all' && activity !== (promotion === 'yes')) continue;
    if (view === 'prediction' && score === null) continue;
    if (risk === 'above' && !above || risk === 'below' && (score === null || above) ||
      risk === 'high' && (score === null || score < .5)) continue;
    const { product, sale, stock } = row;
    rows.push({ product, category: row.category, sale, stock, score, activity, above });
  }
  if (view === 'observed') rows.sort((a, b) => b.stock - a.stock || b.sale - a.sale || a.product - b.product);
  else rows.sort(rank);
  const results = pageOf(rows, page, size).map(row => {
    const series = byId.get(row.product);
    const { frame } = dayTrace(series, day, hour).at(-1);
    return { ...row, duration: frame.duration, status: frame.value, reference: frame.observation.lineage.sourceReference,
      history: contextBefore(series, day, hour),
      outcome: review && row.score !== null ? outcomeAt(series, day, hour, horizon, hour, true) : null };
  });
  return { countOut, countRisk, eligible, total: rows.length, page, size, results };
}

function projectedWork(signals, byId, { day, hour, capacity, queuePage, review }, explanations) {
  const rows = signals.map(signal => {
    const { product } = signal;
    const series = byId.get(product);
    const assessment = outcomeAt(series, day, signal.hour, primary, hour, false);
    const outcome = review ? outcomeAt(series, day, signal.hour, primary, hour, true) : assessment;
    return { ...signal, outcome, active: assessment.status === 'PENDING' };
  });
  // A display order for already issued work. Capacity was decided at the
  // origin. Future outcomes never enter either ranking.
  rows.sort((a, b) => Number(b.active) - Number(a.active) || rank(a, b) || a.hour - b.hour);
  const size = 8;
  const items = pageOf(rows, queuePage, size).map(item => {
    const series = byId.get(item.product);
    const { frame } = dayTrace(series, day, item.hour).at(-1);
    const bundle = buildResearchBundle(frame, item);
    const explanation = explanations?.get(series, day, item.hour, item.score) ?? null;
    return { product: item.product, hour: item.hour, active: item.active, outcome: item.outcome,
      history: contextBefore(series, day, item.hour), explanation, ...bundle };
  });
  return { horizon: primary, capacity, total: rows.length, active: rows.filter(r => r.active).length,
    page: queuePage, size, items };
}

export function intelligenceReplay(study, params) {
  const { store, product, from, day, hour, horizon, capacity, review } = params;
  const series = study.products(store).map(row => study.read(store, row.product));
  const byId = new Map(series.map(row => [row.productId, row]));
  const selected = byId.get(product);
  const prefix = dayPrefix(series, day, hour, study.locks[primary]);
  const work = selectWork(prefix, capacity);
  const alerted = new Set(work.filter(row => row.product === product).map(row => row.hour));
  const rows = dayTrace(selected, day, hour);
  const latest = rows.at(-1).frame;
  const timeline = rows.map(({ frame, events }) => {
    const h = frame.observation.lineage.hour;
    const score = selected.risk(day, h, horizon);
    return { hour: h, sale: frame.observation.payload.sale, status: frame.value, duration: frame.duration,
      quality: frame.observation.payload.quality, leftCensored: frame.leftCensored,
      episode: frame.episodeId, events: events.map(e => e.eventType), alert: alerted.has(h), alertHorizon: primary, score,
      above: isAbove(score, study.locks[horizon].threshold),
      outcome: review && score !== null ? outcomeAt(selected, day, h, horizon, hour, true) : null };
  });
  const ranking = inventoryRanking(prefix, byId, params, study.locks[horizon].threshold);
  const queue = projectedWork(work, byId, params, study.explanations);
  const active = timeline.at(-1);
  const explanation = horizon === primary && active.above ?
    study.explanations?.get(selected, day, hour, active.score) ?? null : null;
  const selectedForecasts = horizons.map(h => {
    const score = selected.risk(day, hour, h);
    return { horizon: h, score, ...study.locks[h],
      outcome: review && score !== null ? outcomeAt(selected, day, hour, h, hour, true) : null };
  });
  const trace = {
    scope: { store, product, category: selected.category, from: dates[from], date: dates[day], hour,
      asOf: latest.observation.effectiveTo, horizon, review, products: series.length },
    snapshot: latest, events: rows.at(-1).events, timeline, explanation,
    context: review ? selected.context(day) : null, history: historyThrough(selected, from, day, hour),
    behavior: contextBefore(selected, day, hour), forecasts: selectedForecasts, ranking, queue,
  };
  if (review) {
    const forecast = selectedForecasts.find(f => f.horizon === horizon);
    trace.followUp = followUp(selected, day, hour, horizon, forecast.outcome);
  }
  // A bookmark always reopens the decision-time view. Page numbers, future
  // labels, hindsight filters and machine-local model file IDs cannot enter it.
  const positionChecksum = evidenceChecksum(['retail-position-v1', study.forecastKey,
    latest.currentStateChecksum, horizon, capacity, selectedForecasts.map(f => [f.horizon, f.score]),
    work.map(w => [w.product, w.hour, w.score])]);
  return { ...trace, replayChecksum: evidenceChecksum(trace), positionChecksum };
}

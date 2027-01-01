import { z } from 'zod';

const num = z.number().finite();
const count = z.int().nonnegative();
const score = num.min(0).max(1).nullable();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const hour = count.min(6).max(21);
const horizon = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(16)]);
const day = z.iso.date();
const base = z.object({
  schemaVersion: z.literal('retail.intelligence.v1'), mode: z.literal('RESEARCH'), status: z.literal('AVAILABLE'),
  evidenceClass: z.literal('PUBLIC_RESEARCH_DATA'), evidenceStatus: z.literal('DIAGNOSTIC'),
  revision: z.string().regex(/^[0-9a-f]{40}$/), modelVersion: z.string().regex(/^freshretailnet-risk-1-[a-f0-9]{12}$/),
  release: z.object({ realDataReplay: z.literal('NOT_RUN'), groundTruthRelease: z.literal('BLOCKED'),
    businessImpactRelease: z.literal('CANDIDATE_OR_BLOCKED'), independentEvidence: z.literal(false),
    geometry: z.null(), calibration: z.null() }),
});
const lock = z.object({ method: z.string(), threshold: num.min(0).max(1), modelSha256: digest });
export const overview = base.extend({
  dataset: z.literal('Dingdong-Inc/FreshRetailNet-50K'), stores: z.array(count).min(1).max(1000),
  source: z.literal('https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K'),
  licenseUrl: z.literal('https://creativecommons.org/licenses/by/4.0/'), attribution: z.string(),
  products: count, categories: count, pairs: count, days: count, start: day, end: day, evalStart: day,
  explanations: z.boolean(),
  locks: z.object({ '1': lock, '3': lock, '6': lock, '16': lock }),
});
export const catalog = base.extend({
  store: count, products: z.array(z.object({ product: count, category: count })).min(1).max(256),
});
const outcome = z.object({ status: z.enum(['PENDING', 'HIT', 'CLEAR', 'NO_FOLLOW_UP', 'INCOMPLETE']),
  lead: count.min(1).max(24).nullable() }).refine(v => (v.status === 'HIT') === (v.lead !== null));
const behavior = z.object({ days: count, sameHourOut: count, yesterdayOut: count, outRate: score,
  mean: num.nullable(), today: num, salesVsUsual: num.nullable() });
const state = z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'UNKNOWN', 'NOT_OBSERVED', 'MISSING_DATA', 'HOLD_FOR_REVIEW']);
const slot = z.object({ hour, sale: num.nullable(), status: state, duration: count, quality: z.string(),
  leftCensored: z.boolean(), episode: z.string().nullable(), events: z.array(z.string()),
  alert: z.boolean(), alertHorizon: z.literal(3), score, above: z.boolean(), outcome: outcome.nullable() });
const page = z.object({ total: count, page: count, size: count });
const ranked = z.object({ product: count, category: count, sale: num.nullable(), stock: count.nullable(),
  score, above: z.boolean(), activity: z.boolean().nullable(), duration: count, status: state,
  reference: z.string(), history: behavior, outcome: outcome.nullable() });
const queueLinks = z.object({ decisionReference: z.string(), snapshotReference: z.string(), storeId: count,
  queue: z.literal('RESEARCH_ONLY'), executable: z.literal(false), sku: z.string() });
export const explanation = z.object({
  method: z.literal('TreeSHAP'), units: z.literal('log_odds'), modelSha256: digest,
  base: num, remaining: num, score: num.min(0).max(1), sourceReference: z.string(),
  terms: z.array(z.object({ feature: z.string().regex(/^[a-zA-Z0-9]{1,32}$/), value: num, contribution: num })).length(3),
}).refine(v => {
  const raw = v.terms.reduce((s, t) => s + t.contribution, v.base + v.remaining);
  return new Set(v.terms.map(t => t.feature)).size === 3 && Math.abs(v.score - 1 / (1 + Math.exp(-raw))) < 1e-6;
}).nullable();
const task = z.object({
  product: count, hour, active: z.boolean(), outcome, history: behavior, explanation,
  decision: z.looseObject({ decisionId: z.string(), stateReference: z.string(), storeId: count, sku: z.string(),
    score: num.min(0).max(1), threshold: num.min(0).max(1),
    priority: z.enum(['HIGH', 'REVIEW']), horizon: z.literal(3), createdEventTime: z.string(),
    sourceReference: z.string(), expiresAfterHour: hour, reasonCode: z.literal('STOCKOUT_RISK_ABOVE_THRESHOLD'),
    modelSha256: digest, releaseState: z.literal('BLOCKED_PREFLIGHT'), mode: z.literal('RESEARCH'),
    evidenceReferences: z.array(z.string()), executable: z.literal(false) }),
  alert: queueLinks.extend({ alertId: z.string(), lifecycle: z.literal('OPEN') }),
  workItem: queueLinks.extend({ status: z.literal('OPEN'), ownerGroup: z.null(), alertReference: z.string(),
    workItemId: z.string(), replayReference: z.string() }),
});
const observation = z.looseObject({
  storeId: count, productId: count, observationId: z.string(), eventTime: z.string(), effectiveTo: z.string(),
  sourceVersion: z.string(), mode: z.literal('RESEARCH'), privacyClass: z.literal('RESEARCH_AGGREGATE'),
  evidenceStatus: z.literal('DIAGNOSTIC'), releaseState: z.literal('BLOCKED_PREFLIGHT'),
  lineage: z.looseObject({ sourceReference: z.string(), split: z.enum(['train', 'eval']), row: count, date: day, hour }),
});
export const replay = base.extend({
  scope: z.object({ store: count, product: count, category: count, from: day, date: day, hour,
    asOf: z.string(), horizon, review: z.boolean(), products: count }),
  history: z.array(z.object({ date: day, hours: count, out: count, sales: num })).min(1).max(97),
  behavior, explanation, context: z.object({ activity: z.boolean(), discount: num, holiday: z.boolean() }).nullable(),
  snapshot: z.looseObject({ observation, value: state, snapshotId: z.string(), currentStateChecksum: digest,
    replayReference: z.string(), episodesToday: count, duration: count }),
  forecasts: z.array(lock.extend({ horizon, score, outcome: outcome.nullable() })).length(4),
  followUp: z.array(z.object({ date: day, hour, reference: z.string(), snapshotId: z.string(),
    status: z.enum(['IN_STOCK', 'OUT_OF_STOCK']), sale: num.nonnegative() })).max(16).optional(),
  timeline: z.array(slot).min(1).max(16), events: z.array(z.record(z.string(), z.unknown())),
  ranking: page.extend({ countOut: count, countRisk: count, eligible: count, results: z.array(ranked).max(20) }),
  queue: page.extend({ horizon: z.literal(3), capacity: count.nullable(), active: count, items: z.array(task).max(8) }),
  replayChecksum: digest, positionChecksum: digest,
}).refine(data => {
  const s = data.scope, row = data.snapshot.observation;
  const current = data.forecasts.find(f => f.horizon === s.horizon);
  if (new Set(data.forecasts.map(f => f.horizon)).size !== 4 || !current ||
    current.score !== data.timeline.at(-1)?.score) return false;
  if (data.explanation && (s.horizon !== 3 || data.explanation.score !== current.score ||
    data.explanation.score < Math.fround(current.threshold) || data.explanation.modelSha256 !== current.modelSha256 ||
    data.explanation.sourceReference !== row.lineage.sourceReference)) return false;
  if (row.storeId !== s.store || row.productId !== s.product || row.lineage.date !== s.date ||
    row.lineage.hour !== s.hour || s.asOf !== row.effectiveTo || row.sourceVersion !== data.revision ||
    data.timeline.length !== s.hour - 5 || data.timeline.some((v, i) => v.hour !== i + 6) ||
    data.history.some(r => r.date > s.date) || data.timeline.at(-1)?.status !== data.snapshot.value) return false;
  if (!s.review && (data.followUp || data.context || data.timeline.some(r => r.outcome) || data.forecasts.some(r => r.outcome) ||
    data.ranking.results.some(r => r.activity !== null || r.outcome))) return false;
  if (s.review) {
    const observed = data.followUp;
    if (!observed || data.forecasts.some(f => (f.score === null) !== (f.outcome === null))) return false;
    const expected = current.outcome;
    if (expected && ['HIT', 'CLEAR'].includes(expected.status)) {
      const next = s.horizon === 16;
      const date = next ? new Date(Date.parse(s.date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) : s.date;
      const index = row.lineage.row + Number(next);
      if (observed.length !== s.horizon || observed.some((v, i) => v.date !== date ||
        v.hour !== (next ? 6 : s.hour + 1) + i || v.reference !== 'eval:' + index + ':' + v.hour)) return false;
      const hit = observed.findIndex(v => v.status === 'OUT_OF_STOCK');
      if ((hit < 0 ? null : hit + 1 + (next ? 8 : 0)) !== expected.lead) return false;
    } else if (observed.length) return false;
  }
  return data.queue.items.every(({ alert, decision, hour, workItem, product, outcome, explanation: local }) =>
    (!local || local.score === decision.score && local.modelSha256 === decision.modelSha256 &&
      local.sourceReference === decision.sourceReference) &&
    hour <= s.hour && alert.storeId === s.store && workItem.storeId === s.store && alert.sku === String(product) &&
    decision.storeId === s.store && decision.sku === alert.sku && workItem.sku === alert.sku &&
    decision.score >= Math.fround(decision.threshold) && decision.expiresAfterHour === hour + decision.horizon &&
    alert.snapshotReference === decision.stateReference && (outcome.lead ?? 0) <= decision.horizon &&
    alert.decisionReference === decision.decisionId && alert.alertId === workItem.alertReference &&
    workItem.decisionReference === decision.decisionId && workItem.snapshotReference === decision.stateReference &&
    (s.review || (outcome.lead === null || hour + outcome.lead <= s.hour) &&
      (outcome.status !== 'CLEAR' || hour + decision.horizon <= s.hour)));
}, 'Inconsistent research prefix');
const stockout = z.object({
  date: day, start: hour, last: hour, recoveredAt: hour.nullable(), leftCensored: z.boolean(),
  episodeId: z.string().regex(/^episode:[a-f0-9]{32}$/), reference: z.string().regex(/^eval:\d{1,6}:\d{1,2}$/),
  origin: z.object({ hour, score: num.min(0).max(1), rank: count.positive().nullable(), reference: z.string() }).nullable(),
  reason: z.enum(['WARNED', 'NO_ORIGIN', 'NOT_FIRST', 'COOLDOWN', 'BELOW_THRESHOLD', 'CAPACITY', 'DISABLED']),
});
export const stockouts = base.extend(lock.shape).extend({
  view: z.literal('REVIEW_ONLY'), horizon: z.literal(3), store: count, product: count,
  capacity: count.nullable(), from: day, date: day, hour, reviewChecksum: digest,
  items: z.array(stockout).max(56),
}).refine(data => {
  if (data.from > data.date || new Set(data.items.map(e => e.episodeId)).size !== data.items.length) return false;
  return data.items.every((e, i) => {
    const prev = data.items[i - 1], source = e.reference.split(':');
    const lastKnown = e.date === data.date ? data.hour : 21;
    if (e.date < data.from || e.date > data.date || e.start > e.last || e.last > lastKnown ||
      e.leftCensored !== (e.start === 6) || source[2] !== String(e.start) ||
      e.recoveredAt !== (e.last < lastKnown ? e.last + 1 : null) ||
      prev && (prev.date > e.date || prev.date === e.date && prev.last + 1 >= e.start)) return false;
    const p = e.origin;
    if (p === null) return e.reason === 'NO_ORIGIN' || e.reason === 'NOT_FIRST';
    if (p.hour >= e.start || p.hour + data.horizon < e.start || p.hour + data.horizon > 21 ||
      p.reference !== 'eval:' + source[1] + ':' + p.hour) return false;
    if (p.rank === null) return e.reason === (p.score < Math.fround(data.threshold) ? 'BELOW_THRESHOLD' : 'COOLDOWN');
    if (p.score < Math.fround(data.threshold)) return false;
    if (data.capacity === 0) return e.reason === 'DISABLED';
    return e.reason === (data.capacity !== null && p.rank > data.capacity ? 'CAPACITY' : 'WARNED');
  });
}, 'Inconsistent stockout review');
export const evaluation = base.extend({
  view: z.literal('REVIEW_ONLY'), start: day, end: day, horizon, chosen: z.string(),
  models: z.array(z.object({ name: z.string(), n: count, positives: count, alerts: count, precision: score,
    recall: score, f1: score, prAuc: score, rocAuc: score, brier: score, ece: score, episodeRecall: score,
    medianLeadBuckets: num.nullable(), falseSignalsPerStoreDay: num, threshold: score,
    eligibleEvents: count, warnedEvents: count, missedEvents: count, seconds: num, rows: count })).length(8),
  quality: z.object({ validFraction: score, duplicates: count, missingDays: count, missingHours: count,
    unknownStock: count, counterMismatches: count, nullFields: count, overlapKeys: count }),
  total: z.object({ businessHours: count, episodes: count, inStockZero: count, salesWhileOut: count,
    recoveries: count, out: count, leftCensored: count }),
  episodes: z.object({ allEpisodes: count, firstReachable: count, noEligibleOrigin: count,
    leftCensored: count, anyOrigin: count, additionalEvents: count }),
  policyHorizon: z.literal(3),
  policies: z.array(z.object({ capacity: count.nullable(), days: count, alerts: count, hits: count,
    precision: score, episodeRecall: score, medianLeadBuckets: num.nullable(), alertsPerStoreDay: num,
    falseAlertsPerStoreDay: num, duplicates: count, missedReachable: count, eligible: count,
    exhaustedDays: count, lead1: count, lead2: count, lead3: count }).refine(p => p.exhaustedDays <= p.days &&
      p.hits === p.lead1 + p.lead2 + p.lead3 && p.hits + p.missedReachable === p.eligible)).length(5),
});

export type Overview = z.infer<typeof overview>;
export type Replay = z.infer<typeof replay>;
export type Stockout = z.infer<typeof stockout>;
export type Evaluation = z.infer<typeof evaluation>;
export type Signal = z.infer<typeof task>;
export type Outcome = z.infer<typeof outcome>;
export type Slot = z.infer<typeof slot>;
export type Horizon = keyof Overview['locks'];

export type Position = { store: number; product: number; date: string; hour: number; horizon: Horizon;
  capacity: string; checksum: string };

// A local URL is a locator, never authorization to see follow-up labels.
export function positionHref({ scope: p, queue, positionChecksum }: Replay) {
  const locator = ['v1', p.store, p.product, p.date, p.hour, p.horizon, queue.capacity ?? 'threshold', positionChecksum];
  return '?source=RESEARCH&retailAt=' + locator.join('.') + '#intelligence';
}

export function parsePosition(search: string, study: Overview): Position | 'invalid' | null {
  const query = new URLSearchParams(search);
  const raw = query.get('retailAt');
  if (raw === null) return null;
  if (query.size !== 2 || query.get('source') !== 'RESEARCH' || raw.length > 128) return 'invalid';
  const [v, store, product, date, at, h, capacity, checksum, ...extra] = raw.split('.');
  const id = /^(0|[1-9][0-9]{0,2})$/;
  if (v !== 'v1' || extra.length || !id.test(store) || !study.stores.includes(+store) ||
    !id.test(product) || +product >= study.products || !day.safeParse(date).success ||
    date < study.start || date > study.end || !id.test(at) || !hour.safeParse(+at).success ||
    !['1', '3', '6', '16'].includes(h) || !['0', '5', '10', '20', 'threshold'].includes(capacity) ||
    !digest.safeParse(checksum).success) return 'invalid';
  return { store: +store, product: +product, date, hour: +at, horizon: h as Horizon, capacity, checksum };
}

export async function getStudy<T extends z.ZodType>(path: 'overview' | 'catalog' | 'replay' | 'evaluation' | 'stockouts',
  schema: T, query: string, signal: AbortSignal, expected?: Overview): Promise<z.infer<T>> {
  const response = await fetch('/retail/intelligence/' + path + '.json?' + query,
    { signal, cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error(response.status === 409 ? 'REVISION_CHANGED' :
    response.status === 503 ? 'PUBLIC_RETAIL_NOT_READY' : 'PUBLIC_QUERY_FAILED');
  const payload = await response.json();
  if (expected && (expected.revision !== payload.revision || expected.modelVersion !== payload.modelVersion)) {
    throw new Error('REVISION_CHANGED');
  }
  const data = schema.parse(payload);
  if (expected && path === 'stockouts') {
    const report = data as z.infer<typeof stockouts>;
    const q = new URLSearchParams(query);
    const pinned = expected.locks['3'];
    if (q.get('view') !== 'review' || report.from < expected.evalStart || report.date > expected.end ||
      !expected.stores.includes(report.store) || report.modelSha256 !== pinned.modelSha256 ||
      report.method !== pinned.method || report.threshold !== pinned.threshold ||
      String(report.capacity ?? 'threshold') !== (q.get('capacity') ?? '10') ||
      (['store', 'product', 'from', 'date', 'hour'] as const).some(k => String(report[k]) !== q.get(k))) {
      throw Error('REVISION_CHANGED');
    }
  }
  if (expected && path === 'evaluation') {
    const report = data as Evaluation;
    const period = new URLSearchParams(query).get('horizon') as Horizon;
    const selected = report.models.find(m => m.name === report.chosen);
    if (report.horizon !== Number(period) || report.chosen !== expected.locks[period]?.method ||
      selected?.threshold !== expected.locks[period]?.threshold || new Set(report.models.map(m => m.name)).size !== 8 ||
      report.start !== expected.evalStart || report.end !== expected.end) throw Error('REVISION_CHANGED');
  }
  if (expected && path === 'replay') {
    const trace = data as Replay;
    if (Boolean(trace.explanation) !== (expected.explanations && trace.scope.horizon === 3 && trace.timeline.at(-1)!.above) ||
      trace.queue.items.some(item => Boolean(item.explanation) !== expected.explanations)) throw Error('REVISION_CHANGED');
    for (const forecast of (data as Replay).forecasts) {
      const pinned = expected.locks[String(forecast.horizon) as Horizon];
      if (pinned.method !== forecast.method || pinned.threshold !== forecast.threshold ||
        pinned.modelSha256 !== forecast.modelSha256) throw Error('REVISION_CHANGED');
    }
    if ((data as Replay).queue.items.some(t => t.decision.modelSha256 !== expected.locks['3'].modelSha256 ||
      t.decision.threshold !== expected.locks['3'].threshold)) throw Error('REVISION_CHANGED');
  }
  return data;
}

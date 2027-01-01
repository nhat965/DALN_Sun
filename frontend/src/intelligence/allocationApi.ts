import { z } from 'zod';
import { explanation } from './api.ts';

const count = z.int().nonnegative();
const hour = count.min(6).max(21);
const date = z.iso.date();
const probability = z.number().min(0).max(1);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const cap = count.max(10);
const model = z.string().regex(/^lgbm-\d\d-[a-f0-9]{16}$/);
export const policyIds = ['P0', 'P1', 'P2', 'P3'] as const;
const policy = z.enum(policyIds);
export type Policy = z.infer<typeof policy>;
export const policyLabel = { P0: 'Cấp từ đầu ngày', P1: 'Chia đều', P2: 'Theo lịch sử', P3: 'Thích nghi' };
export const reasons = {
  MISSING: 'Thiếu dữ liệu', UNAVAILABLE: 'Đang hết hàng', NO_SCORE: 'Thiếu dự báo',
  BELOW_THRESHOLD: 'Dưới ngưỡng', COOLDOWN: 'Chặn trùng', EXHAUSTED: 'Hết lượt',
  DEFERRED: 'Giữ lượt', ISSUED: 'Đã cấp', OPENING: 'Hết lúc mở đầu', NOT_FIRST: 'Đợt sau',
  NO_ORIGIN: 'Thiếu mốc dự báo', NEAR: 'Đúng sát giờ', EARLY: 'Đúng sớm', FALSE: 'Báo sai',
  PENDING: 'Đang chờ', INCOMPLETE: 'Thiếu nhãn', NO_WINDOW: 'Không có mốc sớm',
};
const admission = z.enum(['MISSING', 'UNAVAILABLE', 'NO_SCORE', 'BELOW_THRESHOLD', 'COOLDOWN',
  'EXHAUSTED', 'DEFERRED', 'ISSUED']);
const observedEvent = z.enum(['DATA_GAP', 'STOCK_STATUS_UNKNOWN', 'SOURCE_CONFLICT_HOLD_FOR_REVIEW',
  'STOCKOUT_STARTED', 'STOCKOUT_CONTINUED', 'REPEATED_STOCKOUT', 'PROLONGED_STOCKOUT',
  'AVAILABILITY_RECOVERED', 'SALES_WITHOUT_STOCK_CONFIRMATION']);
const clock = (day: string, h: number) => day + 'T' + String(h+1).padStart(2, '0') + ':00';
const base = z.object({
  schemaVersion: z.literal('retail.allocation.v2'), mode: z.literal('RESEARCH'),
  evidenceClass: z.literal('PUBLIC_RESEARCH_DATA'), evidenceStatus: z.literal('DIAGNOSTIC'),
  queue: z.literal('RESEARCH_ONLY'), revision: z.literal('c374e85975c82816c495acfa904cc55ab14a47d3'),
  protocolSha256: z.literal('ef6b8bc4e696b8c187c34f38a7f85b092b5dc5f2d0e1de0c3af2df880cc7922b'),
  policyVersion: z.literal('allocation-2.0.0'), selectorSha256: hash,
  release: z.object({ realDataReplay: z.literal('NOT_RUN'), groundTruthRelease: z.literal('BLOCKED'),
    businessImpactRelease: z.literal('CANDIDATE_OR_BLOCKED'), geometry: z.null(), independentEvidence: z.literal(false) }),
});
export const allocationExplanation = base.extend({
  store: count, product: count, date, hour: hour.max(18), modelVersion: model, modelSha256: hash,
  threshold: probability, score: probability.nullable(), status: z.enum(['AVAILABLE','NOT_RUN','NOT_ELIGIBLE']), explanation,
}).refine(r => {
  const x = r.explanation;
  const eligible = r.score !== null && r.score >= Math.fround(r.threshold);
  if (!eligible) return r.status === 'NOT_ELIGIBLE' && x === null;
  if (r.status === 'NOT_RUN') return x === null;
  return r.status === 'AVAILABLE' && x !== null && x.score === r.score &&
    r.modelVersion.endsWith('-'+x.modelSha256.slice(0,16)) && /^train:\d+:\d+$/.test(x.sourceReference) &&
    x.sourceReference.endsWith(':'+r.hour);
});
export function matchAllocationExplanation(frame: AllocationResult, result: z.infer<typeof allocationExplanation>) {
  const s = frame.scope;
  const row = frame.timeline[s.hour - 6];
  if (result.store !== s.store || result.product !== s.product || result.date !== s.date || result.hour !== s.hour ||
      result.selectorSha256 !== frame.selectorSha256 || result.modelVersion !== s.modelVersion ||
      result.modelSha256 !== s.modelSha256 || result.threshold !== s.threshold || result.score !== row.score ||
      result.explanation && result.explanation.sourceReference !== row.reference) throw Error('REVISION_CHANGED');
  return result;
}

export const allocationCatalog = base.extend({
  store: count, stores: z.array(count).length(898), products: z.array(z.object({ product: count, category: count })).min(1).max(256),
  dates: z.array(date).min(7).max(35), initialDate: date,
});
const outcome = z.object({
  status: z.enum(['EARLY', 'NEAR', 'FALSE', 'PENDING', 'INCOMPLETE']), lead: count.max(3).nullable(),
}).nullable();
const decision = z.object({ reason: admission, before: cap, after: cap, floor: probability.nullable(), rank: count.nullable() })
  .refine(x => x.after === x.before + Number(x.reason === 'ISSUED')).nullable();
export const tailLabels = {
  NEXT_SLOT: 'Hết ở ô thứ tư', LATER: 'Hết từ ô thứ năm', TO_CLOSE: 'Không hết đến cuối ngày',
  CLOSED: 'Không còn ô sau kỳ', UNKNOWN: 'Thiếu nhãn sau kỳ',
};
export type Tail = keyof typeof tailLabels;
export const tailKeys = Object.keys(tailLabels) as Tail[];

const tail = z.enum(['NEXT_SLOT','LATER','TO_CLOSE','CLOSED','UNKNOWN']);
function validTail(hour: number, outcome: string, onset: number | null, follow: z.infer<typeof tail> | null) {
  if (outcome !== 'FALSE') return onset === null && follow === null;
  if (hour === 18) return onset === null && follow === 'CLOSED';
  if (onset === null) return follow === 'TO_CLOSE' || follow === 'UNKNOWN';
  return follow === 'NEXT_SLOT' ? onset === hour+4 : follow === 'LATER' && onset > hour+4;
}
const reviewCheck = z.object({ product: count, hour: count.min(6).max(18), score: probability,
  outcome: outcome.unwrap(), laterOnset: hour.nullable(), followUp: tail.nullable(), decisions: z.tuple([decision.unwrap(), decision.unwrap()]) })
  .refine(x => x.decisions.some(d => d.reason === 'ISSUED') &&
    validTail(x.hour, x.outcome.status, x.laterOnset, x.followUp) &&
    (x.outcome.status === 'EARLY' ? [2,3].includes(x.outcome.lead ?? 0) : x.outcome.status === 'NEAR' ?
      x.outcome.lead === 1 : x.outcome.status === 'FALSE' ? x.outcome.lead === 0 : x.outcome.lead === null));
const origin = z.object({ score: probability.nullable(), reference: z.string().regex(/^train:\d+:\d+$/),
  decisions: z.tuple([decision, decision]), sale: z.number().nonnegative().nullable(), outcome });
const observation = origin.extend({ hour, duration: count, events: z.array(observedEvent).max(10),
  state: z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'MISSING_DATA', 'UNKNOWN', 'NOT_OBSERVED', 'HOLD_FOR_REVIEW']) });
const job = z.object({ store: count, product: count, date, hour, score: probability, threshold: probability,
  budget: z.literal(10), horizon: z.literal(3), reasonCode: z.literal('ISSUED'), policy, modelVersion: model,
  modelSha256: hash, protocolSha256: hash, policyVersion: z.literal('allocation-2.0.0'), schedule: z.array(cap).max(13),
  used: cap, before: cap, remaining: cap, floor: probability, availableAt: z.string(), sourceReference: z.string(),
  decisionId: z.string(), alertId: z.string(), workItemId: z.string(), replayReference: z.string(),
  snapshotId: z.string(), evidenceReferences: z.array(z.string()), outcome,
  queue: z.literal('RESEARCH_ONLY'), executable: z.literal(false) });
const allocation = z.object({
  policy, used: cap, remaining: cap, released: cap, exhaustedAt: hour.nullable(),
  plan: z.array(cap).length(13).nullable(), fallback: z.string().nullable(),
  curve: z.array(z.object({ hour, released: cap, before: cap, used: cap, remaining: cap })).max(13),
  work: z.array(job).max(10), checkpointSha256: hash,
}).refine(a => a.used + a.remaining === 10 && a.used === a.work.length && a.used <= a.released &&
  a.exhaustedAt === (a.work[9]?.hour ?? null) && a.curve.at(-1)?.used === a.used &&
  a.curve.at(-1)?.released === a.released &&
  (a.plan === null ? a.policy === 'P3' && !a.fallback :
    a.plan[12] === 10 && a.plan.every((v, i, plan) => v >= (plan[i-1] ?? 0))) &&
  a.curve.every((c, i, curve) => c.hour === i+6 && c.before === (curve[i-1]?.used ?? 0) &&
    c.used >= c.before && c.used <= c.released && c.remaining + c.used === 10 &&
    c.released === (a.plan?.[i] ?? (c.hour === 18 ? 10 : c.used)) &&
    c.used - c.before === a.work.filter(w => w.hour === c.hour).length) &&
  a.work.every((w, i) => w.used === i + 1 && w.policy === a.policy && w.remaining + w.used === 10 &&
    w.before === i && w.hour >= (a.work[i-1]?.hour ?? 6) && w.hour <= 18 && w.availableAt === clock(w.date, w.hour) &&
    w.score >= w.floor && w.floor >= Math.fround(w.threshold) && w.schedule.length === w.hour - 5 &&
    w.schedule.every((v,j) => v === a.curve[j]?.released)));
const scope = z.object({ store: count, product: count, date, hour, asOf: z.string(), policy, compare: policy,
  review: z.boolean(), budget: z.literal(10), horizon: z.literal(3), threshold: probability,
  modelVersion: model, modelSha256: hash, fold: count, category: count.nullable(), filter: z.string(), products: count });
const reviewDecision = z.object({ reason: z.enum(['OPENING','NOT_FIRST','NO_ORIGIN','INCOMPLETE',
  'EARLY','NEAR','DEFERRED','EXHAUSTED','COOLDOWN','BELOW_THRESHOLD']), hour: hour.nullable() });
const eligibleReason = z.enum(['ISSUED','COOLDOWN','DEFERRED','EXHAUSTED']);
const orderDecision = z.object({ reason: eligibleReason, before: cap, rank: count.positive().max(512), priority: probability });
const orderPoint = z.object({ product: count, hour: hour.max(18), score: probability, early: probability,
  decisions: z.tuple([orderDecision, orderDecision]) });
export const orderReview = base.extend({
  analysisSha256: z.literal('a149e70976b9a35f7eeef7637673f524b293cfcd230311a4395e410fd1cbd23e'),
  review: z.literal(true), scope: z.literal('EXPLORATORY_RETROSPECTIVE_ONLY'),
  baseline: z.literal('P2'), variant: z.literal('P2_EARLY'), modelVersion: model, modelSha256: hash,
  foldSha256: hash, store: count, date, product: count, hour: hour.max(18), threshold: probability,
  schedule: z.array(cap).length(13), focus: orderPoint.nullable(),
  checks: z.array(orderPoint.extend({ outcome: outcome.unwrap() })).max(20),
}).refine(r => {
  const { checks, schedule, focus } = r;
  const valid = (x: z.infer<typeof orderPoint>) => x.score >= Math.fround(r.threshold) &&
    x.decisions[0].priority === x.score && x.decisions[1].priority === Math.fround((x.score+x.early)/2);
  if (schedule[12] !== 10 || schedule.some((n,i) => n < (schedule[i-1] ?? 0)) ||
    focus && (focus.product !== r.product || focus.hour !== r.hour || !valid(focus))) return false;
  if (!checks.every((x,i) => {
    const prev = checks[i-1];
    return valid(x) && (!prev || prev.hour < x.hour || prev.hour === x.hour && prev.product < x.product) &&
      x.decisions.some(d => d.reason === 'ISSUED') && (x.outcome.status === 'FALSE' ? x.outcome.lead === 0 :
        x.outcome.status === 'NEAR' ? x.outcome.lead === 1 : x.outcome.status === 'EARLY' && [2,3].includes(x.outcome.lead ?? 0));
  })) return false;
  const current = checks.find(x => x.product === r.product && x.hour === r.hour);
  if (current ? !focus || current.early !== focus.early || current.score !== focus.score ||
      JSON.stringify(current.decisions) !== JSON.stringify(focus.decisions) : focus?.decisions.some(d => d.reason === 'ISSUED')) return false;
  return [0,1].every(side => {
    const issued = checks.filter(x => x.decisions[side].reason === 'ISSUED')
      .sort((a,b) => a.hour-b.hour || a.decisions[side].rank-b.decisions[side].rank);
    return issued.every((x,i) => x.decisions[side].before === i && i < schedule[x.hour-6]);
  });
});
export type OrderReview = z.infer<typeof orderReview>;
export function matchOrder(frame: AllocationResult, result: OrderReview) {
  const s = frame.scope, row = frame.timeline[s.hour-6];
  const side = frame.allocations.findIndex(a => a.policy === 'P2');
  const usual = result.checks.filter(x => x.decisions[0].reason === 'ISSUED');
  const original = frame.review?.checks.filter(x => x.decisions[side]?.reason === 'ISSUED');
  const focus = result.focus, decision = row.decisions[side];
  if (!s.review || !original || side < 0 || s.modelVersion !== result.modelVersion || s.modelSha256 !== result.modelSha256 ||
      result.store !== s.store || result.product !== s.product || result.date !== s.date || result.hour !== s.hour ||
      result.selectorSha256 !== frame.selectorSha256 || result.threshold !== s.threshold ||
      result.schedule.some((v,i) => frame.allocations[side].plan?.[i] !== v) ||
      (focus ? focus.score !== row.score || focus.decisions[0].reason !== decision?.reason ||
        focus.decisions[0].rank !== decision?.rank || focus.decisions[0].before !== decision?.before :
        row.score !== null && row.score >= Math.fround(s.threshold)) ||
      original.length !== usual.length || !original.every(x => usual.some(y => x.hour === y.hour && x.product === y.product &&
        y.score === x.score && x.decisions[side].before === y.decisions[0].before &&
        x.decisions[side].rank === y.decisions[0].rank && x.outcome.lead === y.outcome.lead))) throw Error('REVISION_CHANGED');
  return result;
}
const choiceTotals = z.object({ ISSUED: cap, COOLDOWN: count, DEFERRED: count, EXHAUSTED: count });
const originSummary = z.object({
  scored: count, eligible: count, choices: z.tuple([choiceTotals,choiceTotals]),
  preceding: z.object({ product: count, rank: count.min(1), reasons: z.tuple([eligibleReason,eligibleReason]) }).nullable(),
}).refine(v => v.eligible <= v.scored && v.choices.every(c => c.ISSUED+c.COOLDOWN+c.DEFERRED+c.EXHAUSTED === v.eligible));
function validSelection(s: z.infer<typeof scope>, ranking: {
  catalogIndex: number; filteredIndex: number | null; items: { product: number }[];
  total: number; page: number; size: number;
}) {
  const { total, size, page, catalogIndex, filteredIndex, items } = ranking;
  const first = size * page;
  const offset = items.findIndex(row => row.product === s.product);
  if (new Set(items.map(x => x.product)).size !== items.length || total > s.products || catalogIndex >= s.products ||
      items.length !== Math.min(size, Math.max(0, total - first))) return false;
  if (s.filter === 'all' && s.category === null && (total !== s.products || filteredIndex !== catalogIndex)) return false;
  if (filteredIndex === null) return offset === -1 && total < s.products;
  if (filteredIndex >= total || filteredIndex > catalogIndex || catalogIndex - filteredIndex > s.products - total) return false;
  const visible = filteredIndex >= first && filteredIndex < first + size;
  return visible ? offset === filteredIndex - first : offset === -1;
}

export const allocationResult = base.extend({
  originSummary: originSummary.nullable(),
  scope, positionChecksum: hash, prior: z.object({ first: date, last: date, signals: count, daySkus: count,
    mass: z.array(z.number().min(1)).length(13) }).refine(p => p.daySkus <= p.signals && p.signals <= 13*p.daySkus &&
    Date.parse(p.last) - Date.parse(p.first) === 6*86400000),
  allocations: z.tuple([allocation, allocation]), timeline: z.array(observation).min(1).max(16),
  ranking: z.object({ page: count, size: count.min(1).max(20), total: count, catalogIndex: count, filteredIndex: count.nullable(),
    items: z.array(origin.extend({ product: count, category: count, stock: count.nullable() })).max(20) }),
  review: z.object({ checks: z.array(reviewCheck).max(20), episodes: z.array(z.object({ start: hour, recovered: hour.nullable(),
    decisions: z.tuple([reviewDecision, reviewDecision]) })).max(8),
    totals: z.array(z.object({ policy, used: cap, exhaustedAt: hour.nullable(),
      counts: z.object({ EARLY: cap, NEAR: cap, FALSE: cap, INCOMPLETE: cap }) })).length(2) })
    .refine(({ checks, totals }) => new Set(checks.map(x => x.product + ':' + x.hour)).size === checks.length &&
      totals.every((total,i) => {
        const selected = checks.filter(x => x.decisions[i].reason === 'ISSUED');
        return selected.length === total.used && (selected[9]?.hour ?? null) === total.exhaustedAt &&
          Object.entries(total.counts).every(([status,n]) => n === selected.filter(x => x.outcome.status === status).length);
      })).nullable(),
}).refine(({ scope: s, timeline, review, ranking, allocations, protocolSha256, originSummary: total, prior }) =>
  prior.daySkus <= 7*s.products && prior.last < s.date && Date.parse(s.date) - Date.parse(prior.last) <= 7*86400000 &&
  (s.hour > 18 ? total === null : total !== null && total.scored <= s.products &&
    total.choices.every((c,i) => c.ISSUED === allocations[i].work.filter(w => w.hour === s.hour).length) &&
    (!total.preceding || (total.preceding.product !== s.product && total.preceding.rank < total.eligible &&
      total.preceding.rank+1 === timeline[s.hour-6]?.decisions[0]?.rank))) &&
  s.asOf === clock(s.date, s.hour) && s.modelVersion.startsWith('lgbm-'+s.fold+'-') && s.policy !== s.compare &&
  timeline.length === (s.review ? 16 : s.hour - 5) && s.review === Boolean(review) &&
  timeline.every((v, i) => v.hour === i + 6 && (s.review || v.outcome === null) &&
    (v.hour <= Math.min(s.hour, 18) ? v.decisions.every(Boolean) :
      v.outcome === null && v.score === null && v.decisions.every(d => d === null))) &&
  timeline[s.hour - 6]?.decisions.every(d => d?.rank == null || d.rank === ranking.catalogIndex + 1) &&
  validSelection(s, ranking) && ranking.items.every(r => (s.review || r.outcome === null) &&
    (s.hour <= 18 ? r.decisions.every(Boolean) : r.decisions.every(d => d === null))) &&
  allocations.every((a, i) => a.policy === (i ? s.compare : s.policy) &&
    (!review || review.totals[i]?.policy === a.policy) &&
    a.curve.length === Math.min(s.hour - 5, 13) && a.work.every(w => w.hour <= s.hour && w.store === s.store &&
      w.date === s.date && w.modelVersion === s.modelVersion && w.modelSha256 === s.modelSha256 &&
      w.protocolSha256 === protocolSha256 && w.threshold === s.threshold && (s.review || w.outcome === null))));
export const missedReasons = ['BELOW_THRESHOLD','COOLDOWN','DEFERRED','EXHAUSTED'] as const;
export const earlyCauses = ['NO_WINDOW', ...missedReasons] as const;
export const earlyStatuses = ['NEAR','MISSED'] as const;
const earlier = z.object({ reason: z.enum(['EARLY', ...earlyCauses]), hour: hour.max(18).nullable() })
  .refine(x => (x.reason === 'NO_WINDOW') === (x.hour === null)).nullable();
const timingKeys = (['A','B'] as const).flatMap(side => earlyStatuses.flatMap(status =>
  earlyCauses.map(reason => `${side}.${status}.${reason}` as const)));
const views = ['different', 'onlyA', 'onlyB', 'earlier', 'later', 'both', 'neither', 'unreachable', 'all'] as const;
const view = z.enum([...views, ...missedReasons.flatMap(reason => [`A-${reason}`,`B-${reason}`] as const), ...timingKeys]);
export type EpisodeView = z.infer<typeof view>;
export type EpisodePosition = { filter: EpisodeView; page: number };
type Cause = typeof earlyCauses[number];
type EarlyResult = typeof earlyStatuses[number];

export function earlyCount(c: Record<EpisodeView,number>, side: 'A'|'B', status: EarlyResult,
  causes: readonly Cause[] = earlyCauses) {
  return causes.reduce((n,k) => n + c[`${side}.${status}.${k}`], 0);
}

const capacityAnalysis = z.literal('1f81d490ab7ef4f8d2588411ab22f9ffa9cf1807839ce0fe877b1716b40a0ad2');
export function deadlineSeries({ latest, schedule }: { latest: number[]; schedule: number[] }) {
  let due = 0, missed = 0;
  return latest.map((n,i) => {
    due += n;
    const deficit = Math.max(0, due-schedule[i]);
    missed = Math.max(missed, deficit);
    return { hour: 6+i, latest: n, due, released: schedule[i], deficit, missed };
  });
}
const dayLimits = z.object({
  analysisSha256: capacityAnalysis, qualified: count, latest: z.array(count).length(13),
  P0: cap, P1: cap, P2: cap, schedule: z.array(cap).length(13),
}).refine(v => {
  const rows = deadlineSeries(v);
  return v.schedule.at(-1) === 10 && v.schedule.every((n,i) => n >= (v.schedule[i-1] ?? 0)) &&
    rows.at(-1)?.due === v.qualified && v.P0 === Math.min(10, v.qualified) &&
    v.P1 === v.qualified - Math.max(0, ...rows.map((r,i) => r.due - Math.ceil(10*(i+1)/13))) &&
    v.P2 === v.qualified - Math.max(...rows.map(r => r.deficit));
});
export type DayLimits = z.infer<typeof dayLimits>;
export function dayEarlyHits(c: Record<EpisodeView, number>, side: 'A'|'B') {
  return c.both + (side === 'A' ? c.onlyA : c.onlyB) - earlyCount(c, side, 'NEAR');
}

const reviewedEpisode = z.object({ product: count, category: count, start: hour,
  kind: z.enum(['onlyA', 'onlyB', 'both', 'neither', 'unreachable']),
  change: z.enum(['earlier', 'later']).nullable(),
  decisions: z.tuple([reviewDecision, reviewDecision]), early: z.tuple([earlier, earlier]) })
  .refine(x => x.decisions.every((d,i) => {
    const e = x.early[i];
    if (d.hour === null) return e === null && x.kind === 'unreachable';
    if (!e || x.kind === 'unreachable' || d.hour >= x.start) return false;
    if (e.hour !== null && ![2,3].includes(x.start - e.hour)) return false;
    if (d.reason === 'EARLY') return e.reason === 'EARLY' && e.hour === d.hour;
    return e.reason !== 'EARLY' && (d.reason !== 'NEAR' || d.hour === x.start-1);
  }));

export const episodePage = base.extend({
  capacity: dayLimits,
  review: z.literal(true), store: count, date, policy, compare: policy, modelVersion: model,
  filter: view, page: count, size: count.min(1).max(20), counts: z.record(view, count),
  items: z.array(reviewedEpisode).max(20),
}).refine(({ counts: c, items, page, size, filter, capacity, policy, compare }) =>
  c.all === c.onlyA + c.onlyB + c.both + c.neither + c.unreachable &&
  c.different === c.onlyA + c.onlyB + c.earlier + c.later &&
  (['A','B'] as const).every(side => {
    const missed = c.neither + (side === 'A' ? c.onlyB : c.onlyA);
    const arm = side === 'A' ? policy : compare;
    const early = dayEarlyHits(c, side);
    const qualified = (status: EarlyResult) => earlyCount(c,side,status,['COOLDOWN','EXHAUSTED','DEFERRED']);
    return early <= capacity[arm === 'P3' ? 'P0' : arm] &&
      early + qualified('NEAR') + qualified('MISSED') === capacity.qualified &&
      missedReasons.reduce((n,k) => n+c[`${side}-${k}`], 0) === missed &&
      earlyCount(c, side, 'MISSED') === missed &&
      earlyCount(c, side, 'NEAR') <= c.both + (side === 'A' ? c.onlyA : c.onlyB);
  }) &&
  items.every(x => !filter.includes('-') || x.decisions[filter.startsWith('A-') ? 0 : 1].reason === filter.slice(2)) &&
  items.every(x => !filter.includes('.') || x.early.some((e,i) => {
    const d = x.decisions[i];
    return e && [i ? 'B' : 'A', d.reason === 'NEAR' ? 'NEAR' : 'MISSED', e.reason].join('.') === filter;
  })) &&
  items.length === Math.min(size, Math.max(0, c[filter] - page * size)));
export const cohortLabels = {
  all: 'Tất cả cửa hàng', small: 'Tối đa 40 SKU', medium: '41 đến 70 SKU', large: 'Trên 70 SKU',
  external: 'Ngoài tập học và chọn ngưỡng',
};
const cohort = z.enum(['all','small','medium','large','external']);
export type Cohort = z.infer<typeof cohort>;
export const storeComparison = base.extend({
  review: z.literal(true), date, group: z.enum(['development','retrospective']), modelVersion: model,
  policy, compare: policy, days: z.union([z.literal(14), z.literal(21)]), cohort, cell: count.max(8).nullable(),
  stores: count.max(898), counts: z.array(count.max(898)).length(9), deltaEarly: z.int(), deltaFalse: z.int(),
  page: count, size: count.min(1).max(20), total: count.max(898),
  items: z.array(z.object({ store: count.max(897), products: count.min(1), early: z.int(), false: z.int(),
    cell: count.max(8) })).max(20),
}).refine(x => x.policy !== x.compare && x.days === (x.group === 'development' ? 21 : 14) &&
  x.counts.reduce((sum,n) => sum+n) === x.stores && x.total === (x.cell === null ? x.stores : x.counts[x.cell]) &&
  x.items.length === Math.min(x.size, Math.max(0, x.total - x.page*x.size)) &&
  new Set(x.items.map(r => r.store)).size === x.items.length &&
  x.items.every(r => r.cell === (1 - Math.sign(r.early))*3 + 1 + Math.sign(r.false) &&
    (x.cell === null || x.cell === r.cell)));
const changeKind = z.enum(['earlyGain','earlyLoss','falseSaved','falseAdded']);
export type ChangePage = { kind: z.infer<typeof changeKind>; page: number };
const change = z.object({ kind: changeKind, product: count.max(864), date, modelVersion: model,
  hour: hour.max(18), used: cap.min(1), otherReason: z.enum(['DEFERRED','COOLDOWN','EXHAUSTED']),
  onset: hour.nullable(), nearHour: hour.max(18).nullable(),
}).refine(x => x.kind === 'earlyGain' || x.kind === 'earlyLoss' ?
  x.onset !== null && [2,3].includes(x.onset-x.hour) && (x.nearHour === null || x.nearHour === x.onset-1) :
  x.onset === null && x.nearHour === null);
export type Change = z.infer<typeof change>;
export const changePage = base.extend({
  review: z.literal(true), group: z.enum(['development','retrospective']), days: count.max(21),
  store: count.max(897), date, modelVersion: model, policy, compare: policy,
  kind: changeKind, counts: z.record(changeKind, count.max(210)), page: count, size: count.min(1).max(20),
  items: z.array(change).max(20),
}).refine(x => {
  const foldFor = (d: string) => 7 * Math.floor((Date.parse(d) - Date.parse('2024-03-28')) / 604800000);
  const folds = x.group === 'development' ? [35,42,49] : [70,77];
  const c = x.counts;
  return x.policy !== x.compare && x.days === folds.length*7 && folds.includes(foldFor(x.date)) &&
    x.modelVersion.startsWith('lgbm-'+foldFor(x.date)+'-') &&
    c.earlyGain + c.falseAdded <= 10*x.days && c.earlyLoss + c.falseSaved <= 10*x.days &&
    x.items.length === Math.min(x.size, Math.max(0, c[x.kind]-x.page*x.size)) &&
    new Set(x.items.map(r => [r.date, r.product, r.onset ?? r.hour].join('.'))).size === x.items.length &&
    x.items.every(r => r.kind === x.kind && folds.includes(foldFor(r.date)) &&
      r.modelVersion.startsWith('lgbm-'+foldFor(r.date)+'-') &&
      (foldFor(x.date) !== foldFor(r.date) || x.modelVersion === r.modelVersion));
});
const delta = z.object({ delta: z.int(), perDay: z.number(), ci95: z.tuple([z.number(), z.number()]) })
  .refine(x => x.ci95[0] <= x.ci95[1]);
const changes = z.object({ early: delta, false: delta });
const results = ['issued', 'early', 'near', 'false'] as const;
const hourly = z.array(z.object({ policy, fullDays: count, fullBy12: count,
  slots: z.array(z.object({ hour, issued: count, early: count, near: count, false: count })).length(13) })).length(4)
  .refine(xs => xs.every((x,i) => x.policy === policyIds[i] && x.fullBy12 <= x.fullDays &&
    x.slots.every((s,j) => s.hour === j+6 && s.issued === s.early + s.near + s.false)));
type Hours = z.infer<typeof hourly>;
function checkedHours(byHour: Hours, days: number, summary: z.infer<typeof changes>) {
  const total = (i: number, key: 'early'|'false') => byHour[i].slots.reduce((n,x) => n+x[key], 0);
  return byHour.length === 4 && byHour.every(x => x.fullDays <= days &&
    x.slots.reduce((n,s) => n+s.issued, 0) <= 10*days) && (['early','false'] as const).every(key =>
      total(2,key) - total(0,key) === summary[key].delta && summary[key].delta/days === summary[key].perDay);
}
const pairedResults = z.object({
  coverage: z.object({ allEpisodes: count, reachable: count.min(1), opening: count, noOrigin: count,
    notFirst: count, incompleteEpisodes: count }),
  paired: z.object({ both: count, p2Only: count, p0Only: count, neither: count, nearToEarly: count,
    earlyToNear: count, bothEarly: count, bothNear: count }),
  summary: z.array(z.object({ policy, days: count.min(1), issued: count.min(1), early: count, near: count, false: count,
    precision: probability, recall: probability, budgetMiss: count, below: count, cooldown: count, deferred: count,
    missed: count, idleDays: count, medianExhaustedHour: z.number().min(6).max(18).nullable(),
    versusP0: changes.nullable() })).length(4),
  delta: changes, hourly,
});
export type PairedResults = z.infer<typeof pairedResults>;
function balanced(x: PairedResults, days: number) {
  const { coverage: c, paired: p, summary, hourly } = x;
  if (summary.length !== 4 || !checkedHours(hourly, days, x.delta) ||
    c.allEpisodes !== c.reachable + c.opening + c.noOrigin + c.notFirst + c.incompleteEpisodes ||
    p.both + p.p2Only + p.p0Only + p.neither !== c.reachable ||
    p.bothEarly + p.bothNear + p.earlyToNear + p.nearToEarly !== p.both ||
    summary[0].early + summary[0].near !== p.both + p.p0Only ||
    summary[2].early + summary[2].near !== p.both + p.p2Only) return false;
  return summary.every((s,i) => {
    const hits = s.early + s.near;
    return s.days === days && s.policy === hourly[i].policy && s.idleDays + hourly[i].fullDays <= days &&
      (s.medianExhaustedHour === null) === (hourly[i].fullDays === 0) &&
      s.missed + hits === c.reachable && s.missed === s.below + s.deferred + s.budgetMiss + s.cooldown &&
      s.precision === hits/s.issued && s.recall === hits/c.reachable &&
      results.every(k => s[k] === hourly[i].slots.reduce((n,v) => n+v[k], 0)) &&
      (i === 0 ? s.versusP0 === null : s.versusP0 && (['early','false'] as const).every(key => {
        const diff = s.versusP0![key];
        return diff.delta === s[key] - summary[0][key] && diff.perDay === diff.delta / days &&
          (i !== 2 || diff.ci95.every((limit, j) => x.delta[key].ci95[j] === limit));
      }));
  });
}
const loadKeys = ['atMostK','oneToTwoK','overTwoK'] as const;
export function priorLoadBin(pairs: number) {
  return pairs <= 70 ? loadKeys[0] : pairs <= 140 ? loadKeys[1] : loadKeys[2];
}
const priorLoad = z.union([z.object({
  status: z.literal('AVAILABLE'), scope: z.literal('EXPLORATORY_RETROSPECTIVE_ONLY'),
  analysisSha256: z.literal('e8e7e51547f8ad1ef41b658f5c96f35f9524770e72f444c8a2d1ade8d6af4673'), sha256: hash,
  switchingStores: count.max(898),
  rows: z.array(z.object({ key: z.enum(loadKeys), days: count.min(7), stores: count.min(30).max(898),
    full: count, early: delta, false: delta })).length(3),
}), z.object({ status: z.enum(['NOT_RUN', 'UNAVAILABLE']) })]);
function loadMatches(load: z.infer<typeof priorLoad>, result: PairedResults) {
  if (load.status !== 'AVAILABLE') return true;
  const { rows } = load;
  const days = result.summary[0].days;
  return rows.every((r,i) => r.key === loadKeys[i] && r.days % 7 === 0 && r.days >= 7*r.stores &&
    r.days <= days/898*r.stores && r.full <= r.days &&
    (['early','false'] as const).every(k => r[k].perDay === r[k].delta/r.days && Math.abs(r[k].perDay) <= 10)) &&
    rows.reduce((sum,r) => sum+r.days, 0) === days && rows.reduce((sum,r) => sum+r.full, 0) === result.hourly[0].fullDays &&
    (['early','false'] as const).every(k => rows.reduce((sum,r) => sum+r[k].delta, 0) === result.delta[k].delta);
}

const causeCounts = z.record(z.enum(earlyCauses), count);
const timing = z.union([z.object({
  status: z.literal('AVAILABLE'), scope: z.literal('EXPLORATORY_RETROSPECTIVE_ONLY'),
  analysisSha256: z.literal('67d6a61d70dd647948d9dfa97c1971438ad2a212f8979c5b064a455cb1c6cfb7'),
  receipts: z.array(hash).min(2).max(3),
  rows: z.array(z.object({ policy, near: causeCounts, missed: causeCounts, false: z.record(tail, count) })).length(4),
}), z.object({ status: z.enum(['NOT_RUN', 'UNAVAILABLE']) })]);

export function earlyQualified(v: z.infer<typeof causeCounts>) {
  return v.DEFERRED + v.COOLDOWN + v.EXHAUSTED;
}

function timingMatches(t: z.infer<typeof timing>, result: PairedResults) {
  if (t.status !== 'AVAILABLE') return true;
  const total = (x: Record<string,number>) => Object.values(x).reduce((sum,n) => sum+n, 0);
  const available = t.rows.map((r,i) => result.summary[i].early + earlyQualified(r.near) + earlyQualified(r.missed));
  return t.receipts.length * 898 * 7 === result.summary[0].days && t.rows.every((r,i) => {
    const s = result.summary[i];
    return r.policy === s.policy && total(r.near) === s.near && total(r.false) === s.false &&
      total(r.missed) === s.missed && available[i] === available[0] && available[i] <= result.coverage.reachable;
  });
}

const originBuckets = z.object({ noneIssued: count, issuedAllHit: count, issuedAnyFalse: count });
const contention = z.union([z.object({
  status: z.literal('AVAILABLE'), scope: z.literal('EXPLORATORY_RETROSPECTIVE_ONLY'),
  analysisSha256: z.literal('04ffaeb7385b2c8966a62f541710b6e8dfc16ddfc951396647037d1b6ac42c43'),
  policy: z.literal('P2'), receipts: z.array(hash).min(2).max(3),
  near: originBuckets, missed: originBuckets, hours: originBuckets, pairs: count,
}), z.object({ status: z.enum(['NOT_RUN','UNAVAILABLE']) })]);

function checkedContention(x: z.infer<typeof contention>, t: z.infer<typeof timing>, r: PairedResults) {
  if (x.status !== 'AVAILABLE') return true;
  if (t.status !== 'AVAILABLE' || t.receipts.length !== x.receipts.length) return false;
  const p = t.rows[2];
  const sum = (b: z.infer<typeof originBuckets>) => b.noneIssued + b.issuedAllHit + b.issuedAnyFalse;
  return p?.policy === x.policy && sum(x.near) === p.near.DEFERRED && sum(x.missed) === p.missed.DEFERRED &&
    sum(x.hours) <= r.summary[2].days*13 && x.pairs >= x.hours.issuedAnyFalse &&
    x.pairs <= Math.min(r.summary[2].false, x.near.issuedAnyFalse+x.missed.issuedAnyFalse) &&
    (['noneIssued','issuedAllHit','issuedAnyFalse'] as const).every(k => {
      const n = x.near[k]+x.missed[k];
      return x.hours[k] <= n && (n === 0) === (x.hours[k] === 0);
    });
}

const calendarLimit = z.object({ ceiling: count, additionalLoss: count, affectedDays: count });
const studyLimits = z.union([z.object({
  status: z.literal('AVAILABLE'), scope: z.literal('EXPLORATORY_RETROSPECTIVE_ONLY'), analysisSha256: capacityAnalysis,
  receipts: z.array(hash).min(2).max(3), days: count, qualified: count, noSignalDays: count,
  competingDays: count, budgetBound: count, budgetLoss: count, P1: calendarLimit, P2: calendarLimit,
}), z.object({ status: z.enum(['NOT_RUN','UNAVAILABLE']) })]);
function checkedLimits(x: z.infer<typeof studyLimits>, t: z.infer<typeof timing>, r: PairedResults) {
  if (x.status !== 'AVAILABLE') return true;
  if (t.status !== 'AVAILABLE' || t.rows.length !== 4) return false;
  const first = t.rows[0];
  return x.qualified === r.summary[0].early + earlyQualified(first.near) + earlyQualified(first.missed) &&
    x.days === r.summary[0].days && x.receipts.length * 898 * 7 === x.days &&
    x.budgetBound + x.budgetLoss === x.qualified && x.noSignalDays+x.competingDays <= x.days &&
    x.budgetBound <= 10*(x.days-x.noSignalDays) && x.budgetBound >= 10*x.competingDays &&
    x.budgetLoss >= x.competingDays && r.summary.every(row => row.early <= x.budgetBound) &&
    [x.P1, x.P2].every((c,i) => c.ceiling + c.additionalLoss === x.budgetBound &&
      c.ceiling >= r.summary[i+1].early && c.affectedDays <= c.additionalLoss &&
      c.affectedDays <= x.days-x.noSignalDays && c.additionalLoss <= 10*c.affectedDays);
}

export const findings = base.extend({
  contention, capacity: studyLimits,
  timing, priorLoad,
  group: z.enum(['development', 'retrospective']), date, modelVersion: model,
  storeReview: z.object({ store: count, days: count, products: count, both: count, p2Only: count, p0Only: count,
    neither: count, policies: z.array(z.object({ policy, issued: count, early: count, near: count, false: count,
      exhausted: count })).length(4) }),
  transfer: z.union([z.object({ status: z.literal('AVAILABLE'), days: count, stores: count,
    source: z.literal('FreshRetailNet-LT'), protocolSha256: z.literal('20bec0066c0460baf4927734df5e4fd46b338b88758ba20d04b4d00144dd49a2'),
    primarySha256: hash, threshold: probability, start: z.literal('2025-07-14'), ...pairedResults.shape })
    .refine(x => x.stores === 982 && x.days === x.stores*7 && balanced(x, x.days)),
    z.object({ status: z.enum(['NOT_RUN', 'UNAVAILABLE']) })]),
  examples: z.array(z.object({ kind: z.enum(['saved', 'lost', 'near']), store: count, product: count, date, hour, onset: hour })),
  ...pairedResults.shape,
}).refine(x => x.storeReview.days === (x.group === 'development' ? 21 : 14) &&
  balanced(x, 898*x.storeReview.days) && loadMatches(x.priorLoad, x) && timingMatches(x.timing, x) &&
  checkedContention(x.contention, x.timing, x) && checkedLimits(x.capacity, x.timing, x));

export type AllocationStudy = z.infer<typeof findings>;

export type AllocationResult = z.infer<typeof allocationResult>;
export type ReviewCheck = z.infer<typeof reviewCheck>;
export type Allocation = AllocationResult['allocations'][number];
export type Case = z.infer<typeof findings>['examples'][number];
export type AllocationPosition = Pick<AllocationResult['scope'], 'store'|'product'|'date'|'hour'|'policy'|'compare'|'review'>;
export type Decision = z.infer<typeof decision>;
export type Outcome = z.infer<typeof outcome>;

// Use the prefix that built the decision. An adaptive reserve is a score
// requirement. No particular earlier job consumed that opportunity.
export function checksBeforeDecision(data: AllocationResult, side: number) {
  const { hour, product } = data.scope;
  const row = data.timeline[hour-6];
  const decision = row.decisions[side];
  if (!decision?.before) return null;
  const { work, plan } = data.allocations[side];
  const previous = work.filter(w => w.used <= decision.before && w.hour <= hour);
  if (decision.reason === 'COOLDOWN') {
    const prior = previous.reverse().find(w => w.product === product && w.hour < hour && w.hour + 3 > hour);
    return prior ? { kind: 'suppressed' as const, checks: [prior] } : null;
  }
  if (decision.reason !== 'EXHAUSTED' && !(decision.reason === 'DEFERRED' && plan)) return null;
  const last = previous.at(-1);
  if (!last) return null;
  return last.hour === hour
    ? { kind: 'same' as const, checks: previous.filter(w => w.hour === hour) }
    : { kind: 'prior' as const, checks: [last] };
}

// A fixed plan is available before the store-day starts. Adaptive P3 has
// no promised next opening. A P3 fallback follows the fixed P1 plan.
export function nextPlannedRelease(plan: readonly number[] | null, hour: number, decision: Decision) {
  if (!plan || decision?.reason !== 'DEFERRED' || hour >= 18) return null;
  const slot = plan.findIndex((limit, i) => i+6 > hour && limit > decision.after);
  return slot < 0 ? null : { hour: slot + 6, extra: plan[slot] - decision.after };
}

export function qualifiedOrigins(data: Pick<AllocationResult, 'scope' | 'timeline'>) {
  const through = Math.min(18, data.scope.hour);
  return data.timeline.filter(row => row.hour <= through && row.score !== null &&
    row.decisions.every(d => d?.reason === 'ISSUED' || d?.reason === 'COOLDOWN' ||
      d?.reason === 'EXHAUSTED' || d?.reason === 'DEFERRED'));
}

export function allocationHref(p: AllocationPosition, checksum: string) {
  return '?source=RESEARCH&allocation=' + ['v2', p.store, p.product, p.date, p.hour, p.policy, p.compare,
    p.review ? 'review' : 'replay', checksum].join('.') + '#intelligence';
}
export function readAllocationPosition(search: string): (AllocationPosition & { checksum: string }) | 'invalid' | null {
  const q = new URLSearchParams(search);
  const raw = q.get('allocation');
  if (q.size !== 2 || q.get('source') !== 'RESEARCH' || !raw || raw.length > 140) return 'invalid';
  if (raw === 'v2') return null;
  const [v, store, product, d, h, a, b, mode, checksum, ...rest] = raw.split('.');
  if (v !== 'v2' || rest.length || !/^(0|[1-9]\d{0,2})$/.test(store) || +store > 897 ||
    !/^(0|[1-9]\d{0,2})$/.test(product) || +product > 864 || !/^(?:[6-9]|1\d|2[01])$/.test(h) ||
    !date.safeParse(d).success || !policy.safeParse(a).success || !policy.safeParse(b).success ||
    a === b || !['review', 'replay'].includes(mode) || !hash.safeParse(checksum).success) return 'invalid';
  return { store: +store, product: +product, date: d, hour: +h, policy: policy.parse(a), compare: policy.parse(b),
    review: mode === 'review', checksum };
}

export async function fetchAllocation<T extends z.ZodType>(path: 'allocation-catalog'|'allocation'|'allocation-explanation'|'allocation-findings'|'allocation-episodes'|'allocation-stores'|'allocation-changes'|'allocation-order',
  schema: T, query: string, signal: AbortSignal): Promise<z.infer<T>> {
  const response = await fetch('/retail/intelligence/' + path + '.json?' + query,
    { cache: 'no-store', credentials: 'omit', signal });
  if (!response.ok) throw Error(response.status === 409 ? 'REVISION_CHANGED' :
    response.status === 503 ? 'PUBLIC_ALLOCATION_NOT_READY' : 'BAD_SCOPE');
  const body = schema.parse(await response.json());
  verifyAllocationVersion(body, query);
  return body;
}

export function verifyAllocationVersion(body: unknown, query: string) {
  const params = new URLSearchParams(query);
  const data = body as { selectorSha256: string; modelVersion?: string; scope?: { modelVersion: string } };
  if (params.has('selector') && params.get('selector') !== data.selectorSha256 ||
      params.has('model') && params.get('model') !== (data.scope?.modelVersion ?? data.modelVersion)) {
    throw Error('REVISION_CHANGED');
  }
}

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { queryString, resource, type Query } from './contract';
import { intradayDates, isTransfer, originalRevision, scopeMatches, transferRevision } from './intradayCalendar';

const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const clock = z.iso.datetime({ precision: 0 });
const n = z.number().int().nonnegative();
const chance = z.number().min(0).max(1);
const facility = z.string().regex(/^TW-[A-F0-9]{14}$/);
const date = z.enum(intradayDates);
const sku = z.enum(['MASK-A', 'MASK-C']);
const step = n.max(60);
const filter = z.enum(['all', 'positive', 'zero', 'missing']);
export const request = z.object({ date, sku, store: facility.optional(), step: z.string().regex(/^(0|[1-9]|[1-5][0-9]|60)$/),
  page: z.string().regex(/^[1-9][0-9]{0,2}$/), q: z.string().regex(/^[A-Z0-9-]{0,17}$/), filter,
  stride: z.enum(['1','5','15','30']), review: z.enum(['0','1']) });
const header = z.object({ version: z.literal('inventory.api.1'), dataset: z.literal('tw-nhi'), precision: z.literal('SECOND'),
  index: checksum, revision: z.enum([originalRevision, transferRevision]), model: z.literal('inventory.nhi.1'),
  release: z.literal('RESEARCH_ONLY'), evidence: z.literal('PUBLIC_RESEARCH_DATA'), attribution: z.string().min(50),
  license: z.literal('Open Government Data License 1.0'), licenseUrl: z.literal('https://data.gov.tw/license'),
  source: z.literal('https://data.gov.tw/dataset/116285'), archive: z.literal('https://github.com/kiang/pharmacies') });
const scope = z.object({ step, sku, date, asOf: clock, instant: clock });
const watch = z.object({ model: checksum, total: n.positive(), budget: n.positive(), repeats: n, lookback: z.literal(5),
  target: z.literal('PUBLISHED_ZERO'), status: z.literal('EXPLORATORY'), items: z.array(z.object({
    position: n.positive(), store: facility, sku, remaining: n.positive(), risk: chance, previous: step.nullable(),
  })).min(1).max(180) });
export type WatchList = z.infer<typeof watch>;
const catalog = header.extend({ data: scope.extend({ q: z.string(), filter, total: n, page: n.positive(), size: z.literal(12),
  scoreStatus: z.enum(['TRAINING_WINDOW','EXPLORATORY','UNAVAILABLE']), scoreIndex: checksum.optional(), watch: watch.nullable(),
  counts: z.object({ positive: n, zero: n, missing: n }), fresh: z.boolean(),
  items: z.array(z.object({ store: facility, remaining: n.nullable() })).max(12) }) });
export type MinuteCatalog = z.infer<typeof catalog>;
export const drivers = {
  small: 'Loại khẩu trang trẻ em (1 nếu có)', elapsedMinutes: 'Phút từ bản tin đầu', remaining: 'Số dư hiện tại',
  change1: 'Thay đổi sau 1 bản tin', change3: 'Thay đổi sau 3 bản tin', change5: 'Thay đổi sau 5 bản tin',
  drops5: 'Lần giảm trong 5 bước', observed5: 'Bản có số dư trong 5 bước', zeros5: 'Bản báo 0 trong 5 bước',
  ageSeconds: 'Tuổi dữ liệu (giây)',
};
const explanation = z.object({ baseline: z.number(), unit: z.literal('LOG_ODDS'), features: z.array(z.object({
  key: z.enum(Object.keys(drivers) as (keyof typeof drivers)[]), value: z.number().nullable(), effect: z.number(),
})).length(10) });
const score = z.object({ namespace: z.string(), status: z.literal('EXPLORATORY'), target: z.literal('PUBLISHED_ZERO'),
  asOf: clock, cutoff: clock, horizon: z.literal(5), model: checksum, risk: chance, baseline: chance,
  budget: n.positive(), position: n.positive(), total: n.positive(), production: z.literal(false), explanation: explanation.nullable() });
const state = z.object({ storeId: facility, productId: sku, businessDate: date, knownAt: clock, eventTime: clock,
  checksum, snapshotId: z.string(), namespace: z.string(), businessTimezone: z.literal('Asia/Taipei'), ageSeconds: n,
  inventoryStatus: z.enum(['IN_STOCK','OUT_OF_STOCK_OBSERVED','UNKNOWN_INVENTORY','STALE_INVENTORY','CONFLICTED_INVENTORY']),
  lastObservation: clock, lastReported: n, repeatedPublication: z.boolean(), publicationFileSha256: checksum,
  publication: z.string().regex(/^[a-f0-9]{40}$/), onHand: n.nullable(), quantityUnit: z.literal('mask'),
  knownSales: z.null(), knownReceipts: z.null(), shelfAvailable: z.null(),
  ledger: z.object({ previousOnHand: n.nullable(), observedDelta: z.number().int().nullable(),
    unexplainedNetFlow: z.null(), knownNetFlow: z.null() }) });
const review = z.discriminatedUnion('status', [
  z.object({ status: z.literal('OBSERVED'), asOf: clock, instant: clock, onHand: n, line: n.positive(), fileSha256: checksum }),
  z.object({ status: z.literal('MISSING'), asOf: clock, instant: clock, onHand: z.null(), fileSha256: checksum }),
  z.object({ status: z.literal('OUTSIDE_WINDOW') }),
]);
const replay = header.extend({ data: scope.extend({ mode: z.enum(['AS_OF','POST_REVIEW']), store: facility,
  availabilityBasis: z.literal('ARCHIVE_TIME_PROXY'), state, review: review.optional(),
  timeline: z.array(z.object({ step, at: clock, instant: clock, fresh: z.boolean(), remaining: n.nullable() })).min(1).max(61),
  observations: z.array(z.object({ quantity: n, sourceRecordReference: z.string(), eventTime: clock, availableAt: clock,
    storeId: facility, productId: sku, quantityUnit: z.literal('mask'), lineage: z.object({ fileSha256: checksum }) })).min(1).max(61),
  score: score.nullable(), scoreIndex: checksum.optional(), scoreChanged: z.literal(true).optional(),
  scoreStatus: z.enum(['TRAINING_WINDOW', 'NO_POSITIVE_BALANCE', 'EXPLORATORY', 'UNAVAILABLE']),
  decision: z.object({ action: z.string(), state: z.enum(['DIAGNOSTIC','HOLD_FOR_REVIEW']), snapshotChecksum: checksum,
    explanation: z.string(), recommendation: z.string(), knowledgeCutoff: clock, decisionId: z.string() }).nullable(),
  alert: z.object({ alertId: z.string(), decisionReference: z.string(), lifecycle: z.literal('OPEN') }).nullable(),
  workItem: z.object({ status: z.literal('OPEN'), workItemId: z.string(), ownerGroup: z.null(),
    alertReference: z.string(), snapshotReference: z.string() }).nullable(),
  scenario: z.object({ status: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false),
    readStep: step, readAt: clock, sourceAt: clock, ageSeconds: n, carried: n.nullable(), guarded: n.nullable(),
    configuration: z.object({ stride: n, maxAge: z.literal(300) }),
    comparison: z.enum(['SAME','UNKNOWN','FALSE_ZERO','FALSE_POSITIVE_BALANCE','DIFFERENT_POSITIVE']),
    observedSnapshotChecksum: checksum, inputChecksum: checksum, outputChecksum: checksum }),
}) });
export type MinuteFrame = z.infer<typeof replay>['data'];

const sessionRow = z.object({ step, at: clock, instant: clock, fresh: z.boolean(), remaining: n.nullable(),
  risk: chance.nullable(), baseline: chance.nullable(), selected: z.boolean(), targetAt: clock.nullable(),
  targetBalance: n.nullable(), result: z.enum(['HIT','MISSED_ZERO','FALSE_ALERT','POSITIVE','MISSING','OUTSIDE_WINDOW','NO_FORECAST']) });
export type SessionRow = z.infer<typeof sessionRow>;
const session = header.extend({ data: scope.extend({ mode: z.literal('POST_REVIEW'), store: facility, scoreIndex: checksum,
  scoreStatus: z.literal('EXPLORATORY'), session: z.object({ schema: z.literal('inventory.nhi.session.1'),
    horizon: z.literal(5), model: checksum, target: z.literal('PUBLISHED_ZERO'), end: clock, rows: z.array(sessionRow).length(61) }) }) });

function useArchive<T>(route: string, args: Query, shape: z.ZodType<T>, match: (d: T) => boolean, enabled = true) {
  const uri = resource + route + '.json?' + queryString({ dataset: 'tw-nhi', ...args });
  return useQuery({ queryKey: ['inventory-intraday', uri], retry: false, enabled, staleTime: 0, gcTime: 30000,
    queryFn: async ({ signal }) => {
      const response = await fetch(uri, { signal });
      if (!response.ok) throw Error(response.status === 409 && args.session === '1' ?
        'Phiên bản đã thay đổi. Hãy đọc lại bảng điểm trước khi hậu kiểm cả buổi.' :
        response.status === 503 && isTransfer(args.date ?? '') ?
        'Thiếu chỉ mục buổi kiểm tra bổ sung. Chạy npm run retail:inventory:transfer lần lượt với prepare và build.' :
        response.status === 503 ?
        'Thiếu chỉ mục theo phút. Chạy npm run retail:inventory:intraday lần lượt với prepare và build.' :
        response.status === 404 ? 'Cơ sở chưa xuất hiện trong buổi này. Hãy chọn cơ sở khác hoặc mốc muộn hơn.' :
        'Cần chọn lại cơ sở và bản tin.');
      const result = shape.safeParse(await response.json());
      if (!result.success || !match(result.data)) throw Error('Bản tin trả về không khớp lựa chọn hoặc thời điểm phát lại.');
      return result.data;
    } });
}

export function useMorningReview(now: MinuteCatalog, frame: MinuteFrame) {
  const { store, date, sku, step, review, score } = frame;
  const { index, data: { scoreIndex, watch } } = now;
  return useArchive('intraday-replay', { date, store, sku, step: String(step), index, scoreIndex, review: '1', session: '1' },
    session, ({ index: source, revision, data: d }) => {
      const { rows, horizon, model, end } = d.session;
      const current = rows[step];
      return index === source && scoreIndex === d.scoreIndex && revision === now.revision && scopeMatches(date,revision) &&
        store === d.store && date === d.date && sku === d.sku && step === d.step && watch?.model === model &&
        d.asOf === frame.asOf && d.instant === frame.instant && rows[60].at === end &&
        current.risk === (score?.risk ?? null) && current.baseline === (score?.baseline ?? null) &&
        current.selected === !!score?.explanation && !!review &&
        (review.status === 'OUTSIDE_WINDOW' ? current.targetAt === null :
          current.targetAt === review.asOf && current.targetBalance === review.onHand) &&
        frame.timeline.every((r,i) => r.at === rows[i].at && r.remaining === rows[i].remaining &&
          r.instant === rows[i].instant && r.fresh === rows[i].fresh) &&
        rows.every((r,i) => r.step === i && r.instant <= r.at && r.at.startsWith(date) && r.instant.startsWith(date) &&
          (!i || r.at > rows[i-1].at && r.instant >= rows[i-1].instant) &&
          r.targetAt === (rows[i+horizon]?.at ?? null) && r.targetBalance === (rows[i+horizon]?.remaining ?? null) &&
          (r.risk !== null) === !!r.remaining && (r.risk === null) === (r.baseline === null) &&
          (r.result === 'NO_FORECAST') === (r.risk === null) && (!r.selected || r.risk !== null));
    }, frame.mode === 'POST_REVIEW' && !!review && !!scoreIndex && !frame.scoreChanged);
}

export function usePriorRanking(now: MinuteCatalog) {
  const { date, sku, step } = now.data;
  return useArchive('intraday-catalog', { index: now.index, date, sku, step: String(step-1) }, catalog,
    ({ index, revision, data }) => index === now.index && revision === now.revision &&
      data.date === date && data.sku === sku && data.step === step-1 && data.scoreStatus === 'EXPLORATORY' &&
      data.asOf < now.data.asOf && data.scoreIndex === now.data.scoreIndex && data.watch?.model === now.data.watch?.model,
    step > 0);
}

export function useMinutes(q: z.infer<typeof request>) {
  const { date, sku, step, page, filter, review, stride } = q;
  const matchScope = (d: z.infer<typeof scope>) =>
    d.sku === sku && d.step === Number(step) && d.date === date && d.instant <= d.asOf;
  const list = useArchive('intraday-catalog', { date, sku, step, page, q: q.q, filter }, catalog,
    ({ data: d, revision }) => scopeMatches(d.date,revision) && matchScope(d) && d.filter === filter && d.page === Number(page) && d.q === q.q &&
      (d.scoreStatus === 'EXPLORATORY') === Boolean(d.watch) && Boolean(d.watch) === !!d.scoreIndex &&
      (date === '2020-03-23') === (d.scoreStatus === 'TRAINING_WINDOW') &&
      (!d.watch || date !== '2020-03-23' && d.watch.budget === d.watch.items.length &&
        d.watch.repeats === d.watch.items.filter(r => r.previous !== null).length &&
        d.watch.items.every((r,i,a) => r.position === i+1 && (!i || a[i-1].risk >= r.risk) &&
          (r.previous === null || r.previous < d.step && r.previous >= d.step-5))) &&
      d.items.every(i => i.store.includes(q.q) && (filter === 'all' ||
        filter === (i.remaining === null ? 'missing' : i.remaining > 0 ? 'positive' : 'zero'))));
  const store = q.store ?? list.data?.data.items[0]?.store;
  const index = list.data?.index;
  const scoreIndex = list.data?.data.scoreStatus === 'UNAVAILABLE' ? 'absent' : list.data?.data.scoreIndex;
  const detail = useArchive('intraday-replay', { date, sku, step, store, review, stride, index, scoreIndex }, replay,
    ({ index: actual, data: d, revision }) => {
      const { state: s, scenario: sim, score, decision, alert, workItem, timeline } = d;
      return matchScope(d) && d.asOf === list.data?.data.asOf && d.instant === list.data?.data.instant && actual === index &&
        revision === list.data?.revision && scopeMatches(d.date,revision) &&
        s.namespace === ['tw-nhi', revision, store, sku, 'NHI'].join(':') &&
        d.store === store && s.storeId === store && s.productId === sku && s.businessDate === date &&
        s.knownAt === d.asOf && s.eventTime === d.instant && s.lastObservation <= d.instant &&
        d.observations.every(r => r.availableAt <= d.asOf && r.eventTime <= r.availableAt && r.storeId === store && r.productId === sku) &&
        timeline.length === d.step + 1 && timeline.at(-1)?.at === d.asOf && timeline.at(-1)?.remaining === s.onHand &&
        timeline.every((v,i) => v.step === i && v.instant <= v.at && v.at <= d.asOf && (!i || v.at > timeline[i-1].at)) &&
        sim.observedSnapshotChecksum === s.checksum && sim.configuration.stride === Number(stride) &&
        sim.readAt === timeline[sim.readStep]?.at && sim.carried === timeline[sim.readStep]?.remaining &&
        (d.mode === 'POST_REVIEW') === (review === '1') && !!d.review === (review === '1') &&
        (!d.review || d.review.status === 'OUTSIDE_WINDOW' || d.review.asOf > d.asOf) &&
        (d.scoreStatus === 'EXPLORATORY') === Boolean(score) && Boolean(score) === !!d.scoreIndex &&
        (!d.scoreChanged || d.scoreStatus === 'UNAVAILABLE') &&
        (decision?.action !== 'MONITOR_STOCKOUT_RISK' || !!score && score.position <= score.budget) &&
        (!score || (score.namespace === s.namespace && score.asOf === d.asOf && score.cutoff < d.asOf &&
          d.scoreIndex === list.data?.data.scoreIndex && score.model === list.data?.data.watch?.model &&
          !!score.explanation === (score.position <= score.budget) && score.position <= score.total)) &&
        (!decision ? !alert && !workItem : decision.knowledgeCutoff === d.asOf && decision.snapshotChecksum === s.checksum &&
          alert?.decisionReference === decision.decisionId && workItem?.alertReference === alert.alertId &&
          workItem.snapshotReference === s.snapshotId);
    }, !!store && !!index && !list.isError);
  return { list, detail, store };
}

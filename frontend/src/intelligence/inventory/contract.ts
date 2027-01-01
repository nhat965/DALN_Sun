import { z } from 'zod';
import { useQuery } from '@tanstack/react-query';

const number = z.number().finite();
const optionalNumber = number.nullable();
const day = z.iso.date();
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const Dataset = z.enum(['set-c', 'set-d', 'set-a', 'test-shop', 'bhagwati']);
export const sourceNames = { 'set-c': 'Set C · Tồn theo ngày', 'set-d': 'Set D · Khoảng tồn', 'set-a': 'VN2 · Bán theo tuần',
  'test-shop': 'LemeBase · Sổ kho tuần', bhagwati: 'Bhagwati · Bán và chu kỳ nhập' };
export const isWeekly = (dataset: string) => ['set-a', 'test-shop'].includes(dataset);
const store = z.object({ store: id, first: day, products: number });
export const stores = z.object({ index: digest, revision: z.string().regex(/^(?:[a-f0-9]{40}|zenodo-15206458)$/), stores: z.array(store).min(1), first: day, last: day });
export const statusLabels = {
  IN_STOCK: 'Còn hàng', LOW_STOCK_CANDIDATE: 'Nguy cơ thiếu', OUT_OF_STOCK_OBSERVED: 'Tồn bằng 0',
  OUT_OF_STOCK_CANDIDATE: 'Cờ thiếu hàng', NEGATIVE_INVENTORY: 'Tồn âm', STALE_INVENTORY: 'Dữ liệu cũ',
  CONFLICTED_INVENTORY: 'Mâu thuẫn', UNKNOWN_INVENTORY: 'Chưa rõ tồn',
};
export const qualityLabels = { OBSERVED: 'Có số tồn', MISSING: 'Thiếu số tồn', STALE: 'Đã cũ', CONFLICT: 'Mâu thuẫn', UNVERIFIED_FLOW: 'Cần tách giao dịch', LEDGER_ONLY: 'Số dư theo sổ',
  AVAILABILITY_ONLY: 'Chỉ có cờ khả dụng', SALES_ONLY: 'Chỉ có lượng bán' };
export const issueLabels: Record<string, string> = {
  NEGATIVE_INVENTORY: 'Tồn kho âm', ZERO_ON_HAND_WITH_SALES: 'Có bán và tồn bằng 0',
  SALES_WITHOUT_INVENTORY_COVERAGE: 'Có bán, thiếu số tồn', INVENTORY_DROP_UNEXPLAINED: 'Chưa rõ nguyên nhân giảm',
  INCOMPLETE_FLOW: 'Thiếu số lượng giao dịch',
  INVENTORY_INCREASE_UNEXPLAINED: 'Chưa rõ nguyên nhân tăng', RETURN_NET_AMBIGUOUS: 'Chưa tách được hàng trả',
  SLOW_MOVING_PRODUCT_CANDIDATE: 'Có dấu hiệu bán chậm', EXCESS_INVENTORY_CANDIDATE: 'Có thể dư hàng',
  REPEATED_STOCKOUT: 'Nhiều lần về 0', STALE_INVENTORY: 'Chậm cập nhật', SHELF_STOCK_CONFLICT: 'Kệ trống, kho còn',
  CONFLICTING_INVENTORY_SOURCES: 'Nguồn tồn mâu thuẫn', OVERLAPPING_STOCK_INTERVAL: 'Chồng khoảng tồn',
};
export const actionLabels: Record<string, string> = {
  VERIFY_STOCK_LEVEL: 'Kiểm đếm tồn kho', INSPECT_DATA_CONFLICT: 'Xác minh mâu thuẫn', CHECK_INVENTORY_RECORD: 'Đối chiếu sổ kho',
  MONITOR_STOCKOUT_RISK: 'Theo dõi nguy cơ thiếu hàng', REVIEW_MISSING_COVERAGE: 'Kiểm tra nguồn tồn',
  CHECK_SHELF_AVAILABILITY: 'Kiểm tra kệ', REVIEW_REPLENISHMENT: 'Xem lại lịch bổ sung',
  REVIEW_EXCESS_INVENTORY: 'Rà soát tồn dư', REVIEW_NEGATIVE_INVENTORY: 'Xác minh tồn âm',
};
export const priorities = { REVIEW: 'Chờ xác minh', HIGH: 'Cao', MEDIUM: 'Vừa', LOW: 'Thấp' };
const reviewFields = {
  due: z.boolean(), cadence: id, nextReview: day,
  action: id, reasonCode: id, recommendation: z.string(), priority: z.enum(Object.keys(priorities) as (keyof typeof priorities)[]),
};
const status = z.enum(Object.keys(statusLabels) as (keyof typeof statusLabels)[]);
const quality = z.enum(Object.keys(qualityLabels) as (keyof typeof qualityLabels)[]);
const product = z.object({
  productId: id, categoryId: id, channelId: id, inventoryStatus: status, sourceQuality: quality,
  onHand: optionalNumber, sales: optionalNumber, ageDays: optionalNumber, threshold: optionalNumber,
  velocity: optionalNumber, expectedShortfall: optionalNumber, shortfallShare: optionalNumber, coveragePeriods: optionalNumber,
  issues: z.array(id), review: z.object(reviewFields).nullable(), rank: optionalNumber,
});
export type Product = z.infer<typeof product>;
const staleGroup = z.object({
  lastSeen: day, ageDays: number.int().positive(), outsideWindow: z.boolean(),
  products: number.int().positive(), due: number.int().nonnegative(), proposed: number.int().nonnegative(),
}).refine(g => g.proposed <= g.due && g.due <= g.products);
export const listing = z.object({
  store: id, date: day, page: number, size: number, total: number, items: z.array(product).max(50),
  categories: z.array(id), issues: z.array(id), budget: number, proposed: number, deferred: number, urgentAboveCapacity: number,
  salesGaps: z.object({ 'no-prior': number.int().nonnegative(), interrupted: number.int().nonnegative() }).nullable(),
  staleGroups: z.array(staleGroup).max(900).nullable(),
  noSaleChanges: z.object({ increases: number.int().nonnegative(), decreases: number.int().nonnegative(),
    proposed: number.int().nonnegative() }).nullable(),
  workGroups: z.array(z.object({ action: id, proposed: number, deferred: number, monitoring: number, total: number })).max(32),
  counts: z.object({ recordedSales: number, positiveSales: number, availabilityOnly: number, products: number, uniqueProducts: number, observed: number, zero: number, risk: number, assessable: number, unassessed: number, negative: number,
    missing: number, stale: number, alerts: number, work: number, due: number, monitoring: number, urgent: number }),
  trend: z.array(z.object({ date: day, products: number, observed: number, zero: number })),
}).refine(v => !v.staleGroups || v.staleGroups.every(g => span(g.lastSeen, v.date) === g.ageDays) &&
  new Set(v.staleGroups.map(g => g.lastSeen)).size === v.staleGroups.length &&
  v.staleGroups.reduce((n, g) => n + g.products, 0) === v.counts.stale &&
  v.staleGroups.reduce((n, g) => n + g.proposed, 0) <= v.proposed);
export type Listing = z.infer<typeof listing>;
const period = z.object({ day, stock: optionalNumber, sales: optionalNumber, status, delta: optionalNumber, residual: optionalNumber,
  returns: optionalNumber, availability: optionalNumber, issues: z.array(id), forecast: optionalNumber, action: id.nullable(), threshold: optionalNumber });
const explanation = z.object({ base: number, remainder: number, drivers: z.array(z.object({
      feature: id, value: optionalNumber, logOdds: number,
    })).length(2) });
const probability = number.min(0).max(1);
const nonnegative = number.int().nonnegative();
const queueMember = z.object({
  productId: id, channelId: id, rank: number.int().positive().nullable(),
  priority: reviewFields.priority, action: id, reason: id, shortfallShare: probability.nullable(),
});
const reach = z.object({ cases: nonnegative, pairs: nonnegative }).refine(r => r.pairs <= r.cases);
export const dueJob = queueMember.extend({ rank: number.int().positive(), inventoryStatus: status, onHand: optionalNumber,
  sales: optionalNumber, issues: z.array(id), threshold: optionalNumber });
export const rotation = z.object({
  version: z.literal('inventory.rotation.1'), reference: z.literal('inventory.review.1.3'),
  dataset: z.enum(['set-c', 'set-d']), store: id, date: day, from: day, week: day, index: digest,
  view: digest.nullable(), inputChecksum: digest, outputChecksum: digest, replayReference: z.string(),
  assumptions: z.tuple([z.literal('PERIOD_CLOSE_ASSUMED'), z.literal('MONDAY_RESET'),
    z.literal('PROPOSALS_ONLY'), z.literal('NO_CONFIRMATION')]),
  budget: z.union([z.literal(5), z.literal(10), z.literal(20)]), slots: nonnegative, dueCases: nonnegative,
  status: z.literal('SIMULATION_ONLY'), changesPriority: z.literal(false), assigned: z.literal(false),
  arm: z.literal('guarded'), deterministic: z.literal(true), seed: z.null(),
  days: z.array(z.object({ date: day, due: nonnegative, slots: nonnegative, original: reach, proposed: reach,
    changes: z.array(z.object({ repeated: dueJob, added: dueJob })).max(20) })).min(1).max(7),
}).refine(r => {
  if (new Date(r.week).getUTCDay() !== 1 || r.from < r.week || span(r.week,r.date) > 6 ||
      r.days.at(-1)?.date !== r.date) return false;
  let slots = 0;
  for (const [i,d] of r.days.entries()) {
    slots += d.slots;
    if (d.date !== offset(r.from,i) || d.slots !== Math.min(d.due, r.budget) || d.proposed.cases > slots ||
        d.proposed.cases > r.dueCases || d.original.cases > d.proposed.cases || d.original.pairs > d.proposed.pairs ||
        !i && d.changes.length || d.changes.length > d.slots ||
        new Set(d.changes.flatMap(c => [c.repeated.rank, c.added.rank])).size !== d.changes.length*2 ||
        d.changes.some(({ repeated: a, added: b }) => a.rank > d.slots || b.rank <= d.slots || b.rank > d.due ||
          a.productId === b.productId && a.channelId === b.channelId || a.reason !== b.reason ||
          a.action !== b.action || a.priority !== b.priority || a.shortfallShare !== b.shortfallShare)) return false;
  }
  return slots === r.slots;
});
export type Rotation = z.infer<typeof rotation>;
export const inspection = z.object({
  version: z.literal('inventory.inspection.1'), store: id, date: day, sku: id, channel: id, snapshot: digest,
  budget: z.union([z.literal(5), z.literal(10), z.literal(20)]), due: nonnegative, monitoring: nonnegative,
  review: z.object({
    decisionId: z.string(), workItemId: z.string(), selected: queueMember, peer: queueMember.nullable(),
    position: z.enum(['proposed', 'deferred', 'monitoring']),
    reason: z.enum(['PRIORITY', 'SHORTFALL_SHARE', 'STABLE_ORDER']).nullable(),
    ahead: z.object({ higherPriority: nonnegative, largerShare: nonnegative, stableOrder: nonnegative }),
    previous: z.object({ from: day, periods: nonnegative.max(27), sameReason: nonnegative, last: day.nullable() }),
  }).nullable(),
}).refine(({ date, sku, channel, budget, due, review }) => {
  if (!review) return true;
  const { ahead, previous, peer, reason, selected, position } = review;
  const rank = selected.rank;
  return selected.productId === sku && selected.channelId === channel && (rank === null || rank <= due) &&
    position === (rank === null ? 'monitoring' : rank <= budget ? 'proposed' : 'deferred') &&
    ahead.higherPriority + ahead.largerShare + ahead.stableOrder === (rank ?? 1) - 1 &&
    Boolean(peer) === (rank !== null && due > budget) && Boolean(reason) === Boolean(peer) &&
    (!peer || peer.rank === (position === 'proposed' ? budget + 1 : budget) &&
      (peer.productId !== sku || peer.channelId !== channel)) &&
    previous.from <= date && previous.sameReason <= previous.periods && (previous.last === null) === !previous.sameReason &&
    (!previous.last || previous.from <= previous.last && previous.last < date);
});
const balanceRisk = z.union([
  z.object({ status: z.enum(['OUTSIDE_STUDY', 'INELIGIBLE', 'INDEX_NOT_READY']) }),
  z.object({ status: z.literal('AVAILABLE'), version: z.literal('inventory.balance-risk.1'), snapshot: digest,
    origin: day, target: z.literal('NEXT_ZERO_BALANCE'), mode: z.literal('EXPLORATORY'), changesPriority: z.literal(false),
    checksum: digest, model: digest, modelSha256: digest, trainingCutoff: day, calibrationCutoff: day,
    risk: probability, baseline: probability, support: number.int().nonnegative(), threshold: probability,
    historical: z.object({ first: day, last: day, evaluated: number.int().positive(), hits: number.int().nonnegative(),
      crossed: number.int().nonnegative() }), crossed: z.boolean(), explanation,
  }).refine(v => v.trainingCutoff <= v.calibrationCutoff && v.calibrationCutoff <= v.origin &&
    v.historical.first <= v.historical.last && v.historical.last < v.origin &&
    v.historical.hits <= v.historical.crossed && v.historical.crossed <= v.historical.evaluated &&
    v.crossed === (v.risk >= v.threshold)),
]);
const predicted = z.object({
  status: z.enum(['AVAILABLE', 'OUTSIDE_STUDY', 'UNSUPPORTED', 'INDEX_NOT_READY']),
  version: z.literal('inventory.forecast.1').optional(),
  target: z.enum(['NEXT_UNAVAILABLE_WEEK', 'NEXT_ZERO_BALANCE', 'NEXT_ZERO_LEDGER_WEEK']).optional(), checksum: digest.optional(),
  current: z.array(z.object({
    day, horizon: z.union([z.literal(1), z.literal(7)]), cutoff: day, model: digest, digests: z.record(id, digest),
    point: number, hurdle: number, q10: number, q50: number, q90: number, risk: number.min(0).max(1).nullable(),
    sensitivity: z.object({ observed: number.nonnegative(), priorCount: number.int().min(0).max(28),
      matched: number.int().min(0).max(28), scenario: optionalNumber, upperBound: z.null(), evidence: z.literal('EXPLORATORY') }).nullable(),
    explanation: explanation.nullable(),
  })).max(2),
  timeline: z.array(z.object({ day, mean: number, median: number, risk: optionalNumber })).max(180),
});
const count = number.int().min(0).max(180);
const comparisonRow = z.object({
  day, peers: number.int().nonnegative(), multiple: number.int().positive().nullable(),
  supporting: number.int().positive().nullable(), stores: number.int().positive().nullable(),
  sales: number.int().positive(), drop: number.int(), matches: z.boolean().nullable(),
}).refine(r => r.multiple === null ? r.supporting === null && r.stores === null && r.matches === null :
  r.peers >= 5 && r.supporting !== null && r.stores !== null && r.stores >= 3 && r.stores <= r.supporting &&
  r.supporting <= r.peers && 2*r.supporting > r.peers && r.matches === (r.sales*r.multiple === r.drop));
const comparison = z.discriminatedUnion('status', [
  z.object({ version: z.literal('inventory.stock-comparison.1'), status: z.literal('INDEX_NOT_READY') }),
  z.object({ version: z.literal('inventory.stock-comparison.1'), status: z.literal('DIAGNOSTIC'),
    scope: z.literal('SAME_DAY_OTHER_STORES_AND_PRODUCTS'), conversion: z.null(), protocol: digest,
    source: digest, index: digest, snapshot: digest, examples: z.array(comparisonRow).max(180) }),
]);
const calendarCount = number.int().nonnegative();
const calendar = z.discriminatedUnion('status', [
  z.object({ version: z.literal('inventory.calendar-check.1'), status: z.literal('INDEX_NOT_READY') }),
  z.object({ version: z.literal('inventory.calendar-check.1'), status: z.literal('EXPLORATORY'),
    scope: z.literal('SAME_DATE_OTHER_STORES'), conversion: z.null(), protocol: digest,
    source: digest, index: digest, snapshot: digest, examples: z.array(z.object({
      day, boundary: z.boolean(), daysUntil: number.int().min(1).max(35), sales: calendarCount, delta: number.int(),
      changed: z.boolean(), matches: z.boolean().nullable(), stores: calendarCount, peers: calendarCount, count: calendarCount,
    }).refine(r => r.count <= r.peers && r.stores <= r.peers &&
      r.changed === (r.delta !== 0) && r.matches === (r.sales > 0 ? -r.delta === r.sales * r.daysUntil : null))).max(180) }),
]);
const alignment = z.object({
  calendar: calendar.optional(), comparison: comparison.optional(),
  version: z.literal('inventory.sales-identity.1'), evidence: z.literal('DIAGNOSTIC'), assumption: z.literal('ONE_FOR_ONE'),
  from: day, through: day, eligible: count, exact: count, larger: count, smaller: count,
  latest: z.object({ day, opening: number, closing: number, sales: number.positive(), delta: number, snapshot: z.string() }).nullable(),
}).refine(v => v.eligible === v.exact + v.larger + v.smaller && (v.latest === null) === (v.eligible === v.exact) &&
  (!v.latest || v.from <= v.latest.day && v.latest.day <= v.through && v.latest.closing - v.latest.opening === v.latest.delta));
const timeWindow = z.tuple([day, day]);
const staleProof = z.object({
  version: z.literal('inventory.age.1'), imputed: z.literal(false), snapshot: digest,
  outsideWindow: z.boolean(), ageDays: number.int().positive(),
  prior: z.object({ day, stock: number, snapshot: digest, observationId: z.string().regex(/^obs:[a-f0-9]{32}$/),
    checksum: digest, fileSha256: digest, sourceRecordReference: z.string().regex(/^(set-c\/daily|test-shop\/history)\.parquet#[1-9]\d*$/) }),
});
export const evidence = z.object({
  version: z.literal('inventory.evidence.1'), mode: z.literal('AS_OF'), clock: z.literal('PERIOD_CLOSE_ASSUMED'),
  store: id, sku: id, channel: id, date: day, actualAvailabilityTimes: z.null(), timezone: z.null(),
  windowDigest: digest, checksum: digest, files: z.record(z.string(), digest), stale: staleProof.optional(),
  periods: z.array(z.object({ day, stock: optionalNumber, sales: optionalNumber, status,
    windowStart: day, windowDigest: digest, checksum: digest,
    sources: z.array(z.object({
      observationId: z.string(), sourceRecordReference: z.string(), kind: id,
      effectiveFrom: day, availableAt: day, checksum: digest, valueStatus: id, quantity: optionalNumber,
      quantityUnit: z.enum(['selling-unit', 'reported-stock-unit', 'flag']),
    })).max(900),
  })).min(1).max(28),
}).refine(v => v.periods.at(-1)?.day === v.date && v.periods.at(-1)?.checksum === v.checksum &&
  v.periods.at(-1)?.windowDigest === v.windowDigest && v.periods.every((p, i) => p.windowStart <= p.day &&
  (!i || v.periods[i-1].day < p.day) && p.sources.every(r => r.effectiveFrom <= p.day &&
    r.availableAt === p.day && Object.hasOwn(v.files, r.sourceRecordReference.split('#')[0]))));
const units = z.object({
  stockUnit: z.literal('reported-stock-unit'), salesUnit: z.literal('selling-unit'),
  conversion: z.null(), unitAssumption: z.literal('ONE_FOR_ONE_UNVERIFIED'),
});
const gap = z.object({
  version: z.literal('inventory.gap-review.1'), kind: z.enum(['no-prior', 'interrupted']),
  prior: z.object({ day, stock: number.int(), snapshot: digest, sourceRecordReference: z.string().regex(/^set-d\/stock\.parquet#[1-9]\d*$/) }).nullable(),
  equal: z.boolean().nullable(), status: z.literal('DIAGNOSTIC'), imputed: z.literal(false), snapshot: digest,
}).refine(g => (g.kind === 'no-prior') === (g.prior === null));
const followup = z.object({
  horizon: z.literal(7), observedDays: number.int().min(0).max(7), truncated: z.boolean(),
  first: z.object({ day, stock: number.int() }).nullable(),
}).refine(r => r.truncated === (r.observedDays < r.horizon));
export const detail = z.object({
  gap: gap.optional(), stale: staleProof.optional(),
  dailyPlanning: z.object({ allowed: z.boolean(), canEstimate: z.boolean(), eligibleHistory: count, totalHistory: count })
    .refine(p => p.eligibleHistory <= p.totalHistory && (!p.canEstimate || p.allowed)).nullable(),
  alignment: alignment.nullable(),
  predictions: predicted, balanceRisk: balanceRisk.optional(),
  mode: z.enum(['AS_OF', 'POST_REVIEW']), first: day, asOf: day, history: z.array(period).min(1).max(180),
  review: z.object({ coverage: followup.optional(), complete: z.boolean(), realizedSales: optionalNumber, auditFlag: optionalNumber,
    outcomes: z.array(z.object({ day, stock: optionalNumber, sales: optionalNumber, availability: optionalNumber })), horizon: number }).optional(),
  state: z.object({
    datasetId: Dataset, storeId: id, productId: id, channelId: id, categoryId: id, businessDate: day, timePrecision: z.enum(['DAY', 'WEEK']),
    checksum: digest, sourceRevision: z.string(), sourceQuality: quality, inventoryStatus: status, knownSales: optionalNumber,
    knownReturns: optionalNumber, onHand: optionalNumber, lastObservation: day.nullable(), ageDays: optionalNumber,
    availabilityFlag: optionalNumber, issues: z.array(id), qualityFlags: z.array(id), windowStart: day, windowDigest: digest,
    ledger: z.object({ status: id, comparisonUnits: units.optional(), knownNetFlow: optionalNumber, observedDelta: optionalNumber, previousOnHand: optionalNumber,
      partialAmounts: z.record(id, number).optional(), unexplainedNetFlow: optionalNumber, missingFlows: z.array(id), flows: z.record(z.string(), optionalNumber) }),
    forecast: z.object({ status: id, comparisonUnits: units.optional(), modelVersion: z.string(), threshold: optionalNumber, velocity: optionalNumber, observations: number,
      historicalExceedance: optionalNumber, periods: number, censoredPeriods: number, blocks: number,
      salesEstimate: optionalNumber, expectedShortfall: optionalNumber, shortfallShare: optionalNumber, coveragePeriods: optionalNumber,
      policy: z.object({ serviceLevel: number, horizon: number }) }),
  }),
  anomalies: z.array(z.object({ anomalyType: id, anomalyId: z.string(), timeWindow, knowledgeCutoff: day, windowDigest: digest, severity: z.enum(Object.keys(priorities) as (keyof typeof priorities)[]), group: id,
    recommendedVerification: z.string(), possibleExplanations: z.array(z.string()) })),
  decision: z.object({ ...reviewFields, timeWindow, windowDigest: digest, state: id, decisionId: z.string(), caseReference: z.string(), alternatives: z.array(z.string()) }).nullable(),
  alert: z.object({ alertId: z.string(), lifecycle: z.literal('OPEN') }).nullable(),
  workItem: z.object({ workItemId: z.string(), status: z.literal('OPEN'), ownerGroup: z.null() }).nullable(),
  observations: z.array(z.object({ kind: id, quantity: optionalNumber, sourceRecordReference: z.string(), availableAt: day,
    effectiveFrom: day, valueStatus: id, checksum: digest, lineage: z.object({ fileSha256: digest }) })),
});
export type Detail = z.infer<typeof detail>;
export type Selection = { index?: string; revision?: string; dataset: keyof typeof sourceNames; store: string; date: string; sku?: string; channel?: string };
export type Query = Record<string, string | undefined>;
export type Navigate = (change: Query, push?: boolean) => void;
export const queryString = (params: Query) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  return search.toString();
};
export const fmt = (n: number | null, digits = 2) => n === null ? '—' : n.toLocaleString('vi-VN', { maximumFractionDigits: digits });
export const asDate = (day: string) => day.split('-').reverse().join('/');
export const offset = (date: string, n: number) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
export const span = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;
export const resource = '/retail/inventory/v1/';
const header = z.object({ version: z.literal('inventory.api.1'), dataset: Dataset, revision: z.string(), index: digest,
  release: z.literal('RESEARCH_ONLY'), evidence: z.literal('PUBLIC_RESEARCH_DATA'), model: z.literal('inventory.ledger.1.1'),
  comparisonUnits: units.optional() });
const errors: Record<string, string> = {
  INDEX_NOT_READY: 'Chưa đọc được chỉ mục. Kiểm tra nguồn rồi chạy npm run retail:inventory:build.',
  INVENTORY_BUSY: 'Đang có nhiều yêu cầu xem cửa hàng. Hãy thử lại sau giây lát.',
  INVENTORY_DISABLED: 'Mở SmartStore bằng lệnh npm run retail:inventory:dev để dùng nguồn tồn kho.',
  CHANNEL_REQUIRED: 'Mã hàng này có nhiều kênh. Chọn dòng có kênh tương ứng trong danh sách sản phẩm.',
  STORE_NOT_FOUND: 'Mã cửa hàng không có trong nguồn này.', PRODUCT_NOT_FOUND: 'Chưa thấy mã hàng ở cửa hàng và ngày đã chọn.',
  DATE_OUT_OF_RANGE: 'Ngày nằm ngoài lịch của nguồn.', INVALID_QUERY: 'Bộ lọc hoặc phạm vi ngày không hợp lệ.',
  STALE_SELECTION: 'Chỉ mục đã đổi. Hãy mở lại nguồn.', INVALID_SCENARIO: 'Thông số mô phỏng không hợp lệ.',
  BLOCKED_EVIDENCE: 'Cần số tồn đáng tin cậy để bắt đầu mô phỏng.', NO_SALES_HISTORY: 'Thiếu lịch sử bán. Hãy nhập giả định nhu cầu.',
};
export async function fetchInventory<T>(route: string, q: Query, schema: z.ZodType<T>, signal: AbortSignal, body?: unknown): Promise<T> {
  const result = await fetch(resource + route + '.json?' + queryString(q), body === undefined ? { signal } :
    { signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const value = await result.json();
  if (!result.ok) throw new Error(errors[value.code] ?? 'Không truy vấn được dữ liệu. Vui lòng thử lại.');
  const envelope = header.safeParse(value);
  const payload = schema.safeParse(value.data);
  if (!envelope.success || envelope.data.dataset !== q.dataset || !payload.success ||
      q.index && q.index !== envelope.data.index) throw new Error('Phản hồi không khớp nguồn hoặc phiên bản đã chọn.');
  const source = envelope.data;
  const data = value.data;
  const mismatch = () => { throw new Error('Kết quả không khớp cửa hàng, ngày chốt hoặc phiên bản dữ liệu.'); };
  if ((source.dataset === 'set-c') !== Boolean(source.comparisonUnits)) mismatch();
  if ((q.revision && source.revision !== q.revision) || (q.dataset === 'bhagwati') !== (source.revision === 'zenodo-15206458')) mismatch();
  if (route === 'stores' && (data.index !== source.index || data.revision !== source.revision)) mismatch();
  if (route === 'queue-comparison' && (data.dataset !== source.dataset || data.index !== source.index ||
    data.store !== q.store || data.date !== q.date || data.budget !== Number(q.budget ?? 10))) mismatch();
  if (['overview', 'products', 'catalog', 'anomalies', 'work-queue'].includes(route) &&
      (data.store !== q.store || data.date !== q.date || data.page !== Number(q.page ?? 1) ||
        (source.dataset === 'set-c') !== (data.noSaleChanges !== null) ||
        (source.dataset === 'set-c') !== Boolean(data.staleGroups) ||
        q.lastSeen && data.items.some((r: Product) => r.sourceQuality !== 'STALE' || r.onHand !== null ||
          r.ageDays !== span(q.lastSeen!, q.date!)) ||
        (source.dataset === 'set-d') !== (data.salesGaps !== null) ||
        q.gap && data.items.some((r: Product) => !r.issues.includes('SALES_WITHOUT_INVENTORY_COVERAGE') ||
          (q.gap === 'no-prior') !== (r.ageDays === null)) ||
        data.trend.some((r: { date: string }) => r.date > q.date!))) mismatch();
  if (route === 'replay') {
    const { state, mode, asOf, history, review, predictions, alignment, dailyPlanning, balanceRisk, anomalies, decision, gap, stale } = payload.data as Detail;
    if ((state.inventoryStatus === 'STALE_INVENTORY') !== !!stale || stale && (
      state.onHand !== null || stale.snapshot !== state.checksum || state.ageDays !== stale.ageDays ||
      stale.prior.day !== state.lastObservation || stale.ageDays !== span(stale.prior.day, asOf) ||
      !stale.prior.sourceRecordReference.startsWith(state.datasetId + '/') ||
      stale.outsideWindow !== (stale.prior.day < state.windowStart) ||
      history.some(row => row.day > stale.prior.day && row.stock !== null ||
        row.day === stale.prior.day && row.stock !== stale.prior.stock))) mismatch();
    if ((state.datasetId === 'set-d' && state.issues.includes('SALES_WITHOUT_INVENTORY_COVERAGE')) !== !!gap ||
        gap && (gap.snapshot !== state.checksum || state.onHand !== null ||
          (gap.prior?.day ?? null) !== state.lastObservation ||
          (gap.prior ? gap.prior.day >= asOf || span(gap.prior.day, asOf) !== state.ageDays : state.ageDays !== null) ||
          gap.equal !== null && (state.ageDays !== 1 || !gap.prior || gap.prior.stock <= 0 ||
            !state.knownSales || state.knownReturns !== null || gap.equal !== (state.knownSales === gap.prior.stock)))) mismatch();
    if (review) {
      const first = review.outcomes.find(r => r.stock !== null);
      const follow = review.coverage;
      const step = state.timePrecision === 'WEEK' ? 7 : 1;
      if (review.horizon !== state.forecast.policy.horizon || review.outcomes.length > review.horizon ||
          review.outcomes.some((r, i) => r.day !== offset(asOf, (i + 1) * step)) ||
          Boolean(gap) !== Boolean(follow) || follow && (follow.observedDays !== review.outcomes.length ||
            follow.horizon !== review.horizon || follow.first?.day !== first?.day ||
            follow.first?.stock !== first?.stock)) mismatch();
    }
    const diagnostic = alignment?.calendar;
    if ((state.datasetId === 'set-c') !== !!diagnostic || diagnostic?.status === 'EXPLORATORY' &&
      (diagnostic.snapshot !== state.checksum || diagnostic.source !== source.index ||
      diagnostic.examples.some((row, i) => {
        const actual = history.find(h => h.day === row.day);
        return (i > 0 && diagnostic.examples[i-1].day >= row.day) || !actual || actual.sales !== row.sales ||
          actual.returns !== null || actual.delta !== row.delta;
      }))) mismatch();
    const peers = alignment?.comparison;
    if (peers?.status === 'DIAGNOSTIC' && (
      !['set-c', 'set-d'].includes(state.datasetId) || peers.snapshot !== state.checksum || peers.source !== source.index ||
      peers.examples.length !== alignment?.eligible || peers.examples.some((row, i) => {
        const actual = history.find(h => h.day === row.day);
        return (i > 0 && peers.examples[i-1].day >= row.day) || !actual || actual.sales !== row.sales ||
          actual.returns !== null || actual.delta !== -row.drop;
      }))) mismatch();
    if (Boolean(state.ledger.comparisonUnits) !== Boolean(source.comparisonUnits) ||
        Boolean(state.forecast.comparisonUnits) !== Boolean(source.comparisonUnits) ||
        state.datasetId !== source.dataset || state.sourceRevision !== source.revision || state.storeId !== q.store ||
        state.productId !== q.sku || (q.channel && q.channel !== state.channelId) || asOf !== q.date ||
        (dailyPlanning === null) !== (state.timePrecision !== 'DAY') ||
        (balanceRisk !== undefined) !== (state.datasetId === 'set-d') ||
        balanceRisk?.status === 'AVAILABLE' && (balanceRisk.origin !== asOf || balanceRisk.snapshot !== state.checksum ||
          !(state.onHand && state.onHand > 0 && state.knownSales && state.knownSales > 0)) ||
        (alignment === null) !== ['set-a', 'bhagwati'].includes(state.datasetId) ||
        alignment && (alignment.through !== asOf || alignment.from !== history[0].day || alignment.eligible > history.length) ||
        state.businessDate !== asOf || history.at(-1)?.day !== asOf || history.some(r => r.day > asOf) ||
        anomalies.some(r => r.knowledgeCutoff !== asOf) ||
        [...anomalies, ...(decision ? [decision] : [])].some(r => r.windowDigest !== state.windowDigest ||
          r.timeWindow[0] < state.windowStart || r.timeWindow[0] > asOf || r.timeWindow[1] !== asOf) ||
        predictions.timeline.some(r => r.day > asOf) || predictions.current.some(r => r.day !== asOf || r.cutoff > asOf) ||
        mode !== (q.review === '1' ? 'POST_REVIEW' : 'AS_OF') || (review !== undefined) !== (mode === 'POST_REVIEW')) mismatch();
  }
  if (route === 'evidence' && (data.store !== q.store || data.date !== q.date || data.sku !== q.sku ||
      data.channel !== q.channel)) mismatch();
  if (route === 'inspection' && (data.store !== q.store || data.date !== q.date || data.sku !== q.sku ||
      data.channel !== q.channel || data.budget !== Number(q.budget ?? 10))) mismatch();
  if (route === 'spatial-binding' && (data.storeId !== q.store || data.productId !== q.sku || data.businessDate !== q.date)) mismatch();
  if (route === 'simulation' && data.start !== q.date) mismatch();
  if (route === 'simulation' && (q.dataset === 'set-c' || q.dataset === 'set-d')) {
    const { evidenceDigest } = await import('./evidenceDigest');
    const { outputChecksum, ...original } = data;
    if (await evidenceDigest(original) !== outputChecksum) mismatch();
    signal.throwIfAborted();
  }
  return payload.data;
}
export function useInventory<T>(route: string, query: Query, schema: z.ZodType<T>, enabled = true) {
  return useQuery({ queryKey: ['inventory-v1', route, queryString(query)], retry: false, enabled,
    staleTime: 0, gcTime: 30_000, queryFn: ({ signal }) => fetchInventory(route, query, schema, signal) });
}

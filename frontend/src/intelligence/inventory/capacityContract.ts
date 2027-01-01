import { z } from 'zod';
import { fetchInventory, offset, type Detail, type Selection } from './contract';
import { evidenceDigest } from './evidenceDigest';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const date = z.iso.date();
const article = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const count = z.number().int().nonnegative();
const value = z.number().nonnegative().refine(n => Number.isSafeInteger(n*10));
export const methods = ['NONE', 'MEAN_13', 'POISSON', 'Q50', 'Q90', 'MARGINAL_Q90', 'MARGINAL_13'] as const;
const rule = z.enum(methods);
const filter = z.strictObject({ method: rule.exclude(['NONE']),
  group: z.enum(['REQUESTED', 'ALLOCATED', 'PARTIAL', 'DEFERRED']), page: count.positive().max(300) });
const settings = z.strictObject({ units: count.max(30000), slots: count.max(3000), pack: count.positive().max(1000),
  usablePercent: z.union([z.literal(0), z.literal(50), z.literal(100)]) });
const decision = z.strictObject({ sku: article, opening: value, requested: count, allocated: count, score: count,
  rank: count.positive().nullable(),
  reason: z.enum(['NO_REQUEST', 'NO_SUPPORT', 'FULL', 'OUTSIDE_SHORTLIST', 'NO_FURTHER_GAIN', 'UNIT_LIMIT']) });
const summary = z.strictObject({ id: rule, requested: count, candidates: count, allocated: count,
  receivedSkus: count, lots: count, partial: count, deferred: count, spareUnits: count, spareSlots: count,
  selection: decision });
const shared = { version: z.literal('inventory.weekly-capacity.1'), realOrders: z.literal(false),
  observedSnapshotChecksum: digest, inputChecksum: digest, planChecksum: digest, outputChecksum: digest };
const plan = z.strictObject({
  ...shared, mode: z.literal('AS_OF'), status: z.literal('SIMULATION_ONLY'), reference: z.literal('NONE'), seed: z.null(),
  dataset: z.literal('test-shop'), revision: z.string().regex(/^[a-f0-9]{40}$/), index: digest, store: z.literal('SHOP'),
  channel: z.literal('-'), sku: article, start: date, first: date,
  record: z.string().regex(/^test-shop\/history\.parquet#[1-9]\d*$/), book: count.max(100000), trailing: value,
  sameBookWithSales: z.boolean(), replayReference: z.string().max(1024), forecastIndex: digest, model: digest,
  cutoff: date, modelVersion: z.literal('inventory.forecast.1'), projection: digest, frameChecksum: digest, settings,
  catalog: count.max(3000), eligible: count.positive().max(3000),
  excluded: z.partialRecord(z.enum(['negative','missing','noHistory','noForecast','unverified','limit','conflict']), count),
  assumptions: z.tuple([z.literal('SHIFTED_WEEK'), z.literal('BOOK_MAY_CARRY_FORWARD'),
    z.literal('USABLE_FRACTION_ASSUMED'), z.literal('ONE_FOR_ONE_UNVERIFIED'), z.literal('BEFORE_SALES'),
    z.literal('COMMON_PACK'), z.literal('NO_CARRY_OVER'), z.literal('OBSERVED_SALES_MAY_BE_CENSORED')]),
  planInput: digest, methods: z.array(summary).length(methods.length),
  list: filter.extend({ size: z.literal(10), total: count, items: z.array(decision).max(10) }),
});
const receipt = z.strictObject({ short: value, ending: value, uncappedShort: value });
const score = z.strictObject({ id: rule, short: value, ending: value, shortSkus: count, uncappedShort: value,
  capacityLoss: value, requestLoss: value, allocationLoss: value, selection: receipt });
const review = z.strictObject({
  ...shared, mode: z.literal('POST_REVIEW'), status: z.literal('RETROSPECTIVE_ONLY'),
  simulation: z.literal('SIMULATION_ONLY'), pageChecksum: digest, coverage: z.enum(['MATCHED','UNAVAILABLE']),
  missing: count, outcome: z.strictObject({ origin: digest, index: digest, date, status: z.enum(['OBSERVED','UNAVAILABLE']),
    sales: value.nullable(), book: z.number().int().nullable(), snapshot: digest, record: z.string().nullable(),
    netUnexplained: z.number().finite().nullable() }),
  result: z.strictObject({ sales: value, opening: value, reviewChecksum: digest, methods: z.array(score).length(methods.length),
    items: z.array(receipt.extend({ sku: article })).max(10) }).nullable(),
});
export type CapacityFilter = z.infer<typeof filter>;
export type CapacitySettings = z.infer<typeof settings>;
export type CapacityPlan = z.infer<typeof plan>;
export type CapacityRun = Awaited<ReturnType<typeof allocate>>;
export type CapacityReview = z.infer<typeof review>;
export type Allocation = z.infer<typeof decision>;

function match(ok: unknown): asserts ok {
  if (!ok) throw Error('Kết quả phân bổ không khớp với ngày, giới hạn hoặc nguồn đã chọn. Hãy thử lại.');
}

function checkRow(row: Allocation, s: CapacitySettings, eligible: number) {
  match(row.allocated <= row.requested && row.requested % s.pack === 0 && row.allocated % s.pack === 0 &&
    (row.rank === null) === (row.score === 0) && (row.rank === null || row.rank <= eligible) &&
    (row.reason === 'NO_REQUEST') === (row.requested === 0) &&
    (row.reason === 'NO_SUPPORT') === (row.requested > 0 && row.score === 0) &&
    (row.reason === 'FULL') === (row.requested > 0 && row.requested === row.allocated) &&
    (row.reason === 'OUTSIDE_SHORTLIST') === (row.rank !== null && row.rank > s.slots) &&
    (row.allocated === 0 || row.rank && row.rank <= s.slots));
}

export async function allocate(q: Selection, data: Detail, caps: CapacitySettings, view: CapacityFilter, signal: AbortSignal) {
  const { state: s, predictions: p } = data;
  const f = p.current.find(v => v.horizon === 1);
  match(q.index && data.mode === 'AS_OF' && q.dataset === 'test-shop' && q.revision === s.sourceRevision &&
    s.sourceQuality === 'LEDGER_ONLY' && s.ageDays === 0 && f && p.checksum && p.status === 'AVAILABLE');
  const scenario = { mode: 'WEEKLY_CAPACITY', assumeBook: true, snapshot: s.checksum,
    forecast: { index: p.checksum, model: f.model }, settings: settings.parse(caps), list: filter.parse(view) };
  const pinned = { ...q, channel: s.channelId };
  const run = await fetchInventory('simulation', pinned, plan, signal, scenario);
  const { outputChecksum, ...output } = run;
  const { inputChecksum, planChecksum, methods: results, list, ...input } = output;
  const [before, after] = await Promise.all([evidenceDigest(input), evidenceDigest(output)]);
  signal.throwIfAborted();
  match(before === inputChecksum && after === outputChecksum && planChecksum !== outputChecksum &&
    run.sku === s.productId && run.store === s.storeId && run.channel === s.channelId && run.book === s.onHand &&
    run.start === s.businessDate && run.observedSnapshotChecksum === s.checksum && run.index === q.index &&
    run.revision === q.revision && run.model === f.model && run.cutoff === f.cutoff && run.modelVersion === p.version &&
    run.forecastIndex === p.checksum && run.first === offset(run.start, -84) &&
    data.observations.some(r => r.kind === 'Sales' && r.sourceRecordReference === run.record && r.availableAt === run.start) &&
    run.eligible + Object.values(run.excluded).reduce((a,b) => a+b,0) === run.catalog &&
    run.settings.units === caps.units && run.settings.slots === caps.slots && run.settings.pack === caps.pack &&
    run.settings.usablePercent === caps.usablePercent && list.method === view.method && list.group === view.group &&
    list.page === view.page && list.items.length === Math.min(list.size, list.total-(list.page-1)*list.size));
  results.forEach((r,i) => {
    match(r.id === methods[i] && r.allocated + r.spareUnits === caps.units && r.receivedSkus + r.spareSlots === caps.slots &&
      r.allocated === r.lots*caps.pack && r.allocated <= r.requested && r.candidates === r.receivedSkus+r.deferred &&
      r.candidates <= run.eligible && r.partial <= r.receivedSkus && r.selection.sku === run.sku &&
      r.selection.opening*100 === run.book*caps.usablePercent && r.selection.allocated <= r.allocated &&
      r.selection.requested <= r.requested);
    checkRow(r.selection,caps,run.eligible);
  });
  match(results[0].requested === 0 && results[4].requested === results[5].requested &&
    results[4].selection.requested === results[5].selection.requested);
  const chosen = results.find(r => r.id === view.method);
  match(chosen && list.total === ({ REQUESTED: chosen.candidates, PARTIAL: chosen.partial, ALLOCATED: chosen.receivedSkus,
    DEFERRED: chosen.deferred })[view.group] && new Set(list.items.map(r => r.sku)).size === list.items.length);
  list.items.forEach(r => {
    checkRow(r,caps,run.eligible);
    match(r.requested > 0 && (view.group !== 'PARTIAL' || (r.allocated > 0 && r.allocated < r.requested)) &&
      (view.group !== 'ALLOCATED' || r.allocated > 0) && (view.group !== 'DEFERRED' || r.allocated === 0));
  });
  return { run, scenario, q: pinned };
}

export async function reviewCapacity({ run, scenario, q }: CapacityRun, signal: AbortSignal) {
  const request = { scenario, snapshot: run.observedSnapshotChecksum, inputChecksum: run.inputChecksum,
    outputChecksum: run.outputChecksum };
  const post = await fetchInventory('simulation-review', { ...q, review:'1' }, review, signal, request);
  const { outputChecksum, ...output } = post;
  const { outcome, result } = post;
  match(await evidenceDigest(output) === outputChecksum && run.planChecksum === post.planChecksum &&
    post.pageChecksum === run.outputChecksum && post.inputChecksum === run.inputChecksum &&
    post.observedSnapshotChecksum === request.snapshot && outcome.origin === request.snapshot &&
    outcome.index === q.index && outcome.date === offset(run.start,7) &&
    (post.coverage === 'MATCHED') === !!result && (post.missing === 0) === !!result &&
    (outcome.status === 'OBSERVED') === (outcome.sales !== null));
  signal.throwIfAborted();
  if (result) {
    match(result.items.length === run.list.items.length && result.items.every((r,i) =>
      r.sku === run.list.items[i].sku && r.uncappedShort <= r.short && (!r.short || !r.ending)));
    const sales = outcome.sales;
    match(sales !== null && outcome.record);
    result.methods.forEach((r,i) => {
      const a = run.methods[i], u = r.selection;
      match(r.id === a.id && r.shortSkus <= run.eligible && r.uncappedShort <= r.short &&
        r.capacityLoss === result.methods[0].capacityLoss &&
        r.capacityLoss*10 + r.requestLoss*10 + r.allocationLoss*10 === r.short*10 &&
        result.opening*10 + a.allocated*10 + r.short*10 === result.sales*10 + r.ending*10 &&
        a.selection.opening*10 + a.selection.allocated*10 + u.short*10 === sales*10 + u.ending*10 &&
        u.uncappedShort <= u.short && (!u.short || !u.ending));
    });
  }
  return post;
}

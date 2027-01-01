import { z } from 'zod';
import { fetchInventory, offset, type Selection, type Detail } from './contract';
import { evidenceDigest } from './evidenceDigest';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const day = z.iso.date();
const n = z.number().finite().nonnegative();
const units = n.refine(v => Number.isSafeInteger(v * 10));
const record = z.string().regex(/^test-shop\/history\.parquet#[1-9]\d*$/);
const names = ['NONE', 'MEAN_13', 'POISSON', 'Q50', 'Q90'] as const;
const receipt = z.strictObject({ received: units, pending: units, short: units, filled: units, ending: units });
const order = { id: z.enum(names), amount: n.int().max(100_000) };
const rows = z.array(z.strictObject({ ...order, onTime: receipt, delayed: receipt })).min(2).max(5);
const source = z.strictObject({
  dataset: z.literal('test-shop'), store: z.literal('SHOP'), sku: z.string(), channel: z.literal('-'), date: day,
  index: digest, revision: z.string().regex(/^[a-f0-9]{40}$/), snapshot: digest, reference: z.string().max(1024),
  book: n.int().max(100_000), sourceQuality: z.literal('LEDGER_ONLY'), record, first: day, windowDigest: digest,
  trailing: units, mean: n, sameBookWithSales: z.boolean(),
  forecastStatus: z.enum(['AVAILABLE', 'OUTSIDE_STUDY', 'INDEX_NOT_READY']),
  forecast: z.strictObject({ index: digest, version: z.literal('inventory.forecast.1'), model: digest,
    cutoff: day, point: n, q10: n, q50: n, q90: n }).nullable(),
});
const settings = z.strictObject({ pack: n.int().positive().max(1000), safety: n.int().max(10000),
  usablePercent: z.union([z.literal(0), z.literal(50), z.literal(100)]) });
const common = { version: z.literal('inventory.weekly-ledger.1'), realOrders: z.literal(false),
  observedSnapshotChecksum: digest, inputChecksum: digest, outputChecksum: digest };
const plan = z.strictObject({
  ...common, start: day, source, settings, mode: z.literal('AS_OF'), period: z.literal('WEEK'),
  status: z.literal('SIMULATION_ONLY'), forecastTarget: z.literal('RECORDED_WEEKLY_SALES'),
  modelVersion: z.enum(['inventory.forecast.1', 'trailing-13.1']), reference: z.literal('NONE'),
  seed: z.null(), sampling: z.literal('DETERMINISTIC'), assumptions: z.tuple([
    z.literal('SHIFTED_WEEK'), z.literal('BOOK_MAY_CARRY_FORWARD'), z.literal('USABLE_FRACTION_ASSUMED'),
    z.literal('ONE_FOR_ONE_UNVERIFIED'), z.literal('ONE_DELIVERY_NO_REORDER'), z.literal('NO_BACKLOG'),
    z.literal('NO_OTHER_MOVEMENTS_MODELED'), z.literal('OBSERVED_SALES_MAY_BE_CENSORED'),
  ]),
  opening: units, orders: z.array(z.strictObject({ ...order, target: n.nullable() })).min(2).max(5),
  projected: z.array(z.strictObject({ basis: z.enum(['q10', 'point', 'q90', 'history']), sales: units, results: rows })).min(1).max(3),
});
const review = z.strictObject({
  ...common, mode: z.literal('POST_REVIEW'), status: z.literal('RETROSPECTIVE_ONLY'), planChecksum: digest,
  simulation: z.literal('SIMULATION_ONLY'), results: rows.nullable(),
  outcome: z.strictObject({ origin: digest, index: digest, date: day, status: z.enum(['OBSERVED', 'BEYOND_END', 'UNAVAILABLE']),
    sales: units.nullable(), book: z.number().int().nullable(), snapshot: digest.nullable(), record: record.nullable(),
    netUnexplained: z.number().finite().nullable() }),
});
export type WeeklyPlan = z.infer<typeof plan>;
export type Settings = z.infer<typeof settings>;
export type ResultRows = z.infer<typeof rows>;
export type Run = Awaited<ReturnType<typeof readPlan>>;

function match(value: unknown): asserts value {
  if (!value) throw Error('Không khớp sổ tuần, dự báo hoặc kết quả mô phỏng. Hãy mở lại sản phẩm.');
}

// Validate conservation and link both delivery schedules to the exact same
// order. The browser does not compute order quantities or estimate sales.
function checkReceipts(run: WeeklyPlan, sales: number, result: ResultRows) {
  match(run.orders.length === result.length);
  result.forEach(({ id, amount, onTime, delayed }, i) => {
    match(id === run.orders[i].id && amount === run.orders[i].amount && onTime.received === amount &&
      delayed.pending === amount && delayed.received === 0 && onTime.pending === 0);
    for (const row of [onTime, delayed]) {
      match(row.filled*10 + row.short*10 === sales*10 && row.ending*10 + row.filled*10 === run.opening*10 + row.received*10 &&
        (!row.short || !row.ending));
    }
  });
}

export async function readPlan(q: Selection, data: Detail, config: Settings, signal: AbortSignal) {
  const { state: s, predictions: bundle } = data;
  const f = bundle.current.find(r => r.horizon === 1);
  const scenario = { mode: 'WEEKLY_LEDGER', assumeBook: true, snapshot: s.checksum, settings: settings.parse(config),
    forecast: f ? { model: f.model, index: bundle.checksum } : null };
  match(data.mode === 'AS_OF' && s.datasetId === 'test-shop' && s.sourceQuality === 'LEDGER_ONLY' &&
    q.index && q.revision === s.sourceRevision && s.ageDays === 0);
  // Deep links can omit the only channel. Pin the one resolved by the replay.
  const pinned = { ...q, channel: s.channelId };
  const run = await fetchInventory('simulation', pinned, plan, signal, scenario);
  const { outputChecksum, ...output } = run;
  const { inputChecksum, orders, projected, ...input } = output;
  const [before, after] = await Promise.all([evidenceDigest(input), evidenceDigest(output)]);
  signal.throwIfAborted();
  const a = run.source, b = a.forecast;
  match(before === inputChecksum && after === outputChecksum && a.snapshot === s.checksum &&
    a.snapshot === run.observedSnapshotChecksum && s.windowDigest === a.windowDigest && a.date === s.businessDate &&
    a.sku === s.productId && a.channel === s.channelId && a.store === s.storeId && a.revision === q.revision &&
    a.index === q.index && a.first === offset(a.date, -84) && s.onHand === a.book &&
    data.observations.some(r => r.sourceRecordReference === a.record && r.kind === 'Sales' && r.availableAt === a.date) &&
    a.forecastStatus === bundle.status && run.settings.pack === config.pack && run.settings.safety === config.safety &&
    run.settings.usablePercent === config.usablePercent && run.opening*100 === a.book*config.usablePercent);
  match(f ? !!b && b.version === run.modelVersion && b.index === bundle.checksum && b.model === f.model &&
    b.cutoff === f.cutoff && b.point === f.point && b.q10 === f.q10 && b.q50 === f.q50 && b.q90 === f.q90 &&
    bundle.target === 'NEXT_ZERO_LEDGER_WEEK' && bundle.status === 'AVAILABLE' :
    b === null && run.modelVersion === 'trailing-13.1' && bundle.status !== 'AVAILABLE');
  const targets = [null, a.mean, ...(b ? [b.point, b.q50, b.q90] : [])];
  const levels = b ? ['q10', 'point', 'q90'] : ['history'];
  match(orders.length === targets.length && orders[0].amount === 0 &&
    orders.every((v, i) => v.id === names[i] && v.amount % config.pack === 0 && v.target === targets[i]) &&
    projected.length === levels.length && projected.every((v, i) => v.basis === levels[i]));
  projected.forEach(r => checkReceipts(run, r.sales, r.results));
  return { run, scenario, q: pinned };
}

export async function readReview({ run, scenario, q }: Run, signal: AbortSignal) {
  const request = { scenario, snapshot: run.observedSnapshotChecksum, inputChecksum: run.inputChecksum,
    outputChecksum: run.outputChecksum };
  const post = await fetchInventory('simulation-review', { ...q, review: '1' }, review, signal, request);
  const { outputChecksum, ...output } = post;
  const { outcome: o, results } = post;
  match(await evidenceDigest(output) === outputChecksum && post.planChecksum === request.outputChecksum &&
    post.inputChecksum === request.inputChecksum && post.observedSnapshotChecksum === request.snapshot &&
    o.origin === request.snapshot && o.index === q.index && o.date === offset(run.start, 7) &&
    (o.status === 'OBSERVED') === (results !== null) && (o.sales !== null) === (results !== null) &&
    (o.status === 'BEYOND_END') === (o.snapshot === null) &&
    (o.snapshot !== null || (o.record === null && o.book === null && o.netUnexplained === null)));
  signal.throwIfAborted();
  if (results) {
    match(o.record && o.sales !== null);
    checkReceipts(run, o.sales, results);
  }
  return post;
}

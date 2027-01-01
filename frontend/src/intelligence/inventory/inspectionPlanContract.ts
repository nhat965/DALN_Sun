import { z } from 'zod';
import { dueJob, fetchInventory, type Rotation, type Selection } from './contract';
import { evidenceDigest } from './evidenceDigest';

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const day = z.iso.date();
const count = z.number().int().nonnegative();
const job = dueJob.strict();
export type PlanJob = z.infer<typeof job>;
const proof = z.strictObject({ record: z.string().regex(/^set-d\/stock\.parquet#[1-9][0-9]{0,7}$/), effectiveFrom: day });
const change = z.strictObject({ repeated: job, source: proof, displaced: job, alternative: proof, target: job });
const totals = z.strictObject({ missing: count, zeroSales: count, negativeSales: count, zeroBalances: count });
const assigned = totals.extend({ cases: count });
const before = z.strictObject({ date: day, onHand: z.number().nullable(), sales: z.number().nullable(), rank: count.positive() });
const variant = z.strictObject({ counts: assigned, redirects: z.array(change).max(4),
  reminders: z.strictObject({ omitted: count, changed: count, lowerNegative: count,
    examples: z.array(z.strictObject({ before, current: job })).max(4) }) });
const frame = z.strictObject({ date: day, due: count, slots: count.max(20), pending: totals,
  original: assigned, guarded: assigned, sale: variant, gap: variant });
const schema = z.strictObject({
  version: z.literal('inventory.inspection-priority.1'), reference: z.literal('inventory.review.1.3'),
  rotation: z.literal('inventory.rotation.1'), dataset: z.literal('set-d'), index: sha, queue: sha,
  store: z.string().max(48), revision: z.string().regex(/^[a-f0-9]{40}$/), from: day, date: day,
  budget: count, dailyLimit: count, comparison: sha, inputChecksum: sha, outputChecksum: sha,
  status: z.literal('SIMULATION_ONLY'), assigned: z.literal(false), seed: z.null(), deterministic: z.literal(true),
  changesPriority: z.literal(false), allowsReasonChange: z.literal(true), days: z.array(frame).min(1).max(7),
  assumptions: z.tuple([z.literal('PERIOD_CLOSE_ASSUMED'), z.literal('MONDAY_RESET'), z.literal('TIED_SLOTS_ONLY'),
    z.literal('UNCHANGED_ZERO_INTERVAL'), z.literal('NO_CONFIRMATION')]),
  replayReference: z.string().max(256),
});
export type InspectionPlan = z.infer<typeof schema>;
export type Variant = 'sale' | 'gap';

function match(value: unknown): asserts value {
  if (!value) throw Error('Lượt mô phỏng không khớp danh sách, nguồn tồn hoặc ngày chốt. Hãy tải lại.');
}

const pair = (job: PlanJob) => job.productId + '/' + job.channelId;
const kinds = ['missing','negativeSales','zeroSales','zeroBalances'] as const;
const validTarget = (row: PlanJob, mode: Variant) => row.sales !== null && row.sales > 0 &&
  row.issues.includes(row.reason) && (row.reason === 'SALES_WITHOUT_INVENTORY_COVERAGE' ?
    row.onHand === null && row.action === 'REVIEW_MISSING_COVERAGE' :
    mode === 'sale' && row.onHand !== null && (row.reason === 'NEGATIVE_INVENTORY' ?
      row.onHand < 0 && row.action === 'REVIEW_NEGATIVE_INVENTORY' :
      row.reason === 'ZERO_ON_HAND_WITH_SALES' && row.onHand === 0 && row.action === 'VERIFY_STOCK_LEVEL'));

// Cross-check two independently served responses before displaying a displaced job.
// The ordering and selection of inspections remain exclusively on the server.
export async function readPlan(scope: Selection, list: Rotation, signal: AbortSignal) {
  const { dataset, store, date, revision, index } = scope;
  const query = { dataset, store, date, revision, index, budget: String(list.budget), comparison: list.outputChecksum };
  const r = await fetchInventory('inspection-plan', query, schema, signal);
  const { outputChecksum, ...payload } = r;
  const { status, inputChecksum, changesPriority, allowsReasonChange, assigned, seed, deterministic,
    days, assumptions, replayReference, ...input } = payload;
  const { outputChecksum: originalHash, view, ...reference } = list;
  match(r.index === index && r.queue === view && r.comparison === originalHash && r.revision === revision &&
    r.store === store && r.date === date && r.from === list.from && r.budget === list.budget &&
    r.dailyLimit === list.budget/5 && days.length === list.days.length &&
    replayReference === [dataset,index,store,date,r.budget,r.version].join('/'));
  const [expectedInput, expectedOutput, expectedList] = await Promise.all([
    evidenceDigest(input), evidenceDigest(payload), evidenceDigest(reference),
  ]);
  signal.throwIfAborted();
  match(inputChecksum === expectedInput && outputChecksum === expectedOutput && originalHash === expectedList);
  let slots = 0;
  for (const [i,d] of days.entries()) {
    const origin = list.days[i];
    slots += d.slots;
    match(origin.date === d.date && origin.due === d.due && origin.slots === d.slots &&
      origin.original.cases === d.original.cases && origin.proposed.cases === d.guarded.cases &&
      kinds.reduce((n,k) => n+d.pending[k],0) <= d.due);
    for (const counts of [d.original,d.guarded,d.sale.counts,d.gap.counts]) {
      match(kinds.every(k => counts[k] <= d.pending[k]) && kinds.reduce((n,k) => n+counts[k],0) <= d.slots &&
        counts.cases >= d.original.cases && counts.cases <= Math.min(list.dueCases,slots));
    }
    for (const name of ['sale','gap'] as const) {
      const { redirects, counts, reminders } = d[name];
      const targets = redirects.map(s => s.target);
      const used = new Set(origin.changes.flatMap(c => [c.repeated,c.added]).map(pair));
      const same = (a: PlanJob, b: PlanJob) => JSON.stringify(a) === JSON.stringify(b);
      match(redirects.length <= r.dailyLimit && new Set(targets.map(pair)).size === targets.length &&
        new Set(redirects.map(s => s.repeated.rank)).size === redirects.length &&
        counts.zeroBalances === d.guarded.zeroBalances-redirects.length &&
        counts.missing === d.guarded.missing + targets.filter(t => t.onHand === null).length &&
        counts.zeroSales === d.guarded.zeroSales + targets.filter(t => t.onHand === 0).length &&
        counts.negativeSales === d.guarded.negativeSales + targets.filter(t => t.onHand !== null && t.onHand < 0).length);
      for (const { repeated, displaced, target, source, alternative } of redirects) {
        match(origin.changes.some(c => same(c.repeated,repeated) && same(c.added,displaced)) &&
          !used.has(pair(target)) && validTarget(target,name) && target.rank > d.slots && target.rank <= d.due &&
          origin.changes.every(c => c.added.rank !== target.rank) && source.record !== alternative.record &&
          source.effectiveFrom < d.date && alternative.effectiveFrom < d.date &&
          [repeated,displaced].every(t => t.priority === target.priority && t.shortfallShare === target.shortfallShare &&
            t.onHand === 0 && t.sales === null && t.issues.length === 0 && t.reason === 'OUT_OF_STOCK_OBSERVED'));
      }
      match(reminders.examples.length === Math.min(reminders.changed,4) && reminders.changed <= reminders.omitted &&
        reminders.lowerNegative <= reminders.changed && reminders.omitted <= d.due-d.slots);
      for (const { before, current } of reminders.examples) {
        match(before.date >= r.from && before.date < d.date && validTarget(current,name) &&
          (current.onHand !== before.onHand || current.sales !== before.sales) &&
          !targets.some(t => pair(t) === pair(current)) && current.rank <= d.due);
      }
    }
  }
  return r;
}

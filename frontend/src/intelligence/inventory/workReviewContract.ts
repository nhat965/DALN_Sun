import { z } from 'zod';
import { actionLabels, fetchInventory, issueLabels, offset, priorities, span, statusLabels, type Query } from './contract';
import type { Note } from './inspectionNotes';

export type WorkLink = Omit<Note, 'note'>;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const day = z.iso.date();
const count = z.number().int().nonnegative();
const task = z.strictObject({
  action: id.refine(v => Object.hasOwn(actionLabels, v)),
  reason: id.refine(v => Object.hasOwn(issueLabels, v) || Object.hasOwn(statusLabels, v)),
  priority: z.enum(Object.keys(priorities) as (keyof typeof priorities)[]), due: z.boolean(),
  caseReference: z.string().regex(/^review:[a-f0-9]{32}$/),
  decisionId: z.string().regex(/^decision:[a-f0-9]{32}$/),
  workItemId: z.string().regex(/^work:[a-f0-9]{32}$/), status: z.literal('OPEN'),
});
const point = {
  day, stock: z.number().finite().nullable(), snapshot: sha, effectiveFrom: day.nullable(),
  record: z.string().regex(/^(?:set-c\/daily|set-d\/stock)\.parquet#[1-9][0-9]{0,7}$/).nullable(),
  status: z.enum(Object.keys(statusLabels) as (keyof typeof statusLabels)[]),
};
const later = z.strictObject({ ...point, check: task.nullable(), sameCase: z.boolean(), sameDue: z.boolean(),
  change: z.enum(['MISSING', 'FIRST_AFTER_GAP', 'SAME_RECORD', 'OTHER_RECORD']) });
const item = z.strictObject({ ...point, check: task, sku: id, channel: id,
  rank: count.positive().nullable(), days: z.array(later).max(7) });
const counts = z.strictObject({ missing: count, firstAfterGap: count, sameRecord: count, otherRecord: count,
  sameDue: count, sameCase: count, negative: count, zero: count, positive: count });
const report = z.strictObject({
  version: z.literal('inventory.inspection-review.1'), reference: z.literal('inventory.review.1.3'),
  dataset: z.enum(['set-c','set-d']), revision: z.string().regex(/^[a-f0-9]{40}$/), index: sha,
  store: id, date: day, budget: z.union([z.literal(5), z.literal(10), z.literal(20)]),
  due: count, selection: z.enum(['PROPOSED','MARKED']), inputChecksum: sha, outputChecksum: sha,
  mode: z.literal('POST_REVIEW'), classification: z.literal('RETROSPECTIVE_ONLY'),
  completion: z.literal('UNVERIFIED'), realActions: z.literal(false), through: day, available: count.max(7),
  horizons: z.array(z.strictObject({ days: count, censored: z.boolean(), counts: counts.nullable() })).length(3),
  rows: z.array(item).max(20),
});
export type WorkReview = z.infer<typeof report>;
export type Followed = z.infer<typeof item>;

// Verify the server's canonical evidence envelope, never use its later labels to rank work.
async function digest(value: unknown) {
  const text = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ?
    Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

function expectMatch(value: unknown): asserts value {
  if (!value) throw Error('Hậu kiểm không khớp số tồn, ngày chốt hoặc công việc. Hãy tải lại nguồn.');
}

export async function readWorkReview(query: Query, last: string, signal: AbortSignal) {
  const r = await fetchInventory('inspection-review', query, report, signal);
  const { outputChecksum, ...payload } = r;
  const { mode, classification, completion, realActions, through, available, inputChecksum,
    rows, horizons, ...scope } = payload;
  const marked = !!query.sku;
  expectMatch(query.review === '1' && scope.dataset === query.dataset && scope.index === query.index &&
    scope.revision === query.revision && scope.store === query.store && scope.date === query.date &&
    scope.budget === Number(query.budget) && marked === (scope.selection === 'MARKED') &&
    available === Math.min(7, span(scope.date, last)) && through === offset(scope.date, available) &&
    rows.length === (marked ? 1 : Math.min(scope.due, scope.budget)));
  const keys = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const key = row.sku + '/' + row.channel;
    expectMatch(!keys.has(key) && row.day === scope.date && row.days.length === available &&
      row.check.due === (row.rank !== null) && (row.rank === null || row.rank <= scope.due));
    keys.add(key);
    expectMatch(marked ? row.sku === query.sku && row.channel === query.channel &&
      row.check.workItemId === query.work && row.snapshot === query.snapshot : row.rank === i+1);
    for (const [n, p] of [row, ...row.days].entries()) {
      expectMatch(p.day === offset(scope.date, n) && (p.stock === null ?
        p.record === null && p.effectiveFrom === null && ['STALE_INVENTORY','UNKNOWN_INVENTORY','CONFLICTED_INVENTORY'].includes(p.status) :
        p.record?.startsWith(scope.dataset + '/') && p.effectiveFrom && p.effectiveFrom <= p.day &&
        (scope.dataset !== 'set-c' || p.effectiveFrom === p.day) && (p.stock === 0 ? p.status === 'OUT_OF_STOCK_OBSERVED' :
          p.stock < 0 ? p.status === 'NEGATIVE_INVENTORY' : ['IN_STOCK', 'LOW_STOCK_CANDIDATE'].includes(p.status))));
    }
    for (const p of row.days) {
      const same = p.check?.action === row.check.action && p.check?.reason === row.check.reason;
      expectMatch(p.sameCase === same && same === (p.check?.caseReference === row.check.caseReference) &&
        p.sameDue === (same && p.check?.due) && p.change === (!p.record ? 'MISSING' : !row.record ?
          'FIRST_AFTER_GAP' : p.record === row.record ? 'SAME_RECORD' : 'OTHER_RECORD') &&
        (p.change !== 'SAME_RECORD' || row.stock === p.stock && row.effectiveFrom === p.effectiveFrom));
    }
  }
  for (const [i, h] of horizons.entries()) {
    const c = h.counts;
    expectMatch(h.days === [1,3,7][i] && h.censored === (available < h.days) && h.censored === !c);
    if (!c) continue;
    const ticks = rows.map(row => row.days[h.days - 1]);
    expectMatch(c.sameDue === ticks.filter(t => t.sameDue).length && c.sameCase === ticks.filter(t => t.sameCase).length &&
      c.positive === ticks.filter(t => t.stock !== null && t.stock > 0).length && c.zero === ticks.filter(t => t.stock === 0).length &&
      c.negative === ticks.filter(t => t.stock !== null && t.stock < 0).length && c.missing === ticks.filter(t => t.stock === null).length &&
      c.sameRecord === ticks.filter(t => t.change === 'SAME_RECORD').length &&
      c.otherRecord === ticks.filter(t => t.change === 'OTHER_RECORD').length &&
      c.firstAfterGap === ticks.filter(t => t.change === 'FIRST_AFTER_GAP').length);
  }
  const origins = rows.map(({ days, ...origin }) => origin);
  const [input, output] = await Promise.all([digest([scope, origins]), digest(payload)]);
  signal.throwIfAborted();
  expectMatch(input === inputChecksum && output === outputChecksum);
  return r;
}

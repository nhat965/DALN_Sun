import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { queryString, resource, type Query } from './contract';

export const arms = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'] as const;
const policy = z.enum(arms);
const day = z.iso.date(), n = z.number().int().nonnegative(), pct = z.number().min(0).max(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const costs = z.record(policy, n);
const hour = n.min(6).max(18);
const budget = z.union([z.literal(5), z.literal(10), z.literal(20)]);
const envelope = z.object({ version: z.literal('inventory.api.1'), dataset: z.literal('freshretailnet-lt'), revision: z.string().regex(/^[0-9a-f]{40}$/),
  index: digest, default: z.literal('P0'), model: digest, policy: digest, variant: z.literal('P5D'),
  evidence: z.literal('PUBLIC_RESEARCH_DATA'), release: z.literal('RETROSPECTIVE_ONLY') });
export const catalog = z.object({ mode: z.literal('AS_OF'), week: day, date: day, window: z.string(),
  weeks: z.array(day).min(1).max(8), stores: z.array(n.max(32767)).max(1999) })
  .refine(d => d.weeks.includes(d.week) && d.stores.every((s,i) => i === 0 || s > d.stores[i-1]) &&
    d.date >= d.week && Date.parse(d.date) - Date.parse(d.week) < 7 * 86400000);
export const reasons = {
  ISSUED: 'Cấp lượt', DEFERRED: 'Giữ lượt', EXHAUSTED: 'Hết lượt', COOLDOWN: 'Đang chờ',
  BELOW_THRESHOLD: 'Dưới ngưỡng', UNAVAILABLE: 'Đã thiếu', NO_SCORE: 'Thiếu điểm', MISSING: 'Thiếu dữ liệu',
};
const decision = z.object({ before: n, cap: n, floor: z.number().nullable(), reason: z.enum(Object.keys(reasons) as (keyof typeof reasons)[]) });
const item = z.object({
  sku: n, score: pct.nullable(), arms: z.record(policy, decision), postReview: z.object({ lead: n.max(3) }).nullable().optional(),
});
export const frame = z.object({
  mode: z.enum(['AS_OF', 'POST_REVIEW']), hour, budget, store: n, date: day, threshold: pct, priorSkuDays: n,
  protectedSlots: n, earlyWeight: z.number(), fallback: z.literal('P0').nullable(), spend: costs,
  curve: z.array(z.object({ hour, ranked: n, issued: costs, used: costs })).min(1).max(13),
  total: n, items: z.array(item).max(20), page: n,
}).refine(f => f.curve.length === f.hour - 5 && f.curve.every((v, i) => v.hour === i + 6) &&
  arms.every(a => f.spend[a] === f.curve.at(-1)?.used[a] && f.spend[a] <= f.budget) &&
  f.items.every(r => (f.mode === 'POST_REVIEW') === (r.postReview !== undefined)));
const counts = z.record(policy, z.object({
  issued: n, early: n, near: n, false: n, episodes: n, morningLost: n, morningGained: n, earlyToNear: n,
  lostEarly: n, gainedEarly: n, modelBelow: n, exhausted: n, deferred: n, heldPastClose: n,
}).refine(r => r.issued === r.early + r.near + r.false));
const call = z.object({ hour, lead: n.max(3), slot: n.min(1).max(20), page: n.min(1).max(205) });
const paired = z.object({ sku: n, onset: n.min(7).max(21).nullable(), calls: z.partialRecord(policy, call) })
  .refine(row => Object.keys(row.calls).length > 0 &&
    Object.values(row.calls).every(c => c.lead ? c.hour + c.lead === row.onset : row.onset === null));
export const assessment = z.object({ mode: z.literal('POST_REVIEW'), store: n, week: day, date: day, budget, activeDays: n, storeDays: n,
  days: z.array(z.object({ date: day, active: z.boolean(), results: counts })).length(7),
  storeTotals: counts, weekTotals: counts, audit: z.object({ version: z.literal('inventory.calls.1'), rows: z.array(paired).max(120) }),
}).refine(data => {
  const summary = data.days.find(d => d.date === data.date)?.results;
  return summary && arms.every(arm => {
    const events = data.audit.rows.flatMap(r => r.calls[arm] ? [r.calls[arm]] : []);
    return events.length === summary[arm].issued && events.length <= data.budget &&
      events.every(c => c.slot <= data.budget) && new Set(events.map(c => c.slot)).size === events.length;
  });
});
export type ReviewedCalls = z.infer<typeof assessment>['audit']['rows'];
export type Frame = z.infer<typeof frame>;

export function usePolicy<T>(route: string, params: Query, schema: z.ZodType<T>, enabled = true) {
  const key = queryString({ dataset: 'freshretailnet-lt', ...params });
  return useQuery({ queryKey: ['inventory-policy', route, key], enabled, gcTime: 30_000, staleTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(resource + route + '.json?' + key, { signal });
      const doc = await response.json();
      if (!response.ok) throw new Error(doc.code === 'INDEX_NOT_READY' ?
        'Thiếu chỉ mục phân bổ LT tương thích. Chuẩn bị bằng npm run retail:inventory:policy.' :
        'Không có kết quả cho lựa chọn này. Kiểm tra kỳ, cửa hàng và số lượt.');
      const header = envelope.safeParse(doc);
      const result = schema.safeParse(doc.data);
      if (!header.success || !result.success || params.index && params.index !== header.data.index ||
        ['window', 'week', 'date', 'store', 'hour', 'budget', 'page'].some(k => params[k] !== undefined && String(doc.data[k]) !== params[k]) ||
        doc.data.mode !== (params.review === '1' ? 'POST_REVIEW' : 'AS_OF') ||
        (route === 'policy-catalog' && !params.date && doc.data.date !== doc.data.week)) {
        throw new Error('Kết quả không khớp nguồn và thời điểm yêu cầu.');
      }
      return { ...header.data, data: result.data };
    },
  });
}

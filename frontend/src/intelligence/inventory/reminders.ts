// The UI and the retrospective study share this two-publication calculation.
// Never accept a future label, a completed task, or a display filter as a decision input.
import type { MinuteCatalog, WatchList } from './intradayContract';
import { scopeMatches } from './intradayCalendar.ts';

export const reminderRules = ['all', 'first', 'republish', 'block', 'rising'] as const;
export type ReminderRule = typeof reminderRules[number];
type Entry = WatchList['items'][number];
const version = 'inventory.nhi.reminders.1';
const digest = /^[a-f0-9]{64}$/;
const key = (r: Entry) => r.store + '/' + r.sku;
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw Error('Hai danh sách không khớp thời điểm, số dư hoặc phiên bản. Hãy đọc lại bản tin.');
}
function checked({ dataset, index, revision, data: d }: MinuteCatalog) {
  const w = d.watch;
  requireMatch(dataset === 'tw-nhi' && scopeMatches(d.date,revision) && digest.test(index) &&
    d.date !== '2020-03-23' && d.scoreStatus === 'EXPLORATORY' && d.scoreIndex && digest.test(d.scoreIndex) &&
    Number.isInteger(d.step) && d.step >= 0 && d.step <= 60 && typeof d.fresh === 'boolean' &&
    d.instant.startsWith(d.date) && d.asOf.startsWith(d.date) && Date.parse(d.instant) <= Date.parse(d.asOf) &&
    w && digest.test(w.model) && w.lookback === 5 && w.target === 'PUBLISHED_ZERO' && w.status === 'EXPLORATORY' &&
    Number.isSafeInteger(w.total) && w.total > 0 && w.total <= 18000 && w.budget === Math.ceil(w.total / 100) &&
    w.items.length === w.budget && w.repeats === w.items.filter(r => r.previous !== null).length);
  const seen = new Set<string>();
  const items = w.items.map((r,i) => {
    const prev = w.items[i-1];
    requireMatch(/^TW-[0-9A-F]{14}$/.test(r.store) && ['MASK-A','MASK-C'].includes(r.sku) &&
      !seen.has(key(r)) && r.position === i+1 && Number.isSafeInteger(r.remaining) && r.remaining > 0 &&
      Number.isFinite(r.risk) && r.risk >= 0 && r.risk <= 1 &&
      (!prev || prev.risk > r.risk || (prev.risk === r.risk && key(prev) < key(r))) &&
      (r.previous === null || (Number.isInteger(r.previous) && r.previous >= Math.max(0,d.step-5) && r.previous < d.step)));
    seen.add(key(r));
    return { store: r.store, sku: r.sku, position: r.position, remaining: r.remaining, risk: r.risk, previous: r.previous };
  });
  return { index, revision, date: d.date, step: d.step, instant: d.instant, asOf: d.asOf, fresh: d.fresh,
    scoreIndex: d.scoreIndex, model: w.model, total: w.total, items };
}

async function checksum(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2,'0')).join('');
}

export async function compareReminders(current: MinuteCatalog, previous?: MinuteCatalog) {
  const now = checked(current);
  const past = previous && checked(previous);
  requireMatch(!past ? now.step === 0 && now.fresh :
    now.index === past.index && now.scoreIndex === past.scoreIndex && now.model === past.model &&
    now.revision === past.revision && now.date === past.date && now.step === past.step+1 &&
    Date.parse(past.asOf) < Date.parse(now.asOf) && (now.fresh ?
      Date.parse(past.instant) < Date.parse(now.instant) : now.instant === past.instant && now.total === past.total));
  const before = new Map(past?.items.map(r => [key(r),r]));
  const rows = now.items.map(item => {
    const prior = before.get(key(item));
    requireMatch(Boolean(prior) === (item.previous === now.step-1));
    if (prior) requireMatch(now.fresh || prior.remaining === item.remaining);
    const changed = !!prior && prior.remaining !== item.remaining;
    const boundary = now.step % 5 === 0;
    const block = !prior || changed || boundary;
    const rising = !!prior && item.risk > prior.risk;
    const keep = { all: true, first: item.previous === null, republish: !prior || now.fresh,
      block, rising: block || rising };
    return { ...item, priorRemaining: prior?.remaining ?? null, priorRisk: prior?.risk ?? null,
      changed, boundary, rising, keep };
  });
  const observedSnapshotChecksum = await checksum(now);
  const configuration = { rules: reminderRules, lookback: 5, origin: 0, budget: 'ORIGINAL_TOP_ONE_PERCENT' };
  const inputChecksum = await checksum([version, configuration, observedSnapshotChecksum, past ?? null]);
  const result = { scenarioVersion: version, status: 'SIMULATION_ONLY', comparisonReference: 'all',
    seed: null, realOrders: false, modelVersion: now.model, configuration, observedSnapshotChecksum, inputChecksum,
    replayReference: { dataset: current.dataset, revision: now.revision, index: now.index, scoreIndex: now.scoreIndex,
      date: now.date, step: now.step, asOf: now.asOf, instant: now.instant, previousAsOf: past?.asOf ?? null },
    assumptions: ['ARCHIVE_TIME_PROXY','APPEARANCE_IS_NOT_AN_ACTION','NO_SUBSTITUTION'],
    evidence: 'PUBLIC_ARCHIVE_RANKING_ONLY', rows };
  return { ...result, outputChecksum: await checksum(result) };
}
export type ReminderPlan = Awaited<ReturnType<typeof compareReminders>>;

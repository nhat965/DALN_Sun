import { z } from 'zod';
import { fetchInventory, offset } from './contract';
import { evidenceDigest } from './evidenceDigest';
import type { PlanSelection } from './Replenishment';

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const day = z.iso.date();
const n = z.number().int().nonnegative();
const days = n.max(90);
const observed = z.strictObject({
  day, stock: z.number().int().nullable(), sales: n.nullable(), snapshot: sha,
  reason: z.enum(['OBSERVED','RETURN','MIXED','MISSING','CONFLICT','UNVERIFIED']), records: n,
  references: z.array(z.string().regex(/^set-(?:c\/daily|d\/sales)\.parquet#[1-9][0-9]{0,7}$/)).max(4),
});
const coverage = z.strictObject({
  expected: days.positive(), available: days, beyondEnd: days, reported: days, missing: days,
  returns: days, other: days, positive: days, zero: days, negative: days, unknown: days,
});
const totals = z.strictObject({
  lost: n, filled: n, stockoutDays: days, firstShortDay: days.positive().nullable(), unitDays: n, ending: n,
});
const run = z.strictObject({ status: z.enum(['SIMULATION_ONLY','CAPACITY_CONFLICT']),
  metrics: totals.nullable(), firstExcessDay: days.positive().nullable() });
const trace = z.array(z.strictObject({ stock: n, lost: n })).min(1).max(90);
const path = z.array(n).min(1).max(90);
const trial = z.strictObject({
  id, scenario: sha, projectedSalesPath: n, projectedLost: n, receipts: n, arrivals: path, even: run,
  recorded: run.extend({ path: trace.nullable() }),
});
const report = z.strictObject({
  version: z.literal('inventory.simulation-review.1'), dataset: z.enum(['set-c','set-d']), index: sha,
  revision: z.string().regex(/^[a-f0-9]{40}$/), store: id, sku: id, channel: id, date: day,
  snapshot: sha, initial: n, scenarioVersion: z.string().max(64), modelVersion: z.string().max(64),
  inputChecksum: sha, planChecksum: sha, seed: n, draw: z.literal(1), samples: n.positive().max(300),
  reference: z.string().max(512), through: day, coverage, observed: z.array(observed).max(90),
  complete: z.boolean(), total: n.nullable(), mode: z.literal('POST_REVIEW'), status: z.literal('RETROSPECTIVE_ONLY'),
  evidence: z.literal('RECORDED_SALES'), simulation: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false),
  treatment: z.literal('FROZEN_RECEIPTS'), conversion: z.literal('ONE_FOR_ONE_UNVERIFIED'), reviewInputChecksum: sha,
  comparison: z.strictObject({ noReceiptsLost: n, level: path, trials: z.array(trial).length(3) }).nullable(),
  outputChecksum: sha,
});

export type PlanReview = z.infer<typeof report>;
const sum = (values: number[]) => values.reduce((a,b) => a+b,0);
function match(value: unknown): asserts value {
  if (!value) throw Error('Hậu kiểm không khớp với lịch giao, ngày chốt hoặc dòng bán. Vui lòng tải lại.');
}

export async function readSimulationReview(selection: PlanSelection, signal: AbortSignal) {
  const { run, plan:p, scenario } = selection;
  const { dataset, store, sku, channel, date, index, revision, snapshot, inputChecksum, outputChecksum: wanted } = p;
  const q = { dataset, store, sku, channel, date, index, revision, review: '1' };
  const data = await fetchInventory('simulation-review',q,report,signal,{ scenario,snapshot,inputChecksum,outputChecksum:wanted });
  const { outputChecksum, ...result } = data;
  const { mode, status, evidence, simulation, realOrders, treatment, conversion, reviewInputChecksum, comparison, ...origin } = result;
  const [before, after] = await Promise.all([evidenceDigest(origin),evidenceDigest(result)]);
  signal.throwIfAborted();
  match(before === reviewInputChecksum && after === outputChecksum &&
    origin.index === index && origin.revision === revision && origin.dataset === dataset &&
    origin.store === store && origin.sku === sku && origin.channel === channel && origin.date === date &&
    origin.snapshot === snapshot && origin.inputChecksum === inputChecksum && origin.planChecksum === wanted &&
    origin.initial === run.initial && origin.seed === run.seed && origin.samples === run.configuration.samples &&
    origin.scenarioVersion === p.version && origin.modelVersion === run.modelVersion);
  const { coverage:c, total, observed:rows } = origin;
  const count = (fn: (r: PlanReview['observed'][number])=>boolean) => rows.filter(fn).length;
  match(c.expected === run.configuration.days && c.available === rows.length &&
    c.beyondEnd === c.expected-rows.length && origin.through === offset(date,c.available) &&
    c.missing === count(r=>r.reason === 'MISSING') && c.reported === count(r=>r.reason === 'OBSERVED') &&
    c.returns === count(r=>['RETURN','MIXED'].includes(r.reason)) && c.other === c.available-c.reported-c.returns-c.missing &&
    c.zero === count(r=>r.stock === 0) && c.unknown === count(r=>r.stock === null) &&
    c.negative === count(r=>r.stock !== null && r.stock < 0) && c.positive === count(r=>r.stock !== null && r.stock > 0) &&
    rows.every((r,i)=>r.day === offset(date,i+1) && (r.reason !== 'OBSERVED' || r.sales !== null && !!r.records) &&
      r.references.length === Math.min(4,r.records) && r.references.every(ref=>ref.startsWith(dataset+'/'))) &&
    origin.complete === (c.reported === c.expected) && origin.complete === !!comparison &&
    (total !== null) === origin.complete);
  if (!comparison || total === null) return data;
  match(total === sum(rows.map(r=>r.sales!)) && sum(comparison.level) === total &&
    comparison.level.length === c.expected && comparison.noReceiptsLost === Math.max(0,total-run.initial));
  for (const [i,t] of comparison.trials.entries()) {
    const s = run.scenarios[i];
    match(s.id === t.id && s.outputChecksum === t.scenario && s.daily.length === c.expected &&
      s.firstSample.lostDemandUnits === t.projectedLost && t.projectedSalesPath === sum(s.daily.map(d=>d.demandUnits)) &&
      t.arrivals.length === c.expected && t.receipts === sum(t.arrivals) &&
      s.daily.every((d,j)=>d.receivedUnits === t.arrivals[j] && d.date === rows[j].day));
    for (const mode of [t.recorded,t.even]) {
      const m = mode.metrics;
      match(mode.status === 'CAPACITY_CONFLICT' ? !m && mode.firstExcessDay && mode.firstExcessDay <= c.expected :
        m && !mode.firstExcessDay && m.lost+m.filled === total && m.ending === run.initial+t.receipts-m.filled &&
        m.stockoutDays <= c.expected && Boolean(m.firstShortDay) === (m.lost>0));
    }
    const { path, metrics:m } = t.recorded;
    match(path && m ? path.length === c.expected && path.at(-1)?.stock === m.ending &&
      sum(path.map(v=>v.lost)) === m.lost && sum(path.map(v=>v.stock)) === m.unitDays &&
      path.filter(v=>v.lost>0).length === m.stockoutDays && (path.findIndex(v=>v.lost>0)+1 || null) === m.firstShortDay &&
      path.every((v,j)=>v.lost<=rows[j].sales! && (path[j-1]?.stock ?? run.initial)+t.arrivals[j] ===
        v.stock+rows[j].sales!-v.lost) : !path && !m);
  }
  return data;
}

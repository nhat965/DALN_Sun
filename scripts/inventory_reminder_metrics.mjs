// Outcome matching is intentionally absent from the browser and the schedule generator.
import assert from 'node:assert/strict';
import { reminderRules as rules } from '../frontend/src/intelligence/inventory/reminders.ts';

const byRule = build => Object.fromEntries(rules.map(rule => [rule,build()]));
const fraction = (n, d) => d ? n / d : null;
const count = () => ({ issued: 0, lost: 0, skipped: 0 });
const transitions = () => ({ eligible: 0, hits: 0, lost: 0, shortened: 0, hitsBeforeSourceTime: 0,
  leadSeconds: [], shorterBySeconds: [] });
const rows = () => byRule(() => ({ issued: 0, skipped: 0, changedKept: 0, changedSkipped: 0,
  unique: new Set(), load: Array(61).fill(0), point: { zero: 0, positive: 0, missing: 0, outside: 0 },
  publications: transitions(), distinctReadings: transitions() }));
const sec = (after,before) => (Date.parse(after)-Date.parse(before))/1000;
function distribution(values) {
  if (!values.length) return null;
  values.sort((a,b) => a-b);
  const pick = p => values[Math.ceil(p*values.length)-1];
  return { min: values[0], p50: pick(.50), p95: pick(.95), max: values.at(-1) };
}

// Eligibility depends only on the published series. At most one match per transition per rule.
export function* zeroWindows(timeline, distinct = false) {
  let positive = [];
  for (const value of timeline) {
    if (distinct && !value.fresh) continue;
    if (value.remaining === 0 && positive.length === 5) {
      yield { start: positive[0], end: value.step };
    }
    if (value.remaining > 0) {
      positive.push(value.step);
      if (positive.length > 5) positive.shift();
    } else positive = [];
  }
}

export function matchWindow({ start, end }, prompts, timeline) {
  const zero = timeline[end];
  const lead = {};
  for (const rule of rules) {
    for (let t = start; t < end; t++) {
      if (prompts.get(t)?.keep[rule]) {
        lead[rule] = { step: t, seconds: sec(zero.at,timeline[t].at), beforeSource: timeline[t].at < zero.instant };
        break;
      }
    }
  }
  return lead;
}

function uncertainty(clusters) {
  let seed = 2601;
  const draw = () => {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
    return Math.floor(seed * clusters.length / 4294967296);
  };
  const estimates = byRule(() => ({ skippedShare: [], lossPerEvent: [] }));
  for (let i = 0; i < 1000; i++) {
    let n = 0, cases = 0;
    const sample = byRule(count);
    for (let f = 0; f < clusters.length; f++) {
      const x = clusters[draw()];
      n += x.issued;
      cases += x.eligible;
      for (const rule of rules) {
        sample[rule].lost += x.byRule[rule].lost;
        sample[rule].skipped += x.byRule[rule].skipped;
      }
    }
    assert.ok(n > 0 && cases > 0);
    for (const rule of rules) {
      estimates[rule].skippedShare.push(sample[rule].skipped/n);
      estimates[rule].lossPerEvent.push(sample[rule].lost/cases);
    }
  }
  for (const estimate of Object.values(estimates)) {
    for (const [k,x] of Object.entries(estimate)) {
      x.sort((a,b) => a-b);
      estimate[k] = [x[24],x[974]];
    }
  }
  return { seed: 2601, resamples: 1000, method: 'PERCENTILE_FACILITY_PAIRED', intervals95: estimates };
}

export function reviewSchedules(schedules, facilities, reader, date) {
  const byPair = new Map();
  const cohorts = { pooled: rows(), 'MASK-A': rows(), 'MASK-C': rows() };
  const examples = byRule(() => ({}));
  let reviewed = 0;
  for (const [t,plan] of schedules.entries()) {
    assert.equal(plan.replayReference.step,t);
    for (const row of plan.rows) {
      const key = row.store + '/' + row.sku;
      if (!byPair.has(key)) byPair.set(key,new Map());
      assert.ok(!byPair.get(key).has(t));
      byPair.get(key).set(t,row);
      assert.ok(row.keep.all && (row.previous !== null || rules.every(rule => row.keep[rule])));
      assert.ok(!row.changed || row.keep.block && row.keep.rising && row.keep.republish);
    }
  }

  const clusters = [];
  for (const store of facilities) {
    const cluster = { issued: 0, eligible: 0, byRule: byRule(count) };
    clusters.push(cluster);
    for (const sku of ['MASK-A','MASK-C']) {
      const key = store + '/' + sku;
      const prompts = byPair.get(key) ?? new Map();
      const { timeline } = reader.select({ store, sku, step: 60, date });
      const groups = [cohorts.pooled,cohorts[sku]];
      assert.equal(timeline.length,61);
      for (const [step,row] of prompts) {
        const value = timeline[step];
        const target = timeline[step+5];
        const review = reader.outcome({ store, sku, date, step });
        const kind = !target ? 'outside' : target.remaining === null ? 'missing' : target.remaining ? 'positive' : 'zero';
        assert.equal(value.remaining,row.remaining);
        assert.equal(value.at,schedules[step].replayReference.asOf);
        assert.equal(value.instant,schedules[step].replayReference.instant);
        assert.equal(review.status, !target ? 'OUTSIDE_WINDOW' : kind === 'missing' ? 'MISSING' : 'OBSERVED');
        assert.equal(review.onHand,target?.remaining);
        assert.equal(review.asOf,target?.at);
        reviewed++;
        cluster.issued++;
        for (const rule of rules) {
          if (!row.keep[rule]) cluster.byRule[rule].skipped++;
          for (const group of groups) {
            const g = group[rule];
            if (row.keep[rule]) {
              g.issued++;
              g.unique.add(key);
              g.load[step]++;
              if (row.changed) g.changedKept++;
              g.point[kind]++;
            } else {
              g.skipped++;
              if (row.changed) g.changedSkipped++;
            }
          }
        }
      }
      for (const distinct of [false,true]) {
        const field = distinct ? 'distinctReadings' : 'publications';
        for (const window of zeroWindows(timeline, distinct)) {
          const lead = matchWindow(window,prompts,timeline);
          if (!distinct) cluster.eligible++;
          for (const rule of rules) {
            const hit = lead[rule], ref = lead.all;
            const lost = ref && !hit;
            const shorter = hit && hit.step !== ref.step;
            if (lost && !distinct) cluster.byRule[rule].lost++;
            if (!distinct && (lost || shorter)) {
              const name = lost ? 'firstLost' : 'firstShorter';
              examples[rule][name] ??= { store, sku, start: window.start, zeroStep: window.end, ref,
                kept: hit ?? null, prompt: prompts.get(ref.step), outputChecksum: schedules[ref.step].outputChecksum };
            }
            for (const group of groups) {
              const g = group[rule][field];
              g.eligible++;
              if (hit) {
                assert.ok(hit.seconds > 0 && hit.seconds <= ref.seconds);
                g.hits++;
                if (hit.beforeSource) g.hitsBeforeSourceTime++;
                g.leadSeconds.push(hit.seconds);
                if (shorter) {
                  g.shortened++;
                  g.shorterBySeconds.push(ref.seconds-hit.seconds);
                }
              } else if (lost) g.lost++;
            }
          }
        }
      }
    }
  }
  assert.equal(reviewed,schedules.reduce((sum,p) => sum+p.rows.length,0));
  for (const group of Object.values(cohorts)) {
    for (const g of Object.values(group)) {
      assert.equal(g.issued+g.skipped,group.all.issued);
      assert.equal(g.issued,Object.values(g.point).reduce((a,b) => a+b));
      g.unique = g.unique.size;
      assert.equal(g.unique,group.all.unique);
      g.load = distribution(g.load);
      g.skippedShare = fraction(g.skipped,group.all.issued);
      g.point.precision = fraction(g.point.zero,g.point.zero+g.point.positive);
      for (const field of ['publications','distinctReadings']) {
        const t = g[field];
        assert.equal(t.hits+t.lost,group.all[field].hits);
        t.recall = fraction(t.hits,t.eligible);
        t.leadSeconds = distribution(t.leadSeconds);
        t.shorterBySeconds = distribution(t.shorterBySeconds);
      }
    }
  }
  return { facilities: clusters.length, reviewed, cohorts, examples, uncertainty: uncertainty(clusters) };
}

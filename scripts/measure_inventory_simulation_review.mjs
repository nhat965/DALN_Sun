// Paired, retrospective conditional replay. The policy remains the one
// invoked by the product and never sees the sales used for scoring.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { defaultStudy } from '../packages/retail_dashboard/inventory_store.mjs';
import { shiftDay, inventoryRevision } from '../packages/contracts/inventory_source.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { createInventoryQuery, inventoryBase, inventoryHistory } from '../packages/retail_dashboard/inventory_api.mjs';
import { inventoryPredictions } from '../packages/retail_dashboard/inventory_predictions.mjs';
import { planningAvailability, simulateReplenishment, simulationVersion } from '../packages/retail_dashboard/inventory_simulation.mjs';
import { reviewSimulation, simulationReviewVersion } from '../packages/retail_dashboard/inventory_simulation_review.mjs';
import { writeStudy } from './inventory_output.mjs';

const protocol = 'configs/research/inventory-simulation-review-v1.json';
const read = file => readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll('\r\n','\n');
const p = JSON.parse(read(protocol));
const f = JSON.parse(read('configs/research/inventory-forecast-v1.json')).windows['set-c'];
const hash = () => createHash('sha256');
const files = [protocol, 'scripts/measure_inventory_simulation_review.mjs',
  ...['inventory_simulation_review','inventory_simulation','whatif_operations','inventory_predictions',
    'inventory_store','inventory_api'].map(n=>'packages/retail_dashboard/'+n+'.mjs')];
const hashes = Object.fromEntries(files.map(file=>[file,hash().update(read(file)).digest('hex')]));
const dataset = p.primaryDataset;
const arms = p.origins;
const leads = [p.plan.leadTime,p.plan.alternatives.B.leadTime,p.plan.alternatives.C.leadTime];
assert.deepEqual([p.schema,p.revision,p.engine,p.horizon,p.step,p.originsPerFold*p.step],
  [simulationReviewVersion,inventoryRevision,simulationVersion,7,7,f.length]);
assert.deepEqual(p.foldStart,Array.from({length:f.folds},(_,i)=>shiftDay(f.first,i*f.stride)));
assert.deepEqual(arms,['history','point','q90']);
assert.deepEqual(leads,[3,1,7]);
const by = (keys,fn)=>Object.fromEntries(keys.map(k=>[k,fn(k)]));
const sum = items=>items.reduce((n,v)=>n+v,0);
const tally = () => ({ origins:0, blockedBalance:0, insufficientHistory:0, noForecast:0,
  planned:0, incomplete:0, dueToMissing:0, dueToReturns:0, dueToOther:0, beyondEnd:0, complete:0 });
const trial = () => ({ projectedLost:0, lost:0, unitsFilled:0, receipts:0, unitDays:0, stockoutDays:0, ending:0,
  lostEven:0, worseTiming:0, betterTiming:0, withShortage:0, unanticipated:0, projectedButAbsent:0 });
const group = () => ({ n:0, sales:0, noReceiptsLost:0, byRate:by(arms,()=>({
  projected:0, absoluteError:0, underUnits:0, overUnits:0, pinball90:0, lead:by(leads,trial),
})) });
const audit = { planned:0, trials:0, dates:0, responseChecks:0, maxResponseBytes:0,
  snapshotDigests:0, planDigests:0, scenarioDigests:0, reviewDigests:0 };
const total = group(), support = tally(), folds = {}, stores = {};
const cohorts = by(['zero','oneToThree','fourPlus','positiveThroughout','possibleCensoring'],group);
const selected = {}, checked = new Set();
const decisions = hash(), outcomes = hash(), responses = hash();
const memory = [];
const cpu = process.cpuUsage(), start = performance.now();

function add(g, results) {
  const { total:sales, comparison:{noReceiptsLost} } = results.history.review;
  g.n++;
  g.sales+=sales;
  g.noReceiptsLost+=noReceiptsLost;
  for (const arm of arms) {
    const { plan,review } = results[arm];
    const v = g.byRate[arm];
    const projected = plan.forecastReference?.units ?? plan.configuration.dailyDemand*p.horizon;
    v.projected += projected;
    v.absoluteError += Math.abs(projected-sales);
    v.underUnits += Math.max(0,sales-projected);
    v.overUnits += Math.max(0,projected-sales);
    v.pinball90 += (sales >= projected ? .9 : .1)*Math.abs(projected-sales);
    for (const [i,entry] of review.comparison.trials.entries()) {
      const x = v.lead[leads[i]];
      const { metrics:m } = entry.recorded;
      const even = entry.even.metrics;
      x.projectedLost += entry.projectedLost;
      x.lost += m.lost;
      x.unitsFilled += m.filled;
      x.receipts += entry.receipts;
      x.unitDays += m.unitDays;
      x.stockoutDays += m.stockoutDays;
      x.ending += m.ending;
      x.lostEven += even.lost;
      x.worseTiming += Number(m.lost > even.lost);
      x.betterTiming += Number(m.lost < even.lost);
      x.withShortage += Number(m.lost > 0);
      x.unanticipated += Number(m.lost > 0 && !entry.projectedLost);
      x.projectedButAbsent += Number(!m.lost && entry.projectedLost > 0);
    }
  }
}

function finish(g) {
  for (const arm of arms) {
    const row = g.byRate[arm];
    row.mae = g.n ? row.absoluteError/g.n : null;
    row.wape = g.sales ? row.absoluteError/g.sales : null;
    row.meanPinball90 = g.n ? row.pinball90/g.n : null;
    for (const t of Object.values(row.lead)) {
      assert.equal(t.lost+t.unitsFilled,g.sales);
      assert.ok(t.lost <= g.noReceiptsLost && t.withShortage <= g.n);
      t.fillRate = g.sales ? t.unitsFilled/g.sales : null;
    }
  }
}

function contrast(arm) {
  const pairs = Object.values(stores).map(g=>{
    const x = g.byRate[arm].lead[3], base = g.byRate.history.lead[3];
    return { n:g.n,lost:x.lost-base.lost, unitDays:x.unitDays-base.unitDays };
  });
  let state = 37429;
  const draw = () => {
    state = (Math.imul(1664525,state)+1013904223)>>>0;
    return pairs[Math.floor(state*pairs.length/4294967296)];
  };
  const sample = { lost:[],unitDays:[] };
  for (let i=0;i<2000;i++) {
    const batch = pairs.map(draw);
    const n = sum(batch.map(x=>x.n));
    assert.ok(n>0);
    for (const key of Object.keys(sample)) sample[key].push(sum(batch.map(v=>v[key]))/n);
  }
  return by(Object.keys(sample), key=>{
    const d = pairs.map(t=>t[key]);
    const sorted = sample[key].sort((a,b)=>a-b);
    return { difference:sum(d), perOrigin:sum(d)/total.n,
      ci95:[sorted[49],sorted[1949]], lowerStores:d.filter(x=>x<0).length, tiedStores:d.filter(x=>x===0).length,
      higherStores:d.filter(x=>x>0).length };
  });
}

// Check the original payloads even when the next seven sales records are
// incomplete. None of these checks requires a future observation.
function verifyPlan(plan, snapshot) {
  const {outputChecksum, ...rest} = plan;
  const {inputChecksum, scenarios, initial, start, status, demandTreatment, realOrders, assumptions, ...signature} = rest;
  assert.equal(signature.observedSnapshotChecksum,snapshot);
  assert.equal(inputChecksum,evidenceChecksum(signature));
  assert.equal(outputChecksum,evidenceChecksum(rest));
  assert.deepEqual(scenarios.map(s=>s.id),p.plan.scenarios);
  for (const {outputChecksum:expected,...scenario} of scenarios) {
    assert.equal(expected,evidenceChecksum([inputChecksum,scenario]));
    audit.scenarioDigests++;
  }
  audit.planDigests++;
}

function validate(plan, review) {
  const {outputChecksum,...rest} = review;
  assert.equal(outputChecksum,evidenceChecksum(rest));
  const {mode,status,evidence,simulation,realOrders,treatment,conversion,reviewInputChecksum,comparison,...input} = rest;
  assert.equal(reviewInputChecksum,evidenceChecksum(input));
  audit.reviewDigests++;
  assert.equal(plan.outputChecksum,review.planChecksum);
  assert.equal(plan.observedSnapshotChecksum,review.snapshot);
  assert.equal(plan.inputChecksum,review.inputChecksum);
  assert.equal(review.comparison === null,!review.complete);
  if (!review.complete) return;
  assert.equal(sum(review.observed.map(r=>r.sales)),review.total);
  assert.equal(sum(review.comparison.level),review.total);
  for (const [i,t] of review.comparison.trials.entries()) {
    const s = plan.scenarios[i];
    assert.equal(s.policy.leadTime,leads[i]);
    assert.equal(s.outputChecksum,t.scenario);
    assert.deepEqual(t.arrivals,s.daily.map(e=>e.receivedUnits));
    for (const w of [t.recorded,t.even]) {
      assert.equal(w.status,'SIMULATION_ONLY');
      const m = w.metrics;
      assert.equal(m.lost+m.filled,review.total);
      assert.equal(m.ending,review.initial+t.receipts-m.filled);
    }
    assert.equal(t.recorded.metrics.unitDays,sum(t.recorded.path.map(e=>e.stock)));
    assert.equal(t.recorded.metrics.lost,sum(t.recorded.path.map(e=>e.lost)));
    audit.trials++;
  }
}

function compareServed(api, q, result) {
  const link = { ...q, index:p.index, revision:p.revision,review:'1' };
  const response = api.query(inventoryBase+'simulation-review.json',new URLSearchParams(link).toString(),result.body);
  assert.equal(response.status,200,response.body.code);
  assert.deepEqual(response.body.data,result.review);
  const bytes = Buffer.byteLength(JSON.stringify(response.body));
  assert.ok(bytes <= 512*1024);
  audit.maxResponseBytes = Math.max(audit.maxResponseBytes,bytes);
  responses.update(result.review.outputChecksum);
  audit.responseChecks++;
}

function examples(api, q, results, fold) {
  const a = results.history.review.comparison.trials[0];
  const b = results.point.review.comparison.trials[0];
  const c = results.q90.review.comparison.trials[0];
  const strict = results.history.review.coverage.positive === p.horizon;
  const candidates = {
    first:!checked.has(fold),
    timing:strict && a.recorded.metrics.lost > a.even.metrics.lost && a.projectedLost === 0,
    early:strict && a.recorded.metrics.lost > results.history.review.comparison.trials[1].recorded.metrics.lost,
    protected:strict && b.recorded.metrics.lost < a.recorded.metrics.lost,
    regression:strict && b.recorded.metrics.lost > a.recorded.metrics.lost,
    safetyTrade:strict && c.recorded.metrics.lost < b.recorded.metrics.lost && c.recorded.metrics.unitDays > b.recorded.metrics.unitDays,
    closingZero:!strict && results.history.review.total>0,
  };
  const matches = Object.keys(candidates).filter(name=>candidates[name] && (!selected[name] || name==='first'));
  if (!matches.length) return;
  checked.add(fold);
  for (const arm of arms) compareServed(api,q,results[arm]);
  const brief = { ...q, initial:results.history.review.initial, sales:results.history.review.observed.map(r=>r.sales),
    byRate:by(arms,arm=>{
      const { review } = results[arm];
      return { checksum:review.outputChecksum, snapshot:review.snapshot, trials:review.comparison.trials.map((t,i)=>({
        lead:leads[i],planned:t.projectedSalesPath,receipts:t.arrivals,projectedLost:t.projectedLost,
        lost:t.recorded.metrics.lost,lostEven:t.even.metrics.lost,unitDays:t.recorded.metrics.unitDays,
      })) };
    }) };
  for (const key of matches) selected[key==='first'?'first-'+fold:key] = brief;
}

function assess(reader, models, api, q, fold) {
  const increment = key=>{ support[key]++; folds[fold].support[key]++; };
  increment('origins');
  const detail = inventoryHistory(reader,q);
  const { state } = detail;
  const { checksum,snapshotId,...content } = state;
  assert.equal(checksum,evidenceChecksum(content));
  assert.equal(snapshotId,'snapshot:'+checksum.slice(0,32));
  audit.snapshotDigests++;
  const initial = state.onHand;
  const available = planningAvailability(detail);
  if (!available.allowed) return increment('blockedBalance');
  if (!available.canEstimate) return increment('insufficientHistory');
  const predictions = models.read(reader,q,q.date);
  assert.equal(predictions.checksum,p.forecastIndex);
  const forecast = predictions.current.find(r=>r.horizon===7);
  if (!forecast) return increment('noForecast');
  assert.ok(forecast.cutoff<=q.date && predictions.version===p.forecast);
  detail.predictions=predictions;
  // Materialize all proposed schedules first, before any retrospective reads.
  const results = by(arms,arm=>{
    const scenario = arm==='history' ? p.plan : { ...p.plan,
      forecastInput:{statistic:arm,index:predictions.checksum,model:forecast.model} };
    const plan = simulateReplenishment(detail,scenario);
    verifyPlan(plan,state.checksum);
    const body = { scenario,snapshot:state.checksum,inputChecksum:plan.inputChecksum,outputChecksum:plan.outputChecksum };
    decisions.update(plan.outputChecksum);
    audit.planned++;
    return {plan,body};
  });
  increment('planned');
  for (const r of Object.values(results)) {
    const review = r.review = reviewSimulation(reader,detail,r.body);
    validate(r.plan,review);
    assert.equal(state.checksum,review.snapshot);
    outcomes.update(review.outputChecksum);
    assert.deepEqual(review.observed,results.history.review.observed);
  }
  const review = results.history.review;
  if (!review.complete) {
    const key = review.coverage.returns ? 'withReturn' : review.coverage.missing ? 'withGap' : 'other';
    if (!selected[key]) {
      for (const arm of arms) compareServed(api,q,results[arm]);
      selected[key] = { ...q, initial, coverage:review.coverage, snapshot:state.checksum,
        digests:by(arms,arm=>results[arm].review.outputChecksum) };
    }
    increment('incomplete');
    if (review.coverage.returns) increment('dueToReturns');
    if (review.coverage.missing) increment('dueToMissing');
    if (review.coverage.other) increment('dueToOther');
    if (review.coverage.beyondEnd) increment('beyondEnd');
    return;
  }
  increment('complete');
  const level = initial===0 ? 'zero' : initial<=3 ? 'oneToThree' : 'fourPlus';
  const condition = review.coverage.positive===p.horizon ? 'positiveThroughout' : 'possibleCensoring';
  for (const g of [total,folds[fold].matched,stores[q.store]??=group(),cohorts[level],cohorts[condition]]) add(g,results);
  examples(api,q,results,fold);
}

function study() {
  const reader = openInventory(dataset);
  const api = createInventoryQuery(), models = inventoryPredictions(defaultStudy());
  try {
    assert.equal(reader.sha256,p.index);
    for (const first of p.foldStart) {
      const fold = folds[first]={ support:tally(),matched:group() };
      for (let i=0;i<p.originsPerFold;i++) {
        const date = shiftDay(first,i*p.step);
        const before = support.origins;
        for (const {store,first:known} of reader.stores) {
          if (known>date) continue;
          for (const {sku,channel} of reader.catalog(store,date)) assess(reader,models,api,{dataset,store,sku,channel,date},first);
        }
        assert.ok(reader.unchanged());
        audit.dates++;
        memory.push(process.memoryUsage.rss());
        console.log(date, 'origins',support.origins-before, 'matched so far',support.complete);
      }
      assert.equal(fold.support.complete,fold.matched.n);
    }
    assert.equal(checked.size,p.foldStart.length);
    assert.equal(support.origins,support.blockedBalance+support.insufficientHistory+support.noForecast+support.planned);
    assert.equal(support.planned,support.complete+support.incomplete);
    assert.equal(support.complete,total.n);
    assert.equal(audit.planned,support.planned*arms.length);
    assert.equal(audit.snapshotDigests,support.origins);
    assert.equal(audit.planDigests,audit.planned);
    assert.equal(audit.scenarioDigests,audit.planned*leads.length);
    assert.equal(audit.reviewDigests,audit.planned);
    assert.equal(audit.trials,total.n*arms.length*leads.length);
    assert.equal(cohorts.zero.n+cohorts.oneToThree.n+cohorts.fourPlus.n,total.n);
    assert.equal(cohorts.positiveThroughout.n+cohorts.possibleCensoring.n,total.n);
    assert.equal(sum(Object.values(stores).map(g=>g.n)),total.n);
    for (const g of [total,...Object.values(cohorts),...Object.values(stores),...Object.values(folds).map(v=>v.matched)]) finish(g);
    const contrasts = { pointMinusHistory:contrast('point'), q90MinusHistory:contrast('q90') };
    const spent = process.cpuUsage(cpu);
    return { schema:p.schema, stage:p.stage, classification:p.classification, protocol, hashes, dataset,
      index:p.index,revision:p.revision,forecastIndex:p.forecastIndex,model:p.forecast,engine:p.engine,
      units:'Recorded sales, conditional inventory units and unit-days. Gap causes may overlap. Values by lead include only complete paths. Quantile is a decision input, not a mean forecast.',
      boundary:p.boundary, support, total, folds, cohorts, contrasts,
      stores:by(Object.keys(stores),store=>{
        const g=stores[store];
        return { n:g.n,sales:g.sales,lead3:by(arms,arm=>g.byRate[arm].lead[3]) };
      }),
      examples:selected, audit:{...audit,orderedPlanDigest:decisions.digest('hex'),orderedReviewDigest:outcomes.digest('hex'),
        servedDigest:responses.digest('hex')},
      timing:{wallSeconds:(performance.now()-start)/1000,cpuSeconds:(spent.user+spent.system)/1e6,
        meanEndOfDayRss:Math.round(sum(memory)/memory.length),peakRSS:process.resourceUsage().maxRSS*1024} };
  } finally { models.close(); api.close(); reader.close(); }
}
const report = study();
writeStudy('simulation-review',report);
console.log(report.support,report.audit,report.timing);

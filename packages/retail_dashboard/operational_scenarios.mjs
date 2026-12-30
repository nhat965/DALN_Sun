import { createHash } from 'node:crypto';
import { simulateInventory } from './whatif_operations.mjs';

const source = 'SIMULATED_RETAIL';
const horizon = 3600;
const windowSeconds = 1200;
const waitTargetSeconds = 120;
const seeds = Object.freeze([
  202612101, 202612102, 202612103, 202612104, 202612105, 202612106, 202612107, 202612108, 202612109, 202612110,
  202612111, 202612112, 202612113, 202612114, 202612115, 202612116, 202612117, 202612118, 202612119, 202612120,
]);
const demands = [
  { id: 'low', label: 'Thấp', gapSeconds: [95, 65, 100] },
  { id: 'normal', label: 'Thông thường', gapSeconds: [63, 32, 62] },
  { id: 'peak', label: 'Cao điểm', gapSeconds: [51, 18, 43] },
];
const assignments = [
  { id: 'fixed-one', label: 'Một quầy cố định', staff: 2, checkout: [1, 1, 1] },
  { id: 'fixed-two', label: 'Hai quầy cố định', staff: 3, checkout: [2, 2, 2] },
  { id: 'fixed-three', label: 'Ba quầy cố định', staff: 4, checkout: [3, 3, 3] },
  { id: 'peak-flex', label: 'Linh hoạt theo khung giờ', staff: 3, checkout: [1, 3, 2] },
];
const baselineId = 'fixed-two';
const mean = values => values.length ? values.reduce((sum, item) => sum + item, 0) / values.length : null;
const percentile = (values, proportion) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(proportion * values.length) - 1] : null;
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function cohort(seed, demand, { serviceMode,serviceSeconds,arrivalRateMultiplier,replenishmentTaskCount,shiftSeconds = horizon }) {
  const windowSeconds = shiftSeconds / 3;
  const draw = random(seed);
  const jobs = [];
  for (const [window, referenceGap] of demand.gapSeconds.entries()) {
    const nominalGap = referenceGap / arrivalRateMultiplier;
    const start = window * windowSeconds;
    const end = start + windowSeconds;
    let arrival = start + Math.floor(draw() * nominalGap);
    while (arrival < end) {
      const sampledService = serviceSeconds - 20 + Math.floor(draw() * 41);
      jobs.push({ arrival, service: serviceMode === 'fixed' ? serviceSeconds : sampledService });
      arrival += Math.max(1, Math.round(nominalGap * (0.6 + 0.8 * draw())));
    }
  }
  const tasks = Array.from({ length: replenishmentTaskCount }, (_, index) => ({
    arrival: 40 + Math.floor((shiftSeconds - 100) * index / replenishmentTaskCount), service: 100 + Math.floor(draw() * 41),
  }));
  return { jobs, tasks, sha256: createHash('sha256').update(JSON.stringify({ jobs, tasks })).digest('hex') };
}

function staffIntervals(policy, kind, windowSeconds, rest) {
  return Array.from({ length: policy.staff }, (_, worker) => {
    const intervals = [];
    for (const [window, checkout] of policy.checkout.entries()) {
      if ((worker < checkout) !== (kind === 'checkout')) continue;
      const start = window * windowSeconds;
      if (intervals.at(-1)?.end === start) intervals.at(-1).end += windowSeconds;
      else intervals.push({ start, end: start + windowSeconds });
    }
    return rest ? intervals.flatMap(({ start,end }) => [
      { start,end:Math.min(end,rest.start) },{ start:Math.max(start,rest.end),end },
    ].filter(row => row.start < row.end)) : intervals;
  });
}

function schedule(jobs, staff, horizon) {
  const ready = staff.map(() => 0);
  let previousStart = 0;
  return jobs.map(({ arrival, service }) => {
    let best = null;
    for (const [worker, intervals] of staff.entries()) {
      for (const interval of intervals) {
        const start = Math.max(interval.start, ready[worker], arrival, previousStart);
        const end = start + service;
        // Terminal services can run beyond the window and are measured as right-censored.
        if (start >= interval.end || (end > interval.end && interval.end < horizon)) continue;
        if (!best || start < best.start) best = { worker, start, end };
        break;
      }
    }
    if (!best) return { arrival, start: null, end: null, waitLowerBoundSeconds: horizon - arrival, state: 'WAITING' };
    previousStart = best.start;
    ready[best.worker] = best.end;
    const state = best.end < horizon ? 'COMPLETED' : 'IN_SERVICE';
    return { arrival, ...best, state, waitLowerBoundSeconds: best.start - arrival };
  });
}

function maxQueue(events, horizon) {
  const edges = [];
  for (const row of events) {
    const exit = row.start ?? horizon;
    if (exit <= row.arrival) continue;
    edges.push([row.arrival, 1], [exit, -1]);
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let queue = 0;
  let peak = 0;
  for (const [, delta] of edges) {
    queue += delta;
    peak = Math.max(peak, queue);
  }
  return peak;
}

function checkoutDrain(events, jobs, counters, horizon) {
  const ready = Array(counters).fill(horizon);
  let drained = 0;
  for (const [index,event] of events.entries()) {
    if (event.state === 'IN_SERVICE') {
      ready[event.worker] = event.end;
      drained++;
    } else if (event.state === 'WAITING') {
      let worker = 0;
      for (let i = 1; i < counters; i++) if (ready[i] < ready[worker]) worker = i;
      ready[worker] += jobs[index].service;
      drained++;
    }
  }
  return { checkoutDrainSeconds: Math.max(...ready) - horizon, checkoutDrainedCustomers: drained };
}

function runPolicy(inputs, policy, laborRateVndPerHour, horizonSeconds = horizon, rest = null) {
  const horizon = horizonSeconds;
  const checkoutStaff = staffIntervals(policy,'checkout',horizon/3,rest);
  const events = schedule(inputs.jobs, checkoutStaff,horizon);
  const tasks = schedule(inputs.tasks, staffIntervals(policy,'replenishment',horizon/3,rest),horizon);
  const count = state => events.filter(row => row.state === state).length;
  const busySeconds = events.reduce((sum, row) => sum + (row.start === null ? 0 : Math.min(row.end, horizon) - row.start), 0);
  const replenishmentBusySeconds = tasks.reduce((sum, row) => sum + (row.start === null ? 0 : Math.min(row.end, horizon) - row.start), 0);
  const assignedCounterSeconds = checkoutStaff.flat().reduce((sum,{start,end}) => sum+end-start,0);
  return { events, taskEvents:tasks, cohortSha256: inputs.sha256, metrics: { arrivals: events.length, completed: count('COMPLETED'), waiting: count('WAITING'), inService: count('IN_SERVICE'),
    completedAtWaitTarget: events.filter(row => row.state === 'COMPLETED' && row.waitLowerBoundSeconds <= waitTargetSeconds).length,
    maxQueueLength: maxQueue(events,horizon), queueAreaCustomerSeconds: events.reduce((sum, row) => sum + row.waitLowerBoundSeconds, 0),
    counterUtilization: busySeconds / assignedCounterSeconds, staffUtilization: (busySeconds + replenishmentBusySeconds) / (policy.staff * horizon),
    staffHours: policy.staff * horizon / 3600, laborCostVnd: policy.staff * horizon / 3600 * laborRateVndPerHour,
    replenishmentRequested: tasks.length, replenishmentCompleted: tasks.filter(row => row.state === 'COMPLETED').length,
    ...checkoutDrain(events, inputs.jobs, policy.checkout.at(-1),horizon) } };
}

export function createStaffingTrials(config, trialSeeds) {
  const demand = demands.find(row => row.id === config.demand);
  return trialSeeds.map(seed => ({ ...cohort(seed,demand,config),seed }));
}

export function simulateStaffingTrial(inputs, policy, config) {
  return runPolicy(inputs,policy,config.laborRateVndPerHour,config.shiftSeconds,config.rest);
}

export function summarizeStaffingTrials(runs, baseline, includePaired = true) {
  const { metrics,paired } = summarize({ checkout:[] },runs,includePaired ? baseline : null);
  return { metrics,paired };
}

function pairedSummary(baseline, alternative) {
  const paired = baseline.map(({ events }, index) => {
    const both = events.flatMap((row, job) => {
      const counterpart = alternative[index].events[job];
      return row.state === 'COMPLETED' && counterpart.state === 'COMPLETED'
        ? [[row.waitLowerBoundSeconds, counterpart.waitLowerBoundSeconds]] : [];
    });
    return { both, delta: mean(both.map(([first, second]) => second - first)) };
  });
  const common = paired.flatMap(row => row.both);
  const deltas = paired.flatMap(row => row.delta === null ? [] : [row.delta]);
  return { commonCompletedCount: common.length, baselineMeanWaitSeconds: mean(common.map(row => row[0])),
    alternativeMeanWaitSeconds: mean(common.map(row => row[1])), waitDeltaSeconds: mean(common.map(([first, second]) => second - first)),
    p10WaitDeltaSeconds: percentile(deltas, 0.1), p90WaitDeltaSeconds: percentile(deltas, 0.9), pairedReplicationsWithCommonCohort: deltas.length };
}

function summarize(policy, runs, baseline) {
  const averaged = Object.fromEntries(Object.keys(runs[0].metrics).map(key => [key, mean(runs.map(row => row.metrics[key]))]));
  const events = runs.flatMap(row => row.events);
  const waits = events.filter(row => row.start !== null).map(row => row.waitLowerBoundSeconds);
  const meanWaitSeconds = mean(waits);
  const metrics = { ...averaged, meanWaitSeconds, medianWaitSeconds: median(waits), p95WaitSeconds: waits.length >= 20 ? percentile(waits, 0.95) : null,
    startedSampleCount: waits.length, unservedFraction: 1 - (averaged.completed / averaged.arrivals),
    completedFraction: averaged.completed / averaged.arrivals, serviceLevelFraction: averaged.completedAtWaitTarget / averaged.arrivals,
    censoredLowerBoundMeanWaitSeconds: mean(events.map(row => row.waitLowerBoundSeconds)) };
  return { id: policy.id, label: policy.label, metrics, paired: baseline ? pairedSummary(baseline, runs) : null,
    rosters: policy.checkout.map((checkoutCount, window) => ({ startSeconds: window * windowSeconds, endSeconds: (window + 1) * windowSeconds,
      checkoutStaff: Array.from({ length: checkoutCount }, (_, i) => `staff-${i + 1}`),
      replenishmentStaff: Array.from({ length: policy.staff - checkoutCount }, (_, i) => `staff-${checkoutCount + i + 1}`) })),
    replications: runs.map(({ metrics: row, cohortSha256 }, index) => ({ seed: seeds[index], cohortSha256, ...row })) };
}

function checkoutStudies(config, policies) {
  const { laborRateVndPerHour, serviceTarget, arrivalRateMultiplier } = config;
  return demands.map(demand => {
    const trials = seeds.map(seed => cohort(seed, demand, config));
    const comparisons = policies.map(policy => trials.map(input => runPolicy(input, policy, laborRateVndPerHour)));
    const baseline = comparisons[policies.findIndex(policy => policy.id === baselineId)];
    return { id: demand.id, scenarioId: `checkout-${demand.id}-v1`, label: demand.label,
      nominalArrivalGapSeconds: demand.gapSeconds.map(gap => gap / arrivalRateMultiplier),
      baselineId, serviceTarget, waitTargetSeconds,
      trialPins: trials.map((input, index) => ({ seed: seeds[index], sha256: input.sha256, arrivals: input.jobs.length })),
      alternatives: policies.map((policy, index) => summarize(policy, comparisons[index], baseline)) };
  });
}

function inventoryStudy() {
  const forecast = [4, 4, 5, 5, 6, 9, 8, 4, 4, 5, 5, 6, 9, 8];
  const demand = [5, 4, 7, 3, 6, 12, 8, 3, 5, 6, 5, 7, 11, 9];
  const leadTimeDays = 2;
  const leadForecast = Math.ceil(Math.max(...forecast.slice(0, forecast.length - leadTimeDays + 1).map((_, i) =>
    forecast.slice(i, i + leadTimeDays).reduce((sum, row) => sum + row, 0))));
  const costs = { holdingVndPerUnitDay: 2000, orderVnd: 18000, lostSaleVndPerUnit: 22000 };
  const initial = { initialStock: 13, incomingUnits: 8, shipmentDelayDays: 2, horizonDays: demand.length,
    leadTimeDays, orderQuantity: 14 };
  const policies = [
    { id: 'fixed-reorder', label: 'Ngưỡng cố định', reorderPoint: 8, safetyStock: null },
    { id: 'forecast-reorder', label: 'Theo dự báo', reorderPoint: leadForecast + 2, safetyStock: 2 },
    { id: 'safety-stock-reorder', label: 'Tồn an toàn cao hơn', reorderPoint: leadForecast + 5, safetyStock: 5 },
  ];
  return { source, scenarioId: 'inventory-policy-v1', baselineId: policies[0].id,
    assumptions: { ...initial, demand, forecast, leadForecast, costs, policy: 'RECEIVE_THEN_FULFILL_THEN_REORDER', unfulfilled: 'LOST_SALES',
      reorderTiming: 'Forecast-derived thresholds are calculated once from the pinned forecast before simulated demand is applied.' },
    alternatives: policies.map(policy => {
      const result = simulateInventory({ ...initial, demand, reorderPoint: policy.reorderPoint });
      const { metrics } = result;
      const holdingCostVnd = result.events.reduce((sum, row) => sum + row.closingStock * costs.holdingVndPerUnitDay, 0);
      const orderingCostVnd = metrics.ordersPlaced * costs.orderVnd;
      const lostSalesCostVnd = metrics.lostDemandUnits * costs.lostSaleVndPerUnit;
      return { ...policy, metrics: { ...metrics, holdingCostVnd, orderingCostVnd, lostSalesCostVnd,
        totalCostVnd: holdingCostVnd + orderingCostVnd + lostSalesCostVnd },
        days: result.events.map((row, day) => ({ ...row, forecastDemandUnits: forecast[day] })) };
    }) };
}

function recommendations(checkout, inventory, costs) {
  const staffing = checkout.map((study, studyIndex) => {
    const baseline = study.alternatives.find(row => row.id === study.baselineId);
    const eligible = study.alternatives.filter(row => row.metrics.serviceLevelFraction >= study.serviceTarget &&
      row.metrics.replenishmentCompleted >= baseline.metrics.replenishmentCompleted)
      .sort((a, b) => a.metrics.laborCostVnd - b.metrics.laborCostVnd || a.metrics.queueAreaCustomerSeconds - b.metrics.queueAreaCustomerSeconds);
    const selected = eligible[0] ?? baseline;
    const result = selected.metrics;
    return { id: `staffing-${study.id}-v1`, objective: 'Đạt mục tiêu phục vụ và giữ số tác vụ bổ sung hàng trong ngân sách mô phỏng', source,
      scenarioId: study.scenarioId, baselineId: baseline.id, proposedId: selected.id,
      status: eligible.length ? 'REVIEW_SIMULATED_POLICY' : 'NO_POLICY_MEETS_TARGET',
      action: eligible.length ? `Rà soát phương án ${selected.label.toLowerCase()} cho nhu cầu ${study.label.toLowerCase()}.`
        : 'Giữ cấu hình làm đối chứng. Chưa có phương án đạt đồng thời mục tiêu phục vụ và mức bổ sung hàng.',
      expectedImpact: { completedServicesDelta: result.completed - baseline.metrics.completed,
        serviceLevelDelta: result.serviceLevelFraction - baseline.metrics.serviceLevelFraction,
        replenishmentTasksDelta: result.replenishmentCompleted - baseline.metrics.replenishmentCompleted,
        laborCostDeltaVnd: result.laborCostVnd - baseline.metrics.laborCostVnd,
        pairedWaitDeltaSeconds: selected.paired.waitDeltaSeconds },
      costAssumptions: costs,
      tradeOffs: ['Đọc chi phí cùng số lượt chưa phục vụ và công việc bổ sung hàng. Chênh thời gian chờ dùng cùng nhóm hoàn tất ở hai phương án.'],
      constraints: { simulatedOnly: true, requiresHumanReview: true, serviceTarget: study.serviceTarget,
        waitTargetSeconds,
        minimumReplenishmentTasks: baseline.metrics.replenishmentCompleted },
      uncertainty: { pairedP10: selected.paired.p10WaitDeltaSeconds, pairedP90: selected.paired.p90WaitDeltaSeconds,
        replications: seeds.length, interpretation: 'Empirical spread across the pinned synthetic replications.' },
      evidenceReferences: [`/checkout/demands/${studyIndex}/alternatives/${study.alternatives.indexOf(selected)}`, `/checkout/demands/${studyIndex}/trialPins`],
      limitations: ['Lịch mô phỏng một giờ; chưa quan sát chi phí, thời gian nghỉ hoặc nhu cầu cửa hàng thực.'] };
  });
  const [baseline] = inventory.alternatives;
  const selected = [...inventory.alternatives].sort((a, b) => a.metrics.totalCostVnd - b.metrics.totalCostVnd)[0];
  return [...staffing, { id: 'inventory-policy-cost-v1', objective: 'So sánh tổng chi phí tồn kho mô phỏng', source, scenarioId: inventory.scenarioId,
    baselineId: baseline.id, proposedId: selected.id, status: 'REVIEW_SIMULATED_POLICY',
    action: `Rà soát phương án ${selected.label.toLowerCase()} trước khi quyết định đặt hàng.`,
    expectedImpact: { costDeltaVnd: selected.metrics.totalCostVnd - baseline.metrics.totalCostVnd,
      lostDemandUnitsDelta: selected.metrics.lostDemandUnits - baseline.metrics.lostDemandUnits,
      averageInventoryDelta: selected.metrics.averageInventory - baseline.metrics.averageInventory },
    costAssumptions: inventory.assumptions.costs,
    tradeOffs: ['Chi phí thiếu hàng giả định có thể làm đổi lựa chọn ngưỡng đặt hàng.'],
    constraints: { simulatedOnly: true, requiresHumanReview: true }, uncertainty: { demandPaths: 1 },
    evidenceReferences: [`/inventory/alternatives/${inventory.alternatives.indexOf(selected)}`, '/inventory/assumptions'],
    limitations: ['Một đường nhu cầu tổng hợp và một bảng chi phí giả định. Không liên kết với số dư UCI.'] }];
}

export function buildOperationalScenarios(input = {}) {
  const keys = ['laborRateVndPerHour','serviceTarget','serviceMode','arrivalRateMultiplier','staffCount','checkoutByWindow',
    'serviceSeconds','replenishmentTaskCount'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    throw new RangeError('Invalid simulated scenario fields');
  }
  const { laborRateVndPerHour = 42_000, serviceTarget = 0.8, serviceMode = 'variable', arrivalRateMultiplier = 1,
    staffCount,checkoutByWindow,serviceSeconds = 45,replenishmentTaskCount = 25 } = input;
  if (!Number.isSafeInteger(laborRateVndPerHour) || laborRateVndPerHour < 0 || laborRateVndPerHour > 1_000_000 ||
    !Number.isFinite(serviceTarget) || serviceTarget < 0.5 || serviceTarget > 1 || !['variable','fixed'].includes(serviceMode) ||
    !Number.isFinite(arrivalRateMultiplier) || arrivalRateMultiplier < 0.5 || arrivalRateMultiplier > 2 ||
    !Number.isInteger(serviceSeconds) || serviceSeconds < 25 || serviceSeconds > 90 ||
    !Number.isInteger(replenishmentTaskCount) || replenishmentTaskCount < 0 || replenishmentTaskCount > 50) {
    throw new RangeError('Invalid simulated demand, labor, work or service settings');
  }
  const policies = [...assignments];
  if (staffCount !== undefined || checkoutByWindow !== undefined) {
    if (!Number.isInteger(staffCount) || staffCount < 1 || staffCount > 8 || !Array.isArray(checkoutByWindow) || checkoutByWindow.length !== 3 ||
      ![...checkoutByWindow].every(value => Number.isInteger(value) && value >= 1 && value <= Math.min(3,staffCount))) {
      throw new RangeError('Invalid staff or checkout assignment');
    }
    policies.push({ id:'custom-staffing', label:'Phân công tùy chỉnh', staff:staffCount,checkout:[...checkoutByWindow] });
  }
  const checkout = checkoutStudies({ laborRateVndPerHour,serviceTarget,serviceMode,arrivalRateMultiplier,serviceSeconds,replenishmentTaskCount }, policies);
  const inventory = inventoryStudy();
  const costs = { laborRateVndPerHour, currency: 'VND' };
  return { schemaVersion: 1, source,
    provenance: { classification: 'synthetic', storeId: 'r12-synthetic-store', clockId: 'operations-hour-v1',
      coverage: 'FULL_SIMULATED_OPERATING_WINDOW', joinPolicy: 'SCENARIO_SCOPE_ONLY' },
    checkout: { replications: seeds.length, assumptions: { seeds: [...seeds], windowSeconds: horizon, rosterWindowSeconds: windowSeconds,
      serviceMode, serviceSeconds: serviceMode === 'fixed' ? serviceSeconds :
        { distribution: 'UNIFORM_INTEGER', min: serviceSeconds - 20, max: serviceSeconds + 20 },
      inputServiceSeconds: serviceSeconds, arrivalRateMultiplier,replenishmentTaskCount,
      drainPolicy: 'No new arrivals after the operating window. Final-window counters continue FCFS. Drain time and completions are excluded from operating costs and service levels.',
      checkoutDiscipline: 'FCFS_RESERVE_CAPACITY_FOR_COMPLETE_TASK_BEFORE_REASSIGNMENT', breaksModeled: false,
      terminalWindow: 'HALF_OPEN', waitingStatistics: 'POOLED_STARTED_JOBS_AND_PAIRED_COMMON_COMPLETED',
      serviceLevelDefinition: 'Fraction of all arrivals completing within the operating window after waiting no more than 120 seconds.',
      shiftComparison: 'All 20-minute windows are paid; staff cannot be assigned to both tasks in the same window.', ...costs }, demands: checkout },
    inventory, recommendations: recommendations(checkout, inventory, costs) };
}

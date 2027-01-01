const MAX_ARRIVALS = 10_000;
const MAX_QUEUE_SECONDS = 86_400;
const MAX_INVENTORY_DAYS = 366;
const MAX_UNITS = 1_000_000;

function requireRange(condition, message) {
  if (!condition) throw new RangeError(message);
}

const integer = (value, minimum, maximum) => Number.isInteger(value) && value >= minimum && value <= maximum;
const seconds = value => Number.isFinite(value) && value > 0 && value <= MAX_QUEUE_SECONDS;

/** FCFS, identical counters and service duration, initially empty. Cutoff totals refer to [0, horizon]. */
export function simulateQueue({ arrivals, horizonSeconds, counters, serviceSeconds } = {}) {
  requireRange(seconds(horizonSeconds) && seconds(serviceSeconds) && integer(counters, 1, 32), 'Invalid queue timing or counter count');
  requireRange(Array.isArray(arrivals) && arrivals.length <= MAX_ARRIVALS, 'Invalid arrival series size');
  let lastArrival = 0;
  for (const arrival of arrivals) {
    requireRange(Number.isFinite(arrival) && arrival >= lastArrival && arrival < horizonSeconds, 'Arrivals must be ordered within the horizon');
    lastArrival = arrival;
  }

  const available = Array(counters).fill(0);
  const events = [];
  const scheduledStarts = [];
  const waits = [];
  let startedByArrival = 0;
  let completedCount = 0;
  let busySeconds = 0;
  let maxQueueLength = 0;
  for (const arrivalSeconds of arrivals) {
    let counter = 0;
    for (let index = 1; index < counters; index += 1) {
      if (available[index] < available[counter]) counter = index;
    }
    const start = Math.max(arrivalSeconds, available[counter]);
    const end = start + serviceSeconds;
    available[counter] = end;
    scheduledStarts.push(start);
    while (scheduledStarts[startedByArrival] <= arrivalSeconds) startedByArrival += 1;
    maxQueueLength = Math.max(maxQueueLength, scheduledStarts.length - startedByArrival);

    const started = start < horizonSeconds;
    const completed = end <= horizonSeconds;
    const waitSeconds = started ? start - arrivalSeconds : null;
    if (started) {
      waits.push(waitSeconds);
      busySeconds += Math.min(end, horizonSeconds) - start;
    }
    if (completed) completedCount += 1;
    events.push({ arrivalSeconds, counterId: started ? counter + 1 : null, startSeconds: started ? start : null,
      endSeconds: completed ? end : null, status: completed ? 'COMPLETED' : started ? 'IN_SERVICE' : 'WAITING',
      waitSeconds, waitLowerBoundSeconds: started ? waitSeconds : horizonSeconds - arrivalSeconds });
  }

  waits.sort((a, b) => a - b);
  const startedCount = waits.length;
  const median = startedCount ? (waits[Math.floor((startedCount - 1) / 2)] + waits[Math.floor(startedCount / 2)]) / 2 : null;
  const counterSeconds = horizonSeconds * counters;
  return { metrics: {
    arrivalCount: arrivals.length, startedCount, completedCount, waitingAtHorizon: arrivals.length - startedCount,
    inServiceAtHorizon: startedCount - completedCount,
    meanWaitSeconds: startedCount ? waits.reduce((sum, wait) => sum + wait, 0) / startedCount : null,
    medianWaitSeconds: median,
    p95WaitSeconds: startedCount >= 20 ? waits[Math.ceil(0.95 * startedCount) - 1] : null,
    maxQueueLength, busySeconds, counterSeconds, utilization: busySeconds / counterSeconds,
  }, events };
}

/** Due receipts, lost-sales demand, then optional fixed-size ordering at or below the reorder point. */
export function simulateInventory({ horizonDays, initialStock, demand, incomingUnits, shipmentDelayDays,
  reorderPoint, orderQuantity, leadTimeDays, reorderEnabled = true } = {}, review = null, initialShipments = []) {
  requireRange(integer(horizonDays, 1, MAX_INVENTORY_DAYS) && integer(leadTimeDays, 1, MAX_INVENTORY_DAYS) &&
    integer(shipmentDelayDays, 0, MAX_INVENTORY_DAYS), 'Invalid inventory horizon or lead time');
  requireRange([initialStock, incomingUnits, reorderPoint].every(value => integer(value, 0, MAX_UNITS)) &&
    integer(orderQuantity, 1, MAX_UNITS), 'Invalid inventory policy quantities');
  requireRange(typeof reorderEnabled === 'boolean', 'Invalid inventory reordering flag');
  requireRange(review === null || typeof review === 'function', 'Invalid inventory review');
  requireRange(Array.isArray(demand) && demand.length === horizonDays, 'Demand must cover every inventory day');
  for (const units of demand) requireRange(integer(units, 0, MAX_UNITS), 'Invalid daily demand');

  const due = new Map();
  if (incomingUnits) due.set(shipmentDelayDays, incomingUnits);
  const events = [];
  let onHand = initialStock;
  let pending = incomingUnits;
  // Extra confirmed shipments present at the start of a scenario. The caller supplies
  // period indices so a replay can also advance one business week per simulation step.
  requireRange(Array.isArray(initialShipments) && initialShipments.length <= MAX_INVENTORY_DAYS, 'Invalid starting schedule');
  for (const entry of initialShipments) {
    requireRange(integer(entry?.dueDay, 0, MAX_INVENTORY_DAYS) && integer(entry.units, 0, MAX_UNITS), 'Invalid starting shipment');
    if (entry.units) due.set(entry.dueDay, (due.get(entry.dueDay) ?? 0) + entry.units);
    pending += entry.units;
  }
  let demandUnits = 0;
  let fulfilledUnits = 0;
  let lostDemandUnits = 0;
  let receivedUnits = 0;
  let ordersPlaced = 0;
  let totalOrdered = 0;
  let stockoutDays = 0;
  let sumClosingStock = 0;
  for (const [day, requested] of demand.entries()) {
    const openingStock = onHand;
    const received = due.get(day) ?? 0;
    due.delete(day);
    pending -= received;
    onHand += received;
    const fulfilled = Math.min(onHand, requested);
    const lost = requested - fulfilled;
    onHand -= fulfilled;
    const inventoryPosition = onHand + pending;
    // The optional policy callback sees only the closing position, never future demand.
    const plan = review ? review(day, inventoryPosition, { onHand, pending, next: due.get(day + 1) ?? 0 }) :
      { units: reorderEnabled && inventoryPosition <= reorderPoint ? orderQuantity : 0, lead: leadTimeDays };
    requireRange(integer(plan.units, 0, MAX_UNITS) && integer(plan.lead, 1, MAX_INVENTORY_DAYS), 'Invalid planned receipt');
    const orderDueDay = plan.units ? day + plan.lead : null;
    if (orderDueDay !== null) {
      due.set(orderDueDay, (due.get(orderDueDay) ?? 0) + plan.units);
      pending += plan.units;
      totalOrdered += plan.units;
      ordersPlaced += 1;
    }
    demandUnits += requested;
    fulfilledUnits += fulfilled;
    lostDemandUnits += lost;
    receivedUnits += received;
    if (lost) stockoutDays += 1;
    sumClosingStock += onHand;
    events.push({ day, openingStock, receivedUnits: received, demandUnits: requested, fulfilledUnits: fulfilled,
      lostDemandUnits: lost, closingStock: onHand, inventoryPositionBeforeOrder: inventoryPosition,
      pendingUnits: pending, orderedUnits: plan.units, orderDueDay });
  }

  return {
    metrics: { demandUnits, fulfilledUnits, lostDemandUnits, fillRate: demandUnits ? fulfilledUnits / demandUnits : null,
      stockoutDays, endingStock: onHand, endingPendingUnits: pending, receivedUnits,
      ordersPlaced, orderedUnits: totalOrdered, averageInventory: sumClosingStock / horizonDays },
    events,
    pendingShipments: [...due].sort(([a], [b]) => a - b).map(([dueDay, units]) => ({ dueDay, units })),
  };
}

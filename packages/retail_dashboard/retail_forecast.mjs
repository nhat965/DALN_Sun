import { buildConnectedInventory } from './store_inventory_connected.mjs';

const millisecondsPerDay = 86_400_000;
const businessDay = date => Date.parse(`${date}T00:00:00.000Z`) / millisecondsPerDay;

function score(predictions) {
  let absoluteError = 0;
  let signedError = 0;
  let actualUnits = 0;
  for (const { actual, predicted } of predictions) {
    const error = predicted - actual;
    absoluteError += Math.abs(error);
    signedError += error;
    actualUnits += actual;
  }
  const n = predictions.length;
  return {
    mae: n ? absoluteError / n : null,
    wape: actualUnits ? absoluteError / actualUnits : null,
    bias: n ? signedError / n : null,
    n,
    actualUnits,
  };
}

export function retailForecast(fixture, sku, source) {
  const inventory = buildConnectedInventory(fixture, { sku, source });
  const { forecast, evidence, assumptions } = inventory;
  const { history, shipment, snapshot } = evidence;
  const historyByDay = new Map(history.map(row => [businessDay(row.date), row.soldUnits]));
  const origins = forecast.backtest.predictions;

  // The MA3 eligibility gate also provides an observed prior day for last-value.
  const movingAverage = score(origins.map(row => ({
    actual: row.actualUnits,
    predicted: row.predictedUnits,
  })));
  const lastValue = score(origins.map(row => ({
    actual: row.actualUnits,
    predicted: historyByDay.get(businessDay(row.date) - 1),
  })));

  const { startDate, timeZone, horizonDays, leadTimeDays } = assumptions;
  const predictedDailyUnits = forecast.dailyUnits;
  const demandDuringLeadTime = predictedDailyUnits === null ? null : predictedDailyUnits * leadTimeDays;
  const arrivalOffset = businessDay(shipment.etaDate) - businessDay(startDate);
  // A receipt on the lead-time boundary falls outside the covered demand days.
  const eligibleInboundUnits = arrivalOffset < leadTimeDays ? shipment.units : 0;
  const shortfallUnits = demandDuringLeadTime === null ? null
    : Math.max(0, demandDuringLeadTime - snapshot.onHandUnits - eligibleInboundUnits);
  const shortfallBeforeEtaUnits = predictedDailyUnits === null ? null
    : Math.max(0, predictedDailyUnits * Math.min(arrivalOffset, leadTimeDays) - snapshot.onHandUnits);

  return {
    status: inventory.status,
    ...(inventory.reason && { reason: inventory.reason }),
    source: evidence.sourceKind,
    target: 'OBSERVED_SYNTHETIC_UNITS_SOLD_PROXY',
    method: forecast.method,
    unit: 'items/day',
    cutoff: {
      date: startDate,
      timeZone,
      // The snapshot anchor is a relative simulation clock, distinct from the business date.
      anchorSeconds: snapshot.throughSeconds,
      clockId: inventory.scope.clockId,
    },
    historyPeriod: { start: history[0]?.date ?? null, end: history.at(-1)?.date ?? null },
    horizonDays,
    predictedDailyUnits,
    forecastTotalUnits: predictedDailyUnits === null ? null : predictedDailyUnits * horizonDays,
    evaluation: { status: origins.length ? 'SYNTHETIC_ROLLING_ORIGIN' : 'INSUFFICIENT_DATA', movingAverage, lastValue },
    replenishment: {
      status: inventory.status,
      sku: inventory.sku,
      onHandUnits: snapshot.onHandUnits,
      scheduledInbound: shipment,
      eligibleInboundUnits,
      demandDuringLeadTime,
      shortfallUnits,
      shortfallBeforeEtaUnits,
      assumptions,
    },
    behaviorFeatures: 'NOT_READY',
  };
}

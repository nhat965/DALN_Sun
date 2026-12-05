import { isDeepStrictEqual } from 'node:util';
import { buildConnectedScenario, ConnectedScenarioInputError } from '../packages/retail_dashboard/store_connected_scenarios.mjs';
import { checkoutHandoffSource } from '../packages/retail_dashboard/store_fixture.mjs';
import { simulateQueue } from '../packages/retail_dashboard/whatif_operations.mjs';
import { simulateSpatial } from '../packages/retail_dashboard/whatif_spatial.mjs';

export function readScenarioDetail(fixture, query) {
  if (query.length > 150) throw new ConnectedScenarioInputError('Tham số vượt quá giới hạn.');
  const params = new URLSearchParams(query);
  const kind = params.get('kind');
  if (kind !== 'checkout' && kind !== 'layout') {
    throw new ConnectedScenarioInputError('Chọn kịch bản quầy hoặc bố trí.');
  }
  const scenario = buildConnectedScenario(fixture, params);
  const { scope, baseline, alternative } = scenario;
  const { startSeconds, endSeconds } = scope;
  const horizonSeconds = endSeconds - startSeconds;
  const source = checkoutHandoffSource(fixture);
  if (kind === 'checkout') {
    const arrivals = source.events.map(event => event.arrivalSeconds - startSeconds).sort((a, b) => a - b);
    const { serviceSeconds } = scenario.assumptions;
    const detail = run => {
      const { metrics, events } = simulateQueue({ arrivals, horizonSeconds, counters: run.counters, serviceSeconds });
      if (!isDeepStrictEqual(run.metrics, metrics)) throw new Error('Checkout detail differs from the validated scenario');
      return { ...run, events };
    };
    return { schemaVersion: 1, kind, scope, provenance: 'SYNTHETIC_QUEUE_EVENTS', timeReference: 'SCOPE_START',
      baseline: detail(baseline), alternative: detail(alternative) };
  }

  const result = simulateSpatial({ seed: source.seed, horizonSeconds, placement: alternative.placement });
  const detail = (run, model) => ({
    ...run,
    paths: model.journeys.map(journey => journey.points),
    heatmap: model.spatialSummary.heatmap,
  });
  return { schemaVersion: 1, kind, scope, provenance: 'SYNTHETIC_PAIRED_SPATIAL_MODEL', unit: 'metre',
    baseline: detail(baseline, fixture), alternative: detail(alternative, result) };
}

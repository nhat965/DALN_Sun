import { isDeepStrictEqual } from 'node:util';
import { summarizeCompatibleCommerce } from './store_context.mjs';
import { checkoutHandoffSource } from './store_fixture.mjs';
import { simulateSpatial } from './whatif_spatial.mjs';

const promotionZones = new Map([['front', 'product-featured'], ['rear', 'product-low']]);

function summarize(layout, journeys, spatialSummary, checkoutArrivals, cutoff) {
  const { placement, zoneId } = layout.promotion;
  const zone = spatialSummary.zones.find(row => row.zoneId === zoneId);
  if (!zone) throw new TypeError('Promotion zone has no compatible spatial summary');
  return {
    placement, zoneId,
    metrics: {
      arrivals: journeys.length,
      visits: zone.visits,
      visitors: zone.visitors,
      stationaryDwellSeconds: zone.stationaryDwellSeconds,
      promotionExposures: journeys.filter(journey => journey.promotionExposed).length,
      promotionDwellSeconds: journeys.reduce((seconds, journey) => seconds + journey.promotionDwellSeconds, 0),
      distanceMetres: journeys.reduce((metres, journey) => metres + journey.distanceMetres, 0),
      checkoutArrivals: checkoutArrivals.filter(event => event.arrivalSeconds < cutoff).length,
    },
  };
}

export function buildConnectedLayout(fixture, { placement = 'rear' } = {}) {
  if (!promotionZones.has(placement)) throw new RangeError('Unsupported alternative promotion placement');

  const { scope, layout, journeys, spatialSummary, checkoutArrivals } = fixture;
  const current = summarizeCompatibleCommerce(fixture);
  const scenarioSource = checkoutHandoffSource(fixture);
  const currentPlacement = layout.promotion?.placement;
  const currentZoneId = promotionZones.get(currentPlacement);
  if (currentPlacement !== scenarioSource.placement || !currentZoneId ||
    layout.promotion.zoneId !== currentZoneId || layout.promotion.nodeId !== currentPlacement ||
    !current.rows.some(row => row.zoneId === currentZoneId)) {
    throw new TypeError('Current promotion placement does not match Store Context');
  }

  const scenario = simulateSpatial({
    seed: scenarioSource.seed, horizonSeconds: scope.endSeconds - scope.startSeconds, placement,
  });
  for (const key of ['bounds', 'coordinateUnit', 'nodes', 'edges', 'zones']) {
    if (!isDeepStrictEqual(layout[key], scenario.layout[key])) {
      throw new TypeError('Store Context geometry does not match the supported scenario graph');
    }
  }
  const samePopulation = journeys.length === scenario.journeys.length && journeys.every((journey, index) => {
    const other = scenario.journeys[index];
    return journey.id === other.id && journey.arrivalSeconds === other.arrivalSeconds && journey.mission === other.mission;
  });
  if (!samePopulation) throw new TypeError('Store Context arrivals do not match the paired scenario population');

  const baseline = summarize(layout, journeys, spatialSummary, checkoutArrivals, scope.endSeconds);
  const alternative = summarize(scenario.layout, scenario.journeys, scenario.spatialSummary,
    scenario.checkoutArrivals, scope.endSeconds);
  const commerceByZone = [...new Set([baseline.zoneId, alternative.zoneId])].map(zoneId => ({
    zoneId, products: current.rows.filter(row => row.zoneId === zoneId)
      .map(({ sku, name, unitsSold, revenueMinor, endingStock }) => ({
        sku, name, unitsSold, revenueMinor, endingStock,
      })),
  }));
  const assumptions = ['Hai phương án dùng cùng mặt bằng, cửa sổ, lịch lượt đến và seed mô phỏng.',
    'Phương án thử chỉ đổi vị trí quảng bá trên đồ thị. Điểm quảng bá và khu vực giữ cùng quy tắc đo như R11.'];
  const limitations = ['Doanh số và tồn kho thuộc các vị trí hàng hiện tại trong cùng cửa sổ. Mô hình không dự báo doanh số hoặc tồn kho theo phương án thử.',
    'Lượt ghé theo nút đã đi tới. Thời gian dừng chỉ tính khi hành trình đứng yên tại nút. Chưa có kiểm chứng hành vi hay doanh số ngoài thực địa.'];
  return {
    schemaVersion: 1, kind: 'layout', scope: { ...scope }, baseline, alternative, assumptions, limitations,
    evidence: {
      seed: scenarioSource.seed, source: 'STORE_CONTEXT_FIXTURE_AND_R11_PAIRED_SPATIAL_MODEL',
      commerceStatus: 'CURRENT_PLACEMENT_ONLY', currency: 'VND', commerceByZone,
    },
    recommendation: {
      problem: 'Vị trí trưng bày ảnh hưởng đến đường đi trong mô hình.',
      sourceMode: scope.mode, storeContext: { ...scope },
      timeWindow: { startSeconds: scope.startSeconds, endSeconds: scope.endSeconds },
      supportingMetrics: { baseline: baseline.metrics, alternative: alternative.metrics },
      evidenceReferences: ['baseline.metrics', 'alternative.metrics', 'evidence.commerceByZone'],
      proposedAction: 'So sánh lượt tiếp xúc, thời gian dừng và quãng đường trước khi chọn vị trí thử tại cửa hàng.',
      alternativeOptions: ['Giữ vị trí hiện tại', 'Thử vị trí còn lại trong mô hình'],
      assumptions, expectedTradeOffs: 'Chênh lệch tiếp xúc cần đọc cùng quãng đường và thời gian dừng.',
      remainingRisk: 'Doanh số và tác động thật chưa được đo.',
      limitations, validationMethod: 'Đếm lượt đi qua và thời gian dừng trong các ca tương đương sau khi có dữ liệu được phép.',
    },
  };
}

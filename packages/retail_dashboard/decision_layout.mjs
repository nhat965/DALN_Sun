import { isDeepStrictEqual } from 'node:util';
import { buildStoreDisplayGeometry } from './r14_store_geometry.mjs';
import { buildUnifiedStoreFixture, checkoutHandoffSource } from './store_fixture.mjs';
import { buildConnectedLayout } from './store_layout_connected.mjs';

const canonical = buildUnifiedStoreFixture();
const { seed } = checkoutHandoffSource(canonical);

// SS-06 Type B: paired promotion presets on the pinned R11 route model.
export function buildDecisionLayout(fixture, { placement = 'rear' } = {}) {
  if (placement !== 'front' && placement !== 'rear') throw new RangeError('Unsupported promotion placement');
  if (!isDeepStrictEqual(fixture?.scope, canonical.scope)) throw new TypeError('Incompatible R11 layout scope');

  const { layout, journeys, spatialSummary, checkoutArrivals, placements } = fixture;
  const { promotion, ...geometry } = layout;
  const { promotion: canonicalPromotion, ...canonicalGeometry } = canonical.layout;
  if (!isDeepStrictEqual(geometry, canonicalGeometry)) {
    throw new TypeError('Unsupported R11 graph, bounds or zone geometry');
  }
  if (!isDeepStrictEqual(promotion, canonicalPromotion) || !isDeepStrictEqual(placements, canonical.placements)) {
    throw new TypeError('Promotion or SKU placements do not match the canonical layout');
  }
  if (!isDeepStrictEqual(journeys, canonical.journeys) || !isDeepStrictEqual(spatialSummary, canonical.spatialSummary) ||
    !isDeepStrictEqual(checkoutArrivals, canonical.checkoutArrivals)) {
    throw new TypeError('Baseline replay does not match the canonical seeded routes');
  }

  // R14 checks clearance between fixed furnishings, the graph and both preset routes.
  buildStoreDisplayGeometry(fixture);
  const paired = buildConnectedLayout(fixture, { placement });
  const [left, bottom, right, top] = layout.bounds;
  const map = {
    bounds: [...layout.bounds], verticalAxis: 'up', imageUrl: null,
    coverage: [[left, bottom], [right, bottom], [right, top], [left, top]],
    zones: layout.zones.map(({ id, label, vertices }) => ({ id, label, polygon: vertices.map(point => [...point]) })),
  };
  const arm = scenario => ({
    parameters: { placement: scenario.placement },
    metrics: scenario.metrics,
    map,
    targetZoneId: scenario.zoneId,
  });

  return {
    baseline: arm(paired.baseline),
    candidate: arm(paired.alternative),
    assumptions: [
      'Hai phương án dùng cùng seed, lịch lượt đến, hành lang và đồ thị đi bộ R11.',
      'Chỉ đổi điểm quảng bá được mô hình hóa. Kệ và vị trí SKU giữ nguyên.',
      'Lượt tiếp xúc là số hành trình đến nút quảng bá trong cửa sổ. Lượt ghé vùng tính theo nút đã tới.',
      'Thời gian dừng vùng chỉ tính tại nút đứng yên. Quãng đường gồm cả đoạn cuối bị cắt bởi cửa sổ.',
    ],
    limitations: [
      'Kết quả mô phỏng chưa được kiểm chứng với hành vi tại cửa hàng thực.',
      'Kết quả áp dụng cho mặt bằng mẫu revision 0. Đồ thị đi bộ cho các bản bố trí đã sửa chưa được hỗ trợ.',
      'Kịch bản đo tiếp xúc và quãng đường. Chưa có cơ sở để ước tính tác động lên doanh số.',
    ],
    source: {
      provenance: 'synthetic',
      generator: 'R11_PAIRED_SPATIAL_MODEL',
      layoutVersion: fixture.scope.layoutVersion,
      layoutRevision: 0,
      placementRevision: 'r12-static-placements-v1',
      coordinateRef: 'r11-floor-metres',
      distanceUnit: 'metre',
      seed,
      startSeconds: fixture.scope.startSeconds,
      endSeconds: fixture.scope.endSeconds,
    },
    scenarioType: 'PLACEMENT_COMPARISON_ON_MODELED_ROUTES',
  };
}

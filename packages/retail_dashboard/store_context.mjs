import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { buildSyntheticStoreProjection, projectStoreFloor, unprojectStoreFloor } from './store_projection.mjs';
import { inspectPilotHandoff } from './pilot_readiness.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,63}$/u;
const count = value => Number.isSafeInteger(value) && value >= 0;
const scopeKeys = ['mode', 'classification', 'storeId', 'floorId', 'layoutVersion', 'clockId', 'startSeconds', 'endSeconds'];
const ownKeys = (object, keys) => Object.keys(object ?? {}).length === keys.length && keys.every(key => Object.hasOwn(object, key));
const require = (ok, message) => { if (!ok) throw new TypeError(message); };

export const pilotRequirements = Object.freeze([
  { id: 'identity', label: 'Cửa hàng và mặt bằng', requires: ['storeId', 'floorId', 'layoutVersion', 'surveyCoordinateReference', 'units', 'verifiedZones'] },
  { id: 'geometry', label: 'Camera và hiệu chuẩn', requires: ['cameraRegistry', 'nativeImageCoordinates', 'calibrationRevision', 'independentControlPoints', 'residuals', 'validRegions'] },
  { id: 'time', label: 'Đồng hồ và quan sát', requires: ['sourcePts', 'clockMapping', 'measuredOffset', 'overlapEvidence', 'coverageGaps', 'observationAvailability'] },
  { id: 'commerce', label: 'Hàng hóa và giao dịch', requires: ['placementValidity', 'timezone', 'posCoverage', 'inventoryLedger', 'sameSiteWindow'] },
  { id: 'governance', label: 'Quyền sử dụng', requires: ['authorizedUse', 'retention', 'accessControl', 'anonymization'] },
]);

function unique(rows, key, maximum, label) {
  require(Array.isArray(rows) && rows.length <= maximum, `Invalid ${label} bound`);
  const byId = new Map();
  for (const row of rows) {
    require(ID.test(row?.[key] ?? '') && !byId.has(row[key]), `Invalid or duplicate ${label}`);
    byId.set(row[key], row);
  }
  return byId;
}

function classifyZone(zones, [x, y]) {
  // The fixture declares axis-aligned rectangles. Shared upper edges are excluded.
  return zones.find(({ vertices }) => {
    const [left, bottom] = vertices[0];
    const [right, top] = vertices[2];
    return x >= left && x < right && y >= bottom && y < top;
  })?.id ?? null;
}

function verifyScope(scope, commerceScope) {
  require(ownKeys(scope, scopeKeys) && ownKeys(commerceScope, scopeKeys) &&
    scopeKeys.every(key => scope[key] === commerceScope[key]), 'Incompatible site, layout, mode or clock window');
  require(scope.mode === 'SIMULATION' && scope.classification === 'SIMULATED_DATA' &&
    scope.storeId === 'r12-synthetic-store' && scope.floorId === 'floor-main' &&
    scope.layoutVersion === 'r11-graph-v1' && scope.clockId === 'sim-clock-v1' &&
    scope.startSeconds === 0 && scope.endSeconds === 240, 'Unsupported store context');
}

export function summarizeCompatibleCommerce(fixture, { reconcileInventory = true } = {}) {
  const { scope, layout, commerce, placements } = fixture;
  verifyScope(scope, commerce.scope);
  const zones = unique(layout.zones, 'id', 64, 'zone');
  const products = unique(commerce.products, 'sku', 100, 'SKU');
  const inventory = reconcileInventory ? unique(commerce.inventory, 'sku', 100, 'inventory SKU') : null;
  const mapped = unique(placements, 'sku', 100, 'placement SKU');
  const receipts = unique(commerce.receipts, 'id', 1000, 'receipt');
  const aggregates = new Map();
  require(products.size > 0 && (!reconcileInventory || products.size === inventory.size) && products.size === mapped.size, 'Incomplete SKU mapping');
  for (const [sku, product] of products) {
    const placement = mapped.get(sku);
    const stock = inventory?.get(sku);
    require(ownKeys(placement, ['sku', 'zoneId', 'fromSeconds', 'toSeconds']) &&
      zones.get(placement.zoneId)?.kind === 'product' &&
      placement.fromSeconds === scope.startSeconds && placement.toSeconds === scope.endSeconds, 'Invalid effective placement');
    if (reconcileInventory) require(ownKeys(stock, ['sku', 'openingUnits', 'receivedUnits']) &&
      count(stock.openingUnits) && count(stock.receivedUnits) && count(stock.openingUnits + stock.receivedUnits), 'Invalid stock balance');
    require(ownKeys(product, ['sku', 'name']) && typeof product.name === 'string' &&
      product.name.trim().length > 0, 'Invalid product name');
    aggregates.set(sku, { sku, name: product.name, zoneId: placement.zoneId, unitsSold: 0,
      revenueMinor: 0, endingStock: reconcileInventory ? stock.openingUnits + stock.receivedUnits : null });
  }
  let revenueMinor = 0;
  for (const receipt of receipts.values()) {
    require(ownKeys(receipt, ['id', 'seconds', 'items']) && Number.isFinite(receipt.seconds) &&
      receipt.seconds >= scope.startSeconds && receipt.seconds < scope.endSeconds, 'Invalid receipt time or fields');
    const lines = unique(receipt.items, 'sku', 100, 'receipt line');
    require(lines.size > 0, 'Empty receipt');
    for (const line of lines.values()) {
      const row = aggregates.get(line.sku);
      require(ownKeys(line, ['sku', 'quantity', 'unitPriceMinor']) && row && count(line.quantity) && line.quantity > 0 &&
        count(line.unitPriceMinor) && count(line.quantity * line.unitPriceMinor), 'Invalid receipt line');
      row.unitsSold += line.quantity;
      if (reconcileInventory) row.endingStock -= line.quantity;
      const value = line.quantity * line.unitPriceMinor;
      row.revenueMinor += value;
      revenueMinor += value;
      require(count(row.unitsSold) && (!reconcileInventory || count(row.endingStock)) && count(revenueMinor), 'Unreconciled stock or revenue');
    }
  }
  return { transactions: receipts.size, revenueMinor, rows: [...aggregates.values()] };
}

function cameraTrace(fixture, geometry) {
  const samples = [];
  const counts = new Map();
  for (const camera of geometry.cameras) {
    counts.set(camera.id, 0);
    const representatives = new Map();
    const spare = [];
    for (const journey of fixture.journeys) {
      for (const [seconds, x, y] of journey.points) {
        if (seconds < fixture.scope.startSeconds || seconds >= fixture.scope.endSeconds) continue;
        const image = projectStoreFloor(camera.id, [x, y]);
        if (image.status !== 'VALID') continue;
        const projected = unprojectStoreFloor(camera.id, image.image);
        require(projected.status === 'VALID', 'Calibration round trip failed');
        const [worldX, worldY] = projected.world;
        const zoneId = classifyZone(fixture.layout.zones, [worldX, worldY]);
        counts.set(camera.id, counts.get(camera.id) + 1);
        const sample = { cameraId: camera.id, calibrationRef: camera.calibrationRef,
          floorId: fixture.scope.floorId, layoutVersion: fixture.scope.layoutVersion, seconds, imageXY: image.image,
          floorXY: [worldX, worldY], zoneId, mode: 'SIMULATION', provenance: 'SYNTHETIC_PROJECTED_JOURNEY_POINT' };
        if (!representatives.has(zoneId)) representatives.set(zoneId, sample);
        else if (spare.length < 8) spare.push(sample);
      }
    }
    samples.push(...[...representatives.values(), ...spare].slice(0, 8));
  }
  return { status: 'SIMULATED_PROJECTION', sampleCountsByCamera: Object.fromEntries(counts), samples,
    limitations: 'Geometry-aligned synthetic projections, not detections, camera tracks, measured coverage or physical synchronization.' };
}

export function buildStoreContext(fixture = buildUnifiedStoreFixture()) {
  const retail = summarizeCompatibleCommerce(fixture);
  const geometry = buildSyntheticStoreProjection({ zones: fixture.layout.zones });
  require(geometry.scope.siteId === fixture.scope.storeId && geometry.scope.floorId === fixture.scope.floorId &&
    geometry.scope.layoutVersion === fixture.scope.layoutVersion, 'Incompatible geometry');
  const stats = new Map(fixture.spatialSummary.zones.map(zone => [zone.zoneId, zone]));
  const skuRows = retail.rows.map(row => ({ ...row, zoneVisitors: stats.get(row.zoneId)?.visitors ?? null,
    zoneDwellSeconds: stats.get(row.zoneId)?.stationaryDwellSeconds ?? null }));
  const cameraZones = geometry.cameras.flatMap(camera => camera.zoneCoverage.map(zone => ({ cameraId: camera.id,
    zoneId: zone.zoneId, coveredAreaSquareMetres: zone.areaSquareMetres, coverageRatio: zone.fraction })));
  const lowest = [...skuRows].sort((a, b) => a.endingStock - b.endingStock)[0];
  return {
    schemaVersion: 1, scope: fixture.scope, layout: fixture.layout, geometry, cameraZones,
    cameraTrace: cameraTrace(fixture, geometry), placements: fixture.placements,
    metrics: { arrivals: fixture.journeys.length, checkoutArrivals: fixture.checkoutArrivals.length,
      currency: 'VND', transactions: retail.transactions, revenueMinor: retail.revenueMinor, skuRows },
    quality: { physicalPilot: 'NOT_CONNECTED', physicalSync: 'UNVERIFIED',
      spatialCoverage: 'MODELED_IDEAL_VIEW', realBusinessClaims: 'NOT_EVALUATED' },
    recommendations: [
      { id: 'review-stock', title: 'Kiểm tra tồn trước khi bổ sung',
        evidence: `${lowest.name} (${lowest.sku}) còn ${lowest.endingStock} đơn vị trong sổ mô phỏng.`,
        action: 'Đối chiếu số đếm vật lý và lịch giao. Có thể thử một phương án bổ sung trong R11 với giả định riêng.',
        tradeOff: 'Đặt sớm có thể giảm thiếu hụt nhưng tăng tồn. Cửa sổ này chưa có đủ lịch sử để ước tính cầu thật.',
        verification: 'So sổ tồn, phiếu nhận và số đếm cuối kỳ trên cùng SKU.', humanReview: true },
      { id: 'review-zone', title: 'Kiểm tra vị trí trưng bày',
        evidence: 'Bảng ghép lượng ghé vùng và doanh số SKU theo vị trí đã khai báo trong cùng cửa sổ.',
        action: 'Chọn vùng và xem số khách ghé, thời gian dừng và số đơn vị đã bán trước khi thử đổi vị trí.',
        tradeOff: 'Doanh số theo SKU và lượt ghé cùng vùng là hai phép đếm tổng hợp.',
        verification: 'Thử bố trí trong các cửa sổ tương đương và theo dõi lượt ghé, số bán cùng SKU.', humanReview: true },
      { id: 'review-checkout', title: 'Xem tải tới khu tính tiền',
        evidence: `${fixture.checkoutArrivals.length} hành trình mô phỏng tới điểm bàn giao quầy trong 240 giây.`,
        action: 'Mở mô phỏng năng lực quầy để thử số quầy và thời gian phục vụ theo bộ giả định riêng.',
        tradeOff: 'Bàn giao tới vùng tính tiền chưa có sự kiện bắt đầu dịch vụ hay thời gian chờ đo được.',
        verification: 'Ghi thời điểm đến, bắt đầu và hoàn tất trong các ca có lưu lượng tương đương.', humanReview: true },
    ],
    sources: [
      { label: 'Mặt bằng và hành trình', description: 'Đồ thị mô phỏng từ R11, seed cố định, cùng cửa sổ 0–240 giây.' },
      { label: 'Tầm nhìn camera', description: 'Hai camera chiếu thẳng xuống, tham số lý tưởng và mốc kiểm tra tổng hợp.' },
      { label: 'Sổ bán hàng và tồn', description: 'Biên lai, tồn và vị trí SKU do fixture R12 khai báo; dùng cùng đồng hồ mô phỏng.' },
    ],
    limitedBy: ['Chưa kết nối cửa hàng thật. Camera, hình học và sự kiện trong màn này là mô phỏng.',
      'Phủ hình học lý tưởng chưa xét vật cản, góc khuất hoặc độ chính xác thực địa.',
      'Lượt ghé tính từ hành trình mô phỏng. Không liên kết người với biên lai hoặc suy ra tác động doanh thu.',
      'Sổ tồn là tổng cửa sổ; fixture không mô phỏng thời điểm nhận hàng trong ngày. R10/R11 giữ nguồn giả định riêng.'],
    pilotRequirements, pilotIntake: inspectPilotHandoff(),
  };
}

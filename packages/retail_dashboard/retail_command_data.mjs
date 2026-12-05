import { summarizeCompatibleCommerce } from './store_context.mjs';

const scopeFields = ['mode', 'classification', 'storeId', 'floorId', 'layoutVersion', 'clockId', 'startSeconds', 'endSeconds'];
const binSeconds = 60;
const count = value => Number.isSafeInteger(value) && value >= 0;

function requireData(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function buildRetailCommandData(fixture, context) {
  const { scope, journeys, checkoutArrivals } = fixture;
  const commerce = summarizeCompatibleCommerce(fixture);
  requireData(context?.schemaVersion === 1 && scopeFields.every(key => scope[key] === context.scope?.[key]) &&
    context.metrics?.currency === 'VND' && context.metrics?.revenueMinor === commerce.revenueMinor &&
    context.metrics.transactions === commerce.transactions && context.metrics.arrivals === journeys.length &&
    context.metrics.checkoutArrivals === checkoutArrivals.length, 'Incompatible command dashboard context');

  const bins = Array.from({ length: Math.ceil((scope.endSeconds - scope.startSeconds) / binSeconds) }, (_, index) => ({
    startSeconds: scope.startSeconds + index * binSeconds,
    endSeconds: Math.min(scope.endSeconds, scope.startSeconds + (index + 1) * binSeconds),
    arrivals: 0, checkoutArrivals: 0, transactions: 0, revenueMinor: 0,
  }));
  const binAt = seconds => {
    requireData(Number.isFinite(seconds) && seconds >= scope.startSeconds && seconds < scope.endSeconds,
      'Dashboard event outside the context window');
    return bins[Math.floor((seconds - scope.startSeconds) / binSeconds)];
  };
  for (const { arrivalSeconds } of journeys) binAt(arrivalSeconds).arrivals += 1;
  for (const { arrivalSeconds } of checkoutArrivals) binAt(arrivalSeconds).checkoutArrivals += 1;
  for (const { seconds, items } of fixture.commerce.receipts) {
    const bucket = binAt(seconds);
    bucket.transactions += 1;
    for (const { quantity, unitPriceMinor } of items) bucket.revenueMinor += quantity * unitPriceMinor;
  }

  const byZone = new Map(fixture.spatialSummary.zones.map(row => [row.zoneId, row]));
  const zones = fixture.layout.zones.map(({ id, label, kind }) => {
    const { visitors, visits, stationaryDwellSeconds } = byZone.get(id) ?? {};
    requireData(count(visitors) && count(visits) && visitors <= visits && visitors <= journeys.length &&
      Number.isFinite(stationaryDwellSeconds) && stationaryDwellSeconds >= 0, 'Invalid command dashboard zone metrics');
    return { zoneId: id, label, kind, visitors, visits, stationaryDwellSeconds };
  });
  requireData(byZone.size === zones.length && fixture.spatialSummary.zones.length === zones.length,
    'Mismatched command dashboard zones');
  const products = commerce.rows.sort((left, right) => right.unitsSold - left.unitsSold || left.sku.localeCompare(right.sku));
  const mostVisited = zones.filter(zone => zone.kind === 'product')
    .sort((left, right) => right.visitors - left.visitors || left.zoneId.localeCompare(right.zoneId))[0];
  const peak = Math.max(...bins.map(bin => bin.checkoutArrivals));
  const peakWindows = bins.filter(bin => bin.checkoutArrivals === peak);
  const alerts = products.filter(product => product.endingStock === 0).map(product => ({
    id: `stock-${product.sku}`, kind: 'stock', title: `${product.name} còn 0 đơn vị`,
    summary: 'Đối chiếu tồn cuối kỳ trước khi thử một lịch nhập khác.',
    evidenceHref: '#zone-sales', sku: product.sku, zoneId: product.zoneId, endingStock: 0,
  }));
  if (peak > 0) alerts.push({
    id: 'checkout-peak', kind: 'checkout', title: `${peak} lượt đến quầy trong phút đông nhất`,
    summary: 'Xem lưu lượng và so sánh phương án số quầy.',
    evidenceHref: '#checkout-review', peakArrivals: peak,
    peakWindows: peakWindows.map(({ startSeconds, endSeconds }) => ({ startSeconds, endSeconds })),
  });
  if (mostVisited?.visitors) alerts.push({
    id: 'zone-most-visited', kind: 'zone', title: `${mostVisited.label} có ${mostVisited.visitors} khách ghé`,
    summary: 'Đây là khu trưng bày có nhiều khách ghé nhất trong kỳ mô phỏng.',
    evidenceHref: '#camera-coverage', zoneId: mostVisited.zoneId, visitors: mostVisited.visitors,
  });

  return {
    schemaVersion: 1, scope: { ...scope }, currency: context.metrics.currency,
    kpis: { arrivals: journeys.length, checkoutArrivals: checkoutArrivals.length, transactions: commerce.transactions,
      revenueMinor: commerce.revenueMinor, unitsSold: products.reduce((sum, row) => sum + row.unitsSold, 0) },
    trends: { binSeconds, bins }, zones, products, alerts,
    definitions: {
      arrivals: 'Lượt bắt đầu hành trình mô phỏng trong cửa sổ.',
      checkoutArrivals: 'Lượt đến điểm bàn giao tại quầy mô phỏng. Chưa xác định thời gian chờ.',
      sales: 'Số giao dịch và tổng giá trị từ sổ biên lai mô phỏng trong cửa sổ. Biên lai độc lập với hành trình.',
      visitors: 'Số hành trình mô phỏng phân biệt đã ghé khu vực. Một hành trình có thể ghé nhiều khu.',
      visits: 'Số lần ghé khu vực, gồm các lượt quay lại.',
      stationaryDwellSeconds: 'Tổng thời gian dừng tại điểm mô phỏng trong khu vực, tính bằng giây.',
      endingStock: 'Tồn cuối cửa sổ của SKU từ sổ kê khai mô phỏng.',
    },
  };
}

const DAY_MS = 86400000;
const HOLDOUT_DAYS = 7;
const metric = 'MAE';
const target = 'Số đơn vị bán trước hoàn trả mỗi ngày';
const utcDay = milliseconds => new Date(milliseconds).toISOString().slice(0, 10);
const sum = (rows, value) => rows.reduce((total, row) => total + value(row), 0);
const count = value => Number.isSafeInteger(value) && value >= 0;
const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

const behaviorScope = Object.freeze({
  id: 'retail-commerce-simulation-v1', storeId: 'simulated-store', mode: 'SIMULATION',
  classification: 'SIMULATED_DATA', timeZone: 'UTC',
  start: '2026-01-01T00:00:00Z', end: '2026-01-29T00:00:00Z',
});
const zoneMapping = [
  { zoneId: 'featured', label: 'Hàng nổi bật', sku: 'VN-BANH-01', divisor: 2 },
  { zoneId: 'essentials', label: 'Hàng thiết yếu', sku: 'VN-GAO-01', divisor: 3 },
  { zoneId: 'specialty', label: 'Hàng đặc sản', sku: 'VN-MAT-01', divisor: 5 },
];

function periodDates(scope) {
  const { start, end, timeZone } = scope ?? {};
  const midnight = /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/u;
  if (timeZone !== 'UTC' || !midnight.test(start) || !midnight.test(end)) return null;
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) ||
      utcDay(startMs) !== start.slice(0, 10) || utcDay(endMs) !== end.slice(0, 10)) return null;
  const days = (endMs - startMs) / DAY_MS;
  if (!Number.isSafeInteger(days) || days < 1 || days > 366) return null;
  return Array.from({ length: days }, (_, index) => utcDay(startMs + index * DAY_MS));
}

function isSimulation(overview) {
  const { schemaVersion, scope, provenance } = overview ?? {};
  return schemaVersion === 1 && scope?.mode === 'SIMULATION' && scope.classification === 'SIMULATED_DATA' &&
    provenance?.classification === scope.classification && provenance.fixtureId === scope.id;
}

function hasCalendar(rows, dates) {
  return Array.isArray(rows) && rows.length === dates.length && rows.every((row, i) => row?.date === dates[i]);
}

function hasFixtureScope(scope, dates) {
  return dates && Date.parse(scope.start) === Date.parse(behaviorScope.start) && Date.parse(scope.end) === Date.parse(behaviorScope.end) &&
    ['id', 'storeId', 'mode', 'classification', 'timeZone'].every(key => scope[key] === behaviorScope[key]);
}

export function makeCommerceBehavior() {
  const entryCounts = [20, 21, 22, 21, 24, 30, 27, 0, 22, 22, 22, 25, 31, 28,
    22, 23, 24, 23, 27, 33, 29, 22, 24, 25, 24, 28, 34, 30];
  return {
    schemaVersion: 1, scope: { ...behaviorScope },
    provenance: { classification: 'SIMULATED_DATA', fixtureId: behaviorScope.id },
    daily: periodDates(behaviorScope).map((date, index) => {
      const entries = entryCounts[index];
      const middayEntries = Math.floor(entries / 2);
      return {
        date, entries, middayEntries, checkoutArrivals: Math.floor(middayEntries * 0.8), staffedCheckoutMinutes: 30,
        zoneEntries: Object.fromEntries(zoneMapping.map(({ zoneId, divisor }) => [zoneId, Math.floor(entries / divisor)])),
      };
    }),
  };
}

export function buildDemandForecast(commerce) {
  const unavailable = reason => ({ status: 'UNAVAILABLE', reason, metric, target, trainDays: 0, holdoutDays: 0, models: [] });
  if (!isSimulation(commerce)) return unavailable('Cần nguồn mô phỏng có provenance hợp lệ.');
  const dates = periodDates(commerce.scope);
  const rows = commerce.sales?.daily;
  // Two full training weeks permit a weekly baseline. The final week stays out of fitting.
  if (!dates || dates.length < 21 || !hasCalendar(rows, dates) || !rows.every(row => count(row.soldUnits))) {
    return unavailable('Cần ít nhất 21 ngày UTC liên tục có đủ số đơn vị bán trước hoàn trả.');
  }
  const units = rows.map(row => row.soldUnits);
  const trainDays = units.length - HOLDOUT_DAYS;
  const nextDate = commerce.scope.end.slice(0, 10);
  const methods = [
    ['naive', 'Naive · ngày trước', history => history.at(-1)],
    ['seasonal-naive', 'Seasonal naive · cùng thứ tuần trước', history => history.at(-7)],
    ['moving-average', 'Trung bình trượt · 3 ngày', history => sum(history.slice(-3), value => value) / 3],
  ];
  const models = methods.map(([id, label, predict]) => {
    const predictions = dates.slice(trainDays).map((date, index) => {
      const position = trainDays + index;
      return { date, actual: units[position], predicted: predict(units.slice(0, position)) };
    });
    return { id, label, predictions, mae: sum(predictions, row => Math.abs(row.actual - row.predicted)) / HOLDOUT_DAYS,
      next: { date: nextDate, predicted: predict(units) } };
  });
  return { status: 'AVAILABLE', metric, target, trainDays, holdoutDays: HOLDOUT_DAYS, models };
}

function validBehaviorDay(row) {
  return count(row.entries) && count(row.middayEntries) && row.middayEntries <= row.entries &&
    count(row.checkoutArrivals) && row.checkoutArrivals <= row.middayEntries && count(row.staffedCheckoutMinutes) &&
    zoneMapping.every(({ zoneId }) => count(row.zoneEntries?.[zoneId]) && row.zoneEntries[zoneId] <= row.entries);
}

function aggregateTraffic(rows) {
  const entries = sum(rows, row => row.entries);
  const transactions = sum(rows, row => row.transactions);
  return { entries, transactions, transactionRate: ratio(transactions, entries), revenueMinor: sum(rows, row => row.revenueMinor) };
}

function businessInsights(traffic, operations, zones, comparison, scope) {
  const overall = aggregateTraffic(traffic);
  const scopeLabel = `${scope.storeId} · ${scope.start.slice(0, 10)} đến trước ${scope.end.slice(0, 10)} UTC · SIMULATED_DATA`;
  const insights = [];
  const emit = insight => insights.push({ ...insight, scope: scopeLabel });
  if (overall.entries > 0) {
    emit({ id: 'traffic-sales', title: 'Đối chiếu lưu lượng và giao dịch',
      evidence: `${overall.entries} lượt vào, ${overall.transactions} giao dịch và ${money.format(overall.revenueMinor)} doanh thu thuần.`,
      assumptions: 'Cùng cửa hàng, ngày UTC và cửa sổ đã ghi nhận đủ. Đây là tỷ lệ giao dịch trên lượt vào ở mức tổng hợp.',
      limitations: 'Một lượt vào có thể sinh nhiều giao dịch. Điều chỉnh hoàn trả có thể xuất hiện vào ngày khác.',
      evaluation: 'Đối chiếu sổ POS với bộ đếm lượt tại cửa và so sánh các cửa sổ cùng ngày trong tuần.',
    });
  }
  const featured = zones.filter(zone => zone.entries > 0).sort((a, b) => b.engagement - a.engagement)[0];
  if (featured) {
    emit({ id: 'product-placement', title: 'Thử vị trí trưng bày cho SKU đã ánh xạ',
      evidence: `${featured.label} có ${featured.entries} lượt ghé tổng hợp. SKU ${featured.sku} có ${featured.units} đơn vị thuần và ${money.format(featured.revenueMinor)} doanh thu thuần.`,
      assumptions: 'Ánh xạ SKU–vùng được định nghĩa trong fixture cho toàn bộ kỳ. Lượt ghé tính theo phạm vi cửa hàng.',
      limitations: 'Bản ghi tổng hợp không cho biết người ghé vùng có mua SKU. Giá, tồn kho và khuyến mãi có thể cùng thay đổi.',
      evaluation: 'Luân phiên vị trí giữa các khung giờ tương đương, theo dõi độ phủ, tồn kho và chênh lệch doanh thu theo SKU.',
    });
  }
  const busiest = operations.reduce((best, row) => row.middayEntries > best.middayEntries ? row : best);
  if (busiest.middayEntries > 0) {
    emit({ id: 'peak-staffing', title: 'Kiểm tra phân bổ ca ở khung giữa ngày',
      evidence: `${busiest.date} có ${busiest.middayEntries} lượt vào trong khung 11:00–14:00 UTC, cao nhất trong các khung giữa ngày đã mô phỏng.`,
      assumptions: 'Các mẫu khung giữa ngày đủ và có cùng thời lượng. Đây là khung mô phỏng độc lập trong kỳ thương mại.',
      limitations: 'Chưa đo khối lượng việc, các khung giờ khác hoặc kết quả thay đổi nhân sự.',
      evaluation: 'Đo thời gian phản hồi và số phút phục vụ trên các ca có lượt vào tương đương.',
    });
  }
  const minutesPerCheckout = 3;
  const constrained = operations.filter(row => row.staffedCheckoutMinutes > 0 &&
    row.checkoutArrivals > Math.floor(row.staffedCheckoutMinutes / minutesPerCheckout));
  if (constrained.length) {
    const first = constrained[0];
    emit({ id: 'checkout-capacity', title: 'Kiểm tra công suất kế hoạch tại checkout',
      evidence: `${constrained.length} khung 11:00–14:00 UTC vượt công suất giả định. Ngày ${first.date}, ${first.checkoutArrivals} lượt đến với ${first.staffedCheckoutMinutes} phút có nhân viên.`,
      assumptions: 'Công suất giả định bằng số phút quầy có nhân viên chia 3 phút/lượt và làm tròn xuống.',
      limitations: 'Công suất kế hoạch và số lượt đến chưa đo thời gian chờ hoặc tỷ lệ bỏ hàng.',
      evaluation: 'Ghi thời điểm vào hàng và bắt đầu phục vụ, rồi đánh giá thêm ca quầy trên khung cùng nhịp đến.',
    });
  }
  if (comparison) {
    emit({ id: 'before-after', title: 'So sánh hai kỳ quan sát',
      evidence: `Từ ${comparison.before.entries} đến ${comparison.after.entries} lượt vào và từ ${money.format(comparison.before.revenueMinor)} đến ${money.format(comparison.after.revenueMinor)} doanh thu thuần.`,
      assumptions: 'Hai kỳ liền kề có cùng số ngày. Chia kỳ theo lịch fixture và dùng cùng định nghĩa doanh thu.',
      limitations: 'Chênh lệch mô tả giữa hai kỳ chưa xác định tác động của một can thiệp.',
      evaluation: 'Ghi mốc thay đổi, tồn kho và khuyến mãi, rồi so sánh với một nhóm hoặc thời gian đối chứng.',
    });
  }
  return insights;
}

export function buildCommerceIntelligence(commerce, behavior) {
  const unavailable = reason => ({ status: 'UNAVAILABLE', reason, traffic: [], totals: null, zones: [], comparison: null, insights: [] });
  const dates = periodDates(commerce?.scope);
  if (!isSimulation(commerce) || !isSimulation(behavior) ||
      !hasFixtureScope(commerce.scope, dates) || !hasFixtureScope(behavior.scope, periodDates(behavior.scope))) {
    return unavailable('Phạm vi hoặc provenance của POS và lượt vào không tương thích.');
  }
  const { scope } = commerce;
  const sales = commerce.sales?.daily;
  const operations = behavior.daily;
  if (!hasCalendar(sales, dates) || !hasCalendar(operations, dates) || !operations.every(validBehaviorDay) ||
      !sales.every(row => count(row.transactions) && Number.isSafeInteger(row.revenueMinor))) {
    return unavailable('Thiếu ngày hoặc mẫu số lượt vào chưa hợp lệ.');
  }
  const traffic = operations.map(({ date, entries }, index) => {
    const { revenueMinor, transactions } = sales[index];
    return { date, entries, revenueMinor, transactions, transactionRate: ratio(transactions, entries) };
  });
  const totals = aggregateTraffic(traffic);
  const products = new Map(commerce.sales.products.map(row => [row.sku, row]));
  const zones = zoneMapping.filter(({ sku }) => products.has(sku) && commerce.catalog.some(item => item.sku === sku))
    .map(({ zoneId, label, sku }) => {
      const entries = sum(operations, row => row.zoneEntries[zoneId]);
      const { units, revenueMinor } = products.get(sku);
      return { zoneId, label, sku, entries, engagement: ratio(entries, totals.entries), units, revenueMinor };
    });
  const summarize = (start, end) => ({ start: dates[start], end: dates[end] ?? scope.end.slice(0, 10),
    ...aggregateTraffic(traffic.slice(start, end)) });
  const comparison = { before: summarize(0, 14), after: summarize(14, 28) };
  return { status: 'AVAILABLE', traffic, totals, zones, comparison,
    insights: businessInsights(traffic, operations, zones, comparison, scope) };
}

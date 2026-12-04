(() => {
  'use strict';

  const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
  const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });
  const money = (value) => Number.isFinite(value) ? currency.format(value) : 'Chưa có';
  const day = (value) => value ? value.slice(0, 10).split('-').reverse().join('/') : 'Chưa có';
  const shortDay = (value) => day(value).slice(0, 5);
  const period = ({ start, end }) => `${day(start)} – ${day(end)}`;
  const shown = (value) => value ?? 'Chưa có';
  const salesChart = byId('sales-chart');
  const forecastChart = byId('forecast-chart');
  const inventorySelect = byId('inventory-select');
  const forecastSelect = byId('forecast-model');
  let commerce;
  let catalog;
  let requested = false;

  const historyKinds = { SALE: 'Bán', RESTOCK: 'Nhập kho', INCOMING: 'Đặt hàng', RECEIVE: 'Nhận hàng đang về', ADJUSTMENT: 'Điều chỉnh' };
  const stockStates = { LOW_STOCK: 'Tồn thấp', STOCKOUT: 'Hết hàng', IN_STOCK: 'Còn hàng' };

  function values(id, definitions) {
    const list = byId(id);
    list.replaceChildren();
    definitions.forEach(([label, value], index) => {
      const item = text(list, 'div', '', index >= 4 ? 'secondary-kpi' : '');
      text(item, 'dt', label);
      text(item, 'dd', value);
    });
  }

  function axes(node, rows, low, high, formatValue) {
    const { width, height } = canvas(node);
    const left = 53;
    const right = width - 22;
    const top = 16;
    const bottom = height - 32;
    const step = (right - left) / Math.max(1, rows.length);
    const x = (index) => left + (index + .5) * step;
    const y = (value) => bottom - (bottom - top) * (value - low) / (high - low);
    for (let line = 0; line <= 4; line += 1) {
      const value = low + (high - low) * line / 4;
      svg(node, 'line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'commerce-gridline' });
      svg(node, 'text', { x: left - 7, y: y(value) + 4, 'text-anchor': 'end' }, formatValue(value));
    }
    const intervals = width > 590 ? 6 : 3;
    const ticks = new Set(Array.from({ length: intervals + 1 }, (_, i) => Math.round(i * (rows.length - 1) / intervals)));
    for (const index of ticks) {
      svg(node, 'text', { x: x(index), y: bottom + 19, 'text-anchor': 'middle' }, shortDay(rows[index].date));
    }
    return { x, y, step };
  }

  function renderSalesChart() {
    const rows = commerce.sales.daily;
    if (!rows.length || !salesChart.clientWidth) return;
    const amounts = rows.map(({ revenueMinor }) => revenueMinor);
    const low = Math.min(0, ...amounts);
    const high = Math.max(1, ...amounts);
    const { x, y, step } = axes(salesChart, rows, low, high, (value) => compact.format(value));
    rows.forEach(({ date, revenueMinor }, index) => {
      const width = Math.max(1, Math.min(32, step * .66));
      const bar = svg(salesChart, 'rect', { x: x(index) - width / 2, y: Math.min(y(0), y(revenueMinor)), width,
        height: Math.abs(y(0) - y(revenueMinor)), rx: 2, class: 'commerce-chart-bar', 'data-sales-day': date });
      svg(bar, 'title', {}, `${day(date)} · ${money(revenueMinor)}`);
    });
  }

  function renderSales() {
    const { totals, daily, groups, products } = commerce.sales;
    values('sales-kpis', [
      ['Doanh thu sau hoàn', money(totals.revenueMinor)], ['Giao dịch bán', fmt(totals.transactions)],
      ['Đơn vị bán thuần', fmt(totals.units)], ['Giá trị thuần mỗi giao dịch', money(totals.averageTransactionValueMinor)],
      ['Tổng trước giảm giá', money(totals.grossMinor)], ['Giảm giá', money(totals.discountMinor)],
      ['Doanh thu trước hoàn', money(totals.salesMinor)], ['Tiền đã hoàn', money(totals.refundMinor)],
      ['Đơn vị đã hoàn', fmt(totals.refundedUnits)], ['Đơn vị thuần mỗi giao dịch', fmt(totals.unitsPerTransaction)],
    ]);
    const columns = ['Doanh thu sau hoàn', 'Đơn vị thuần', 'Đơn vị hoàn'];
    const saleValues = ({ revenueMinor, units, refundedUnits }) => [money(revenueMinor), fmt(units), fmt(refundedUnits)];
    table('sales-groups', ['Nhóm', ...columns], groups.map((row) => [row.group, ...saleValues(row)]));
    table('sales-products', ['Sản phẩm', ...columns], products.map((row) => [catalog.get(row.sku) ?? row.sku, ...saleValues(row)]));
    table('sales-daily', ['Ngày (UTC)', 'Doanh thu sau hoàn', 'Giao dịch', 'Đơn vị thuần', 'Tiền hoàn'], daily.map((row) =>
      [day(row.date), money(row.revenueMinor), fmt(row.transactions), fmt(row.units), money(row.refundMinor)]));
  }

  function renderInventoryHistory() {
    const sku = inventorySelect.value;
    const events = commerce.inventory.history.filter((event) => event.sku === sku);
    byId('inventory-empty').hidden = events.length !== 0;
    table('inventory-history', ['Thời gian (UTC)', 'Nghiệp vụ', 'Số lượng', 'Thay đổi tồn', 'Tồn', 'Đang về', 'Mã sự kiện'], events.map((event) => [
      `${day(event.timestamp)} ${event.timestamp.slice(11, 19)}`, historyKinds[event.kind] ?? event.kind,
      fmt(event.quantity), event.delta > 0 ? `+${fmt(event.delta)}` : fmt(event.delta), fmt(event.onHand), fmt(event.incoming), event.eventId,
    ]));
  }

  function renderInventory() {
    const items = commerce.inventory.items;
    table('inventory-table', ['Sản phẩm', 'SKU', 'Tồn cuối kỳ', 'Ngưỡng', 'Đang về', 'Đề xuất bổ sung', 'Tình trạng'], items.map((row) => [
      row.name, row.sku, fmt(row.onHand), fmt(row.threshold), fmt(row.incoming), fmt(row.suggested), stockStates[row.status] ?? row.status,
    ]));
    inventorySelect.replaceChildren(...items.map(({ sku, name }) => new Option(`${name} · ${sku}`, sku)));
    inventorySelect.disabled = !items.length;
    renderInventoryHistory();
  }

  function selectedModel() {
    return commerce.forecast.models.find((model) => model.id === forecastSelect.value);
  }

  function renderForecastChart() {
    const rows = selectedModel()?.predictions;
    if (!rows?.length || !forecastChart.clientWidth) return;
    const high = Math.max(1, ...rows.flatMap(({ actual, predicted }) => [actual, predicted]));
    const { x, y } = axes(forecastChart, rows, 0, high, fmt);
    for (const [key, className] of [['actual', 'commerce-series-actual'], ['predicted', 'commerce-series-model']]) {
      svg(forecastChart, 'polyline', { points: rows.map((row, index) => `${x(index)},${y(row[key])}`).join(' '), class: className });
      rows.forEach((row, index) => {
        const marker = svg(forecastChart, 'circle', { cx: x(index), cy: y(row[key]), r: 3, class: className });
        svg(marker, 'title', {}, `${day(row.date)} · ${key === 'actual' ? 'Quan sát' : 'Dự báo'} ${fmt(row[key])}`);
      });
    }
  }

  function renderForecastSelection() {
    const rows = selectedModel()?.predictions ?? [];
    table('forecast-predictions', ['Ngày (UTC)', 'Quan sát mô phỏng', 'Dự báo'], rows.map((row) => [day(row.date), fmt(row.actual), fmt(row.predicted)]));
    if (!rows.length) forecastChart.replaceChildren();
    renderForecastChart();
  }

  function renderForecast() {
    const forecast = commerce.forecast;
    const status = byId('forecast-status');
    const available = Boolean(forecast.models?.length) && forecast.status === 'AVAILABLE';
    status.hidden = available;
    byId('forecast-content').hidden = !available;
    if (!available) {
      status.textContent = forecast.reason || 'Chưa đủ dữ liệu mô phỏng để đánh giá dự báo.';
      return;
    }
    byId('forecast-scope').textContent = `${forecast.target} · ${fmt(forecast.trainDays)} ngày lịch sử ban đầu · ${fmt(forecast.holdoutDays)} ngày kiểm tra. Dự báo từng ngày chỉ dùng quan sát trước ngày đó.`;
    forecastSelect.replaceChildren(...forecast.models.map(({ id, label }) => new Option(label, id)));
    table('forecast-table', ['Phương pháp', `${forecast.metric} (sản phẩm)`, 'Mốc sau kỳ mô phỏng (UTC)', 'Ước tính mô phỏng (sản phẩm)'], forecast.models.map(({ label, mae, next }) =>
      [label, fmt(mae), day(next?.date), fmt(next?.predicted)]));
    renderForecastSelection();
  }

  function renderIntelligence() {
    const { intelligence } = commerce;
    const status = byId('commerce-insights-status');
    const available = intelligence.status === 'AVAILABLE';
    status.hidden = available;
    byId('commerce-insights-content').hidden = !available;
    if (!available) {
      status.textContent = intelligence.reason || 'Phân tích thương mại chưa khả dụng trong cửa sổ mô phỏng này.';
      return;
    }
    const { totals, traffic, zones, comparison, insights } = intelligence;
    values('commerce-traffic-kpis', [
      ['Lượt vào', fmt(totals.entries)], ['Giao dịch', fmt(totals.transactions)],
      ['Giao dịch / lượt vào', percent(totals.transactionRate)],
    ]);
    table('commerce-traffic', ['Ngày (UTC)', 'Lượt vào', 'Giao dịch', 'Doanh thu', 'Giao dịch / lượt vào'], traffic.map((row) =>
      [day(row.date), fmt(row.entries), fmt(row.transactions), money(row.revenueMinor), percent(row.transactionRate)]));
    table('commerce-zones', ['Khu vực', 'Sản phẩm', 'Lượt ghé', 'Tỷ lệ lượt ghé', 'Đơn vị thuần', 'Doanh thu thuần'], zones.map((row) =>
      [row.label, catalog.get(row.sku) ?? row.sku, fmt(row.entries), percent(row.engagement), fmt(row.units), money(row.revenueMinor)]));
    const comparisonRows = comparison ? [['Trước', comparison.before], ['Sau', comparison.after]].map(([label, row]) =>
      [label, period(row), fmt(row.entries), fmt(row.transactions), money(row.revenueMinor)]) : [];
    table('commerce-comparison', ['Kỳ', 'Cửa sổ (UTC)', 'Lượt vào', 'Giao dịch', 'Doanh thu'], comparisonRows);
    const list = byId('commerce-insight-list');
    list.replaceChildren();
    for (const insight of insights) {
      const note = text(list, 'article', '', 'insight');
      note.dataset.commerceInsight = insight.id;
      text(note, 'h3', insight.title);
      for (const [label, key] of [['Bằng chứng mô phỏng', 'evidence'], ['Phạm vi', 'scope'], ['Điều kiện', 'assumptions'], ['Giới hạn', 'limitations'], ['Cách kiểm chứng', 'evaluation']]) {
        labelValue(note, label, shown(insight[key]));
      }
    }
    if (!insights.length) text(list, 'p', 'Chưa có giả thuyết thương mại cho phạm vi này.');
  }

  async function loadCommerce() {
    const status = byId('commerce-status');
    const retry = byId('commerce-retry');
    const content = byId('commerce-content');
    const scopeLabel = byId('commerce-scope');
    status.hidden = false;
    status.textContent = 'Đang tải dữ liệu thương mại mô phỏng…';
    retry.hidden = true;
    try {
      const response = await fetch('commerce.json');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const candidate = await response.json();
      const { scope, provenance } = candidate;
      if (candidate.schemaVersion !== 1 || scope.mode !== 'SIMULATION' || scope.classification !== 'SIMULATED_DATA' ||
          provenance.classification !== 'SIMULATED_DATA' || provenance.fixtureId !== scope.id || scope.currency !== 'VND' || scope.timeZone !== 'UTC') {
        throw new Error('Phạm vi thương mại không hợp lệ');
      }
      commerce = candidate;
      catalog = new Map(candidate.catalog.map(({ sku, name }) => [sku, name]));
      scopeLabel.textContent = `${period(scope)} (trừ ngày kết thúc) · ${fmt(candidate.sales.daily.length)} ngày · ${scope.timeZone} · ${scope.storeId}`;
      renderSales();
      renderInventory();
      renderForecast();
      renderIntelligence();
      content.hidden = false;
      scopeLabel.hidden = false;
      status.hidden = true;
      renderSalesChart();
      renderForecastChart();
      const anchor = document.getElementById(window.location.hash.slice(1));
      if (anchor && content.contains(anchor)) anchor.scrollIntoView();
    } catch {
      commerce = undefined;
      content.hidden = true;
      scopeLabel.hidden = true;
      status.textContent = 'Không tải được dữ liệu thương mại mô phỏng. Hãy thử lại.';
      retry.hidden = false;
    }
  }

  inventorySelect.addEventListener('change', renderInventoryHistory);
  forecastSelect.addEventListener('change', renderForecastSelection);
  byId('commerce-retry').addEventListener('click', loadCommerce);
  const resize = new ResizeObserver(() => {
    if (!commerce) return;
    renderSalesChart();
    renderForecastChart();
  });
  resize.observe(salesChart);
  resize.observe(forecastChart);
  function requestSimulationCommerce() {
    if (requested || ['#research', '#pilot'].includes(window.location.hash)) return;
    requested = true;
    void loadCommerce();
  }
  window.addEventListener('hashchange', requestSimulationCommerce);
  requestSimulationCommerce();
})();

'use strict';

const byId = (id) => document.getElementById(id);
const numbers = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const percentages = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 2 });
const fmt = (value) => Number.isFinite(value) ? numbers.format(value) : 'Chưa có';
const percent = (value) => Number.isFinite(value) ? percentages.format(value) : 'Chưa có';
const svgNs = 'http://www.w3.org/2000/svg';
const floorMap = byId('floor-map');
const chart = byId('occupancy-chart');
const simulation = byId('simulation-content');
let data;
let zoneLabels;
let researchRequested = false;
let pilotRequested = false;

const vietnameseZones = new Map([
  ['entrance', ['Lối vào']],
  ['product-featured', ['Hàng', 'nổi bật']],
  ['product-essentials', ['Hàng', 'thiết yếu']],
  ['product-low', ['Hàng', 'đặc sản']],
  ['checkout', ['Tính tiền']],
  ['exit', ['Lối ra']],
]);

function text(parent, tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function svg(parent, tag, attributes, value) {
  const node = document.createElementNS(svgNs, tag);
  for (const [key, attribute] of Object.entries(attributes)) node.setAttribute(key, attribute);
  if (value !== undefined) node.textContent = value;
  parent.append(node);
  return node;
}

function canvas(node) {
  const width = node.clientWidth;
  const height = node.clientHeight;
  node.setAttribute('viewBox', `0 0 ${width} ${height}`);
  node.replaceChildren();
  return { width, height };
}

function table(id, columns, rows, cellClass = () => '') {
  const node = byId(id);
  node.replaceChildren();
  const head = node.createTHead().insertRow();
  for (const column of columns) text(head, 'th', column).scope = 'col';
  const body = node.createTBody();
  for (const row of rows) {
    const entry = body.insertRow();
    row.forEach((value, index) => {
      const cell = text(entry, index ? 'td' : 'th', value, cellClass(value, index));
      if (index === 0) cell.scope = 'row';
    });
  }
}

function metrics(container, entries) {
  container.replaceChildren();
  for (const [label, value, unit] of entries) {
    const item = document.createElement('div');
    text(item, 'dt', label);
    const description = text(item, 'dd', fmt(value));
    if (unit) text(description, 'small', unit);
    container.append(item);
  }
}

const points = (vertices, place) => vertices.map((vertex) => place(vertex).join(',')).join(' ');
function center(vertices) {
  const sums = vertices.reduce(([sumX, sumY], [x, y]) => [sumX + x, sumY + y], [0, 0]);
  return sums.map((sum) => sum / vertices.length);
}

function renderFloor() {
  const { width, height } = canvas(floorMap);
  const [minX, minY, spanX, spanY] = data.floor.bounds;
  const scale = Math.min((width - 44) / spanX, (height - 48) / spanY);
  const startX = (width - spanX * scale) / 2;
  const startY = (height - spanY * scale) / 2;
  const place = ([x, y]) => [startX + (x - minX) * scale, height - startY - (y - minY) * scale];
  const layer = byId('floor-layer').value;
  byId('journey-field').hidden = layer !== 'journey';
  byId('flow-field').hidden = layer !== 'flow';
  byId('journey-visits').hidden = layer !== 'journey';
  const legend = byId('floor-legend');
  legend.replaceChildren();

  const defs = svg(floorMap, 'defs', {});
  const grid = svg(defs, 'pattern', { id: 'metre-grid', x: startX, y: startY, width: scale, height: scale, patternUnits: 'userSpaceOnUse' });
  svg(grid, 'path', { d: `M0 ${scale}V0H${scale}`, fill: 'none', stroke: '#ccd9ce', 'stroke-width': 1 });
  const arrow = svg(defs, 'marker', { id: 'arrow', markerWidth: 8, markerHeight: 8, refX: 7, refY: 4, orient: 'auto', markerUnits: 'userSpaceOnUse', viewBox: '0 0 8 8' });
  svg(arrow, 'path', { d: 'M0 0L8 4L0 8Z', fill: '#14563f' });

  svg(floorMap, 'rect', { x: startX, y: startY, width: spanX * scale, height: spanY * scale, fill: '#f5f8ef', stroke: '#9fb3a5', 'stroke-width': 1 });
  svg(floorMap, 'rect', { x: startX, y: startY, width: spanX * scale, height: spanY * scale, fill: 'url(#metre-grid)' });
  const zonesById = new Map(data.floor.zones.map((zone) => [zone.id, zone]));
  for (const zone of data.floor.zones) {
    svg(floorMap, 'polygon', { points: points(zone.vertices, place), fill: '#d4e6d8', 'fill-opacity': 0.63, 'data-zone': zone.id });
  }

  if (layer === 'heatmap') {
    const { cellSize, cells } = data.heatmap;
    const maximum = Math.max(0, ...cells.map((cell) => cell.personSeconds));
    for (const cell of cells) {
      if (!cell.personSeconds) continue;
      const [x, y] = place([cell.x, cell.y + cellSize]);
      const strength = Math.sqrt(cell.personSeconds / maximum);
      const square = svg(floorMap, 'rect', { x, y, width: cellSize * scale, height: cellSize * scale,
        fill: `hsl(${69 + strength * 85} 36% ${78 - strength * 48}%)`, 'data-heat-cell': '' });
      svg(square, 'title', {}, `${fmt(cell.personSeconds)} người·giây`);
    }
    const ramp = text(legend, 'span', '', 'legend-ramp');
    ramp.setAttribute('aria-hidden', 'true');
    legend.append(`0–${fmt(maximum)} người·giây mỗi ô · Kích thước ô ${fmt(cellSize)} m`);
  } else if (layer === 'journey') {
    const trajectory = data.trajectories[Number(byId('journey-select').value)];
    if (trajectory?.points.length) {
      const path = trajectory.points.map(([, x, y]) => place([x, y]));
      svg(floorMap, 'polyline', { points: path.map((point) => point.join(',')).join(' '), fill: 'none', stroke: '#14563f', 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'data-journey': trajectory.id });
      const [[sx, sy], [ex, ey]] = [path[0], path.at(-1)];
      svg(floorMap, 'circle', { cx: sx, cy: sy, r: 4.5, stroke: '#14563f', fill: '#f5f8ef', 'stroke-width': 2 });
      svg(floorMap, 'circle', { cx: ex, cy: ey, r: 4.5, stroke: '#f5f8ef', fill: '#14563f', 'stroke-width': 2 });
      legend.textContent = `${trajectory.id} · ${fmt(trajectory.points[0][0])}–${fmt(trajectory.points.at(-1)[0])} giây · Vòng rỗng là điểm bắt đầu.`;
      const visits = (data.zoneVisits ?? []).filter(({ trajectoryId }) => trajectoryId === trajectory.id);
      table('visit-table', ['Khu vực', 'Bắt đầu (giây)', 'Kết thúc (giây)', 'Lưu lại (giây)', 'Ranh giới quan sát'],
        visits.map((visit) => [zoneLabels.get(visit.zoneId), fmt(visit.startSeconds), fmt(visit.endSeconds), fmt(visit.dwellSeconds),
          [visit.leftCensored && 'Thiếu thời điểm vào', visit.rightCensored && 'Thiếu thời điểm ra'].filter(Boolean).join(' · ') || 'Hai biên nằm trong quỹ đạo']));
      byId('journey-visits').hidden = visits.length === 0;
    } else legend.textContent = 'Chưa có điểm hành trình trong phạm vi này.';
  } else if (layer === 'cell-flow') {
    const { cellSize, edges } = data.flow ?? { cellSize: 0, edges: [] };
    const maximum = Math.max(1, ...edges.map(({ count }) => count));
    for (const { from, to, count } of edges) {
      const [x1, y1] = place(from.map((position) => position + cellSize / 2));
      const [x2, y2] = place(to.map((position) => position + cellSize / 2));
      const line = svg(floorMap, 'line', { x1, y1, x2, y2, stroke: '#14563f', 'stroke-opacity': .75,
        'stroke-width': 1 + 3 * count / maximum, 'marker-end': 'url(#arrow)', 'data-cell-flow': '' });
      svg(line, 'title', {}, `${fmt(count)} lượt đi giữa hai ô`);
    }
    legend.textContent = edges.length ? `Hướng đi giữa các ô ${fmt(cellSize)} m · Nét dày hơn có nhiều lượt hơn.` : 'Chưa ghi nhận lượt chuyển giữa các ô.';
  } else {
    const origin = byId('flow-select').value;
    const transitions = data.transitions.filter((item) => item.from === origin && item.count > 0);
    const maximum = Math.max(1, ...transitions.map((item) => item.count));
    for (const { from, to, count } of transitions) {
      const [x1, y1] = place(center(zonesById.get(from).vertices));
      const [x2, y2] = place(center(zonesById.get(to).vertices));
      const line = svg(floorMap, 'line', { x1, y1, x2, y2, stroke: '#14563f', 'stroke-opacity': .85, 'stroke-width': 1.5 + 4 * count / maximum, 'marker-end': 'url(#arrow)', 'data-flow': `${from}:${to}` });
      svg(line, 'title', {}, `${zoneLabels.get(from)} → ${zoneLabels.get(to)} · ${fmt(count)} lượt`);
    }
    legend.textContent = transitions.length ? 'Mũi tên chỉ hướng chuyển; độ dày biểu thị số lượt trong phạm vi đã chọn.' : 'Chưa ghi nhận lượt chuyển từ khu vực đã chọn.';
  }

  for (const zone of data.floor.zones) {
    svg(floorMap, 'polygon', { points: points(zone.vertices, place), fill: 'none', stroke: '#648475', 'stroke-width': 1, 'pointer-events': 'none' });
    const [x, y] = place(center(zone.vertices));
    const size = Math.max(9, Math.min(14, scale * .48));
    const lines = vietnameseZones.get(zone.id) ?? [zone.label];
    const lineHeight = size + 1;
    const label = svg(floorMap, 'text', { x, y: y + (layer === 'flow' ? -9 : 4) - (lines.length - 1) * lineHeight / 2,
      'text-anchor': 'middle', 'pointer-events': 'none', 'font-size': size });
    lines.forEach((part, i) => svg(label, 'tspan', { x, dy: i === 0 ? 0 : lineHeight }, part));
  }
  svg(floorMap, 'text', { x: startX, y: height - 7, class: 'axis-label' }, `Mỗi vạch lưới ${fmt(1)} m`);
}

function renderFlow() {
  const parent = byId('top-flows');
  parent.replaceChildren();
  const rows = [...data.transitions].filter((item) => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 6);
  if (!rows.length) {
    text(parent, 'p', 'Chưa ghi nhận lượt chuyển khu.');
    return;
  }
  const list = text(parent, 'ol', '', 'flow-list');
  for (const { from, to, count } of rows) {
    const item = text(list, 'li', '');
    const labels = text(item, 'div', '', 'flow-row');
    text(labels, 'span', `${zoneLabels.get(from)} → ${zoneLabels.get(to)}`);
    text(labels, 'strong', `${fmt(count)} lượt`);
    const bar = text(item, 'progress', '', 'bar');
    bar.max = rows[0].count;
    bar.value = count;
    bar.setAttribute('aria-hidden', 'true');
  }
}

function renderZones() {
  const columns = ['Khu vực', 'Lượt ghé', 'Người ghé', 'Tổng thời gian (giây)', 'TB mỗi lượt (giây)', 'Tỷ lệ người ghé'];
  const rows = data.zoneMetrics.map((zone) => [zoneLabels.get(zone.zoneId), fmt(zone.visits), fmt(zone.visitors),
    fmt(zone.dwellSeconds), fmt(zone.averageDwellSeconds), percent(zone.engagement)]);
  table('zone-table', columns, rows);
  const ids = [...zoneLabels.keys()];
  const transitionCounts = new Map(data.transitions.map(({ from, to, count }) => [`${from}:${to}`, count]));
  table('flow-matrix', ['Từ / đến', ...zoneLabels.values()], ids.map((from) => [zoneLabels.get(from),
    ...ids.map((to) => to === from ? '—' : fmt(transitionCounts.get(`${from}:${to}`) ?? 0))]),
  (value, index) => index && value !== '0' && value !== '—' ? 'matrix-value' : '');
}

function occupancySeries() {
  const zoneId = byId('occupancy-select').value;
  return zoneId ? data.zoneOccupancy.find((series) => series.zoneId === zoneId).samples : data.occupancy.samples;
}

function renderOccupancyChart(samples) {
  const { width, height } = canvas(chart);
  const { startSeconds, endSeconds } = data.scope;
  const left = 39;
  const right = width - 18;
  const top = 25;
  const bottom = height - 36;
  const maximum = Math.max(1, ...samples.map((sample) => sample.count));
  const countStep = Math.ceil(maximum / 5);
  const axisMaximum = Math.ceil(maximum / countStep) * countStep;
  const x = (seconds) => left + (seconds - startSeconds) * (right - left) / Math.max(1, endSeconds - startSeconds);
  const y = (count) => bottom - count * (bottom - top) / axisMaximum;
  for (let count = 0; count <= axisMaximum; count += countStep) {
    svg(chart, 'line', { x1: left, x2: right, y1: y(count), y2: y(count), stroke: '#d3ded4' });
    svg(chart, 'text', { x: left - 8, y: y(count) + 4, 'text-anchor': 'end' }, fmt(count));
  }
  const tickCount = width > 560 ? 6 : 3;
  for (let tick = 0; tick <= tickCount; tick += 1) {
    const seconds = startSeconds + tick * (endSeconds - startSeconds) / tickCount;
    svg(chart, 'text', { x: x(seconds), y: bottom + 17, 'text-anchor': 'middle' }, fmt(seconds));
  }
  svg(chart, 'text', { x: left - 24, y: 16 }, 'Người');
  svg(chart, 'text', { x: right, y: height - 6, 'text-anchor': 'end' }, 'Giây');
  const series = samples.map(({ seconds, count }) => [x(seconds), y(count)]);
  if (series.length) {
    const area = [[series[0][0], bottom], ...series, [series.at(-1)[0], bottom]];
    svg(chart, 'polygon', { points: area.map((point) => point.join(',')).join(' '), fill: '#d8ece0' });
    svg(chart, 'polyline', { points: series.map((point) => point.join(',')).join(' '), fill: 'none', stroke: '#156a4b', 'stroke-width': 2.5, 'data-occupancy-line': '' });
    if (series.length === 1) svg(chart, 'circle', { cx: series[0][0], cy: series[0][1], r: 4, fill: '#156a4b' });
  } else svg(chart, 'text', { x: width / 2, y: height / 2, 'text-anchor': 'middle' }, 'Chưa có mốc lấy mẫu');
}

function renderOccupancy() {
  const samples = occupancySeries();
  const { startSeconds, endSeconds, sampleSeconds } = data.scope;
  const { peak, mean } = byId('occupancy-select').value ? {
    peak: samples.length ? Math.max(...samples.map(({ count }) => count)) : null,
    mean: samples.length ? samples.reduce((sum, { count }) => sum + count, 0) / samples.length : null,
  } : data.occupancy;
  byId('occupancy-summary').textContent = `Đỉnh ${fmt(peak)} người · Trung bình ${fmt(mean)} người · ${samples.length} mốc lấy mẫu`;
  const definition = byId('occupancy-select').value
    ? 'Đếm số người trong khu vực đã chọn tại mỗi mốc; gồm các mốc đã biết không có người.'
    : 'Đếm số người trên toàn mặt bằng tại mỗi mốc, gồm cả lối đi ngoài vùng và các mốc đã biết không có người.';
  byId('occupancy-note').textContent = `${fmt(startSeconds)}–${fmt(endSeconds)} giây · Mẫu rời rạc cách nhau ${fmt(sampleSeconds)} giây. ${definition}`;
  renderOccupancyChart(samples);
  table('occupancy-table', ['Thời gian (giây)', 'Số người'], samples.map(({ seconds, count }) => [fmt(seconds), fmt(count)]));
}

function labelValue(parent, label, value) {
  if (value === undefined || value === null || value === '') return;
  const row = text(parent, 'p', '');
  text(row, 'strong', `${label} `);
  row.append(Array.isArray(value) ? value.join(' · ') : String(value));
}

function renderInsights() {
  const list = byId('insight-list');
  list.replaceChildren();
  for (const insight of data.insights) {
    const entry = text(list, 'article', '', 'insight');
    entry.dataset.insight = insight.id;
    text(entry, 'h3', insight.title);
    const value = Number.isFinite(insight.value) ? (insight.unit === 'ratio' ? percentages.format(insight.value) : fmt(insight.value)) : insight.value;
    const unit = insight.unit === 'ratio' ? '' : insight.unit;
    labelValue(entry, 'Chỉ số', [insight.kpi, [value, unit].filter((item) => item !== undefined && item !== null && item !== '').join(' ')].filter(Boolean));
    labelValue(entry, 'Phạm vi', insight.scope);
    labelValue(entry, 'Cơ sở', insight.reason);
    labelValue(entry, 'Điều kiện áp dụng', insight.conditions);
    labelValue(entry, 'Giới hạn', insight.limitations);
    labelValue(entry, 'Cách kiểm chứng', insight.evaluation);
  }
  if (!data.insights.length) text(list, 'p', 'Chưa có giả thuyết được ghi lại cho kịch bản này.');
}

async function loadSimulation() {
  const status = byId('simulation-status');
  const retry = byId('retry');
  status.hidden = false;
  status.textContent = 'Đang tải kịch bản mô phỏng…';
  retry.hidden = true;
  try {
    const response = await fetch('/product/overview.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    if (data.schemaVersion !== 1 || data.scope.mode !== 'SIMULATION' || data.scope.classification !== 'SIMULATED_DATA') {
      throw new Error('Phạm vi mô phỏng không hợp lệ');
    }
    zoneLabels = new Map(data.floor.zones.map(({ id, label }) => [id, vietnameseZones.get(id)?.join(' ') ?? label]));
    byId('scope').textContent = 'Mặt bằng cửa hàng giả lập · Dữ liệu mô phỏng';
    const window = byId('window');
    window.textContent = `${fmt(data.scope.startSeconds)}–${fmt(data.scope.endSeconds)} giây · Bước lấy mẫu ${fmt(data.scope.sampleSeconds)} giây`;
    window.hidden = false;
    byId('journey-select').replaceChildren(...data.trajectories.map(({ id }, index) => new Option(id, index)));
    byId('flow-select').replaceChildren(...data.floor.zones.map(({ id }) => new Option(zoneLabels.get(id), id)));
    byId('occupancy-select').replaceChildren(new Option('Toàn bộ mặt bằng', ''), ...data.zoneOccupancy.map(({ zoneId }) => new Option(zoneLabels.get(zoneId), zoneId)));
    metrics(byId('kpis'), [
      ['Người trong mô phỏng', data.totals.visitors, 'người'], ['Lượt ghé khu vực', data.totals.visits, 'lượt'],
      ['Thời gian quan sát tích lũy', data.totals.observedPersonSeconds, 'người·giây'], ['Hiện diện cao nhất', data.occupancy.peak, 'người'],
    ]);
    simulation.hidden = false;
    renderFlow();
    renderZones();
    renderInsights();
    if (!byId('simulation').hidden) renderFloor();
    renderOccupancy();
    status.hidden = true;
  } catch {
    data = undefined;
    simulation.hidden = true;
    byId('window').hidden = true;
    status.textContent = 'Không tải được dữ liệu mô phỏng. Hãy kiểm tra máy chủ rồi thử lại.';
    retry.hidden = false;
  }
}

async function loadResearch() {
  const status = byId('research-status');
  const siteStatus = byId('site03-status');
  const results = byId('research-results');
  try {
    const response = await fetch('/product/research.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { scene041, site03, citic } = await response.json();
    if (citic?.status === 'AVAILABLE' || citic?.status === 'UNAVAILABLE') {
      const citicStatus = byId('citic-status');
      citicStatus.hidden = false;
      citicStatus.textContent = citic.status === 'AVAILABLE' ? 'Đã có bằng chứng phát lại.' : 'Bằng chứng phát lại hiện chưa khả dụng.';
    }
    const siteAvailable = site03.status === 'AVAILABLE';
    byId('site03-links').hidden = !siteAvailable;
    siteStatus.hidden = siteAvailable;
    if (!siteAvailable) siteStatus.textContent = 'Bản ghi Site03 chưa khả dụng trong phiên này.';
    if (scene041.status !== 'AVAILABLE') {
      status.textContent = 'Tóm tắt đánh giá Scene041 chưa khả dụng trong phiên này.';
      return;
    }
    status.textContent = 'Kết quả phát hiện người trên tập Scene041 có nhãn. Phạm vi đánh giá chỉ gồm bộ dữ liệu tổng hợp này.';
    const scores = scene041.metrics;
    const scoreTable = text(results, 'table', '');
    scoreTable.id = 'research-metrics';
    table(scoreTable.id, ['Chỉ số', 'Giá trị'], [
      ['AP50', percent(scores.ap50)], ['AP50–95', percent(scores.ap50_95)],
      ['Precision', percent(scores.precision)], ['Recall', percent(scores.recall)], ['F1', percent(scores.f1)],
      ['TP / FP / FN', [scores.tp, scores.fp, scores.fn].map(fmt).join(' / ')],
      ['Khung có nhãn / toàn bộ', `${fmt(scores.annotatedFrames)} / ${fmt(scores.totalFrames)}`],
    ]);
    if (scene041.manifestSha256) {
      const lineage = text(results, 'details', '');
      text(lineage, 'summary', 'Nguồn kết quả đánh giá');
      text(lineage, 'p', `SHA-256 của bảng kê ${scene041.manifestSha256}`);
    }
  } catch {
    if (!siteStatus.hidden) siteStatus.textContent = 'Không kiểm tra được trạng thái bản ghi Site03.';
    status.textContent = 'Không tải được trạng thái đánh giá Scene041.';
  }
}

async function loadPilot() {
  const status = byId('pilot-loading');
  const readiness = byId('readiness-items');
  try {
    const response = await fetch('/product/pilot.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const pilot = await response.json();
    if (pilot.mode !== 'RETAIL_PILOT' || pilot.status !== 'NOT_CONNECTED' || !pilot.items?.length) {
      throw new Error('Trạng thái pilot không hợp lệ');
    }
    readiness.replaceChildren();
    for (const { id, label, requirement } of pilot.items) {
      const entry = text(readiness, 'div', '');
      entry.dataset.requirement = id;
      text(entry, 'dt', label);
      text(entry, 'dd', requirement);
    }
    readiness.hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = 'Chưa tải được danh sách điều kiện kết nối trong phiên này.';
  }
}

function route() {
  const hash = window.location.hash.slice(1);
  const view = ['research', 'pilot'].includes(hash) ? hash : 'simulation';
  const badge = byId('mode-badge');
  badge.dataset.mode = view;
  badge.textContent = { simulation: 'SIMULATED_DATA', research: 'RESEARCH', pilot: 'RETAIL_PILOT' }[view];
  for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.id !== view;
  for (const link of document.querySelectorAll('[data-view]')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (view === 'research' && !researchRequested) {
    researchRequested = true;
    void loadResearch();
  }
  if (view === 'pilot' && !pilotRequested) {
    pilotRequested = true;
    void loadPilot();
  }
  if (view === 'simulation' && data) {
    renderFloor();
    renderOccupancyChart(occupancySeries());
  }
}

for (const control of ['floor-layer', 'journey-select', 'flow-select']) byId(control).addEventListener('change', renderFloor);
byId('occupancy-select').addEventListener('change', renderOccupancy);
byId('retry').addEventListener('click', loadSimulation);
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => {
  if (data && !byId('simulation').hidden) {
    renderFloor();
    renderOccupancyChart(occupancySeries());
  }
});
route();
void loadSimulation();

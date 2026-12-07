'use strict';

const svgNamespace = 'http://www.w3.org/2000/svg';
const element = (id) => document.getElementById(id);
const cameraSelect = element('camera');
const frameInput = element('frame');
const timeline = element('timeline');
const journey = element('journey');
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });

let overview;
let chartWidth;

const selectedCamera = () => overview.cameras[Number(cameraSelect.value)];
const selectedFrame = () => selectedCamera().frames[Number(frameInput.value)];

function draw(plot, tag, attributes, label) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (label !== undefined) node.textContent = label;
  plot.append(node);
  return node;
}

function line(plot, x1, y1, x2, y2, className) {
  return draw(plot, 'line', { x1, y1, x2, y2, class: className });
}

function resetPlot(plot) {
  const width = plot.clientWidth;
  const height = plot.clientHeight;
  plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
  plot.replaceChildren();
  return { width, height };
}

function polyline(plot, points, className) {
  if (points.length === 1) {
    const [[cx, cy]] = points;
    draw(plot, 'circle', { cx, cy, r: 2.4, class: className, fill: 'none' });
    return;
  }
  if (points.length > 1) {
    draw(plot, 'polyline', {
      points: points.map((point) => point.join(',')).join(' '), class: className,
      fill: 'none', 'stroke-width': 2, 'stroke-linejoin': 'round',
    });
  }
}

function renderTimeline() {
  const { width, height } = resetPlot(timeline);
  const frames = selectedCamera().frames;
  const left = 32;
  const right = width - 18;
  const top = 18;
  const bottom = height - 39;
  const maxCount = Math.max(1, ...frames.flatMap(({ valid, missing }) => [valid ?? 0, missing ?? 0]));
  const x = (position) => left + (right - left) * position / Math.max(1, frames.length - 1);
  const y = (count) => bottom - (bottom - top) * count / maxCount;
  chartWidth = { left, right };

  const step = Math.max(1, Math.ceil(maxCount / 4));
  for (let count = 0; count <= maxCount; count += step) {
    line(timeline, left, y(count), right, y(count), count === 0 ? 'axis' : 'grid');
    draw(timeline, 'text', { x: left - 8, y: y(count) + 4, 'text-anchor': 'end' }, count);
  }

  const labelIntervals = width < 520 ? 4 : 6;
  const ticks = new Set(Array.from({ length: labelIntervals + 1 }, (_, i) =>
    Math.round(i * (frames.length - 1) / labelIntervals)));
  for (const index of ticks) {
    line(timeline, x(index), top, x(index), bottom, 'grid');
    draw(timeline, 'text', { x: x(index), y: bottom + 17, 'text-anchor': 'middle' }, frames[index].index);
  }
  draw(timeline, 'text', { x: right, y: height - 6, 'text-anchor': 'end' }, 'Khung hình');

  for (const series of ['valid', 'missing']) {
    let segment = [];
    for (const [position, frame] of frames.entries()) {
      if (frame[series] === null || (position > 0 && frame.index !== frames[position - 1].index + 1)) {
        polyline(timeline, segment, series);
        segment = [];
      }
      if (Number.isFinite(frame[series])) segment.push([x(position), y(frame[series])]);
    }
    polyline(timeline, segment, series);
  }

  const position = Number(frameInput.value);
  const frame = selectedFrame();
  line(timeline, x(position), top, x(position), bottom, 'cursor');
  for (const series of ['valid', 'missing']) {
    if (Number.isFinite(frame[series])) {
      draw(timeline, 'circle', { cx: x(position), cy: y(frame[series]), r: 4, class: series, fill: 'var(--plot)', 'stroke-width': 2 });
    }
  }
}

function renderFrame() {
  const frame = selectedFrame();
  const label = frame.seconds === null
    ? `Khung ${frame.index} · Chưa có mốc thời gian nguồn`
    : `Khung ${frame.index} · ${number.format(frame.seconds)} giây`;
  frameInput.setAttribute('aria-valuetext', label);
  element('frame-label').textContent = label;
  const present = frame.valid !== null;
  const status = element('frame-status');
  status.classList.toggle('warning', !present);
  status.textContent = present ? 'Có bản ghi quan sát.' : 'Thiếu bằng chứng tại khung hình này.';
  element('counts').hidden = !present;
  if (present) {
    element('valid-count').textContent = frame.valid;
    element('missing-count').textContent = frame.missing;
    element('terminated-count').textContent = frame.terminated;
  }
  renderTimeline();
}

function renderJourney() {
  const { width, height } = resetPlot(journey);
  const paths = overview.paths.filter(({ camera }) => camera === selectedCamera().camera);
  const segments = paths.flatMap((path) => path.segments).filter((segment) => segment.length);
  const points = segments.flat();
  const caption = element('path-caption');
  if (points.length === 0) {
    draw(journey, 'text', { x: width / 2, y: height / 2, 'text-anchor': 'middle' }, 'Chưa có quỹ đạo quan sát được');
    caption.textContent = 'Camera này chưa có đoạn đường đi với vị trí đã lưu.';
    return;
  }

  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const xMin = Math.floor(Math.min(...xs) - .25);
  const xMax = Math.ceil(Math.max(...xs) + .25);
  const yMin = Math.floor(Math.min(...ys) - .25);
  const yMax = Math.ceil(Math.max(...ys) + .25);
  const scale = Math.min((width - 74) / (xMax - xMin), (height - 53) / (yMax - yMin));
  const x = (value) => width / 2 + (value - (xMin + xMax) / 2) * scale;
  const y = (value) => (height - 18) / 2 - (value - (yMin + yMax) / 2) * scale;
  const step = Math.max(1, Math.ceil(24 / scale));

  for (let value = xMin; value <= xMax; value += step) {
    line(journey, x(value), y(yMin), x(value), y(yMax), 'grid');
    draw(journey, 'text', { x: x(value), y: y(yMin) + 17, 'text-anchor': 'middle' }, value);
  }
  for (let value = yMin; value <= yMax; value += step) {
    line(journey, x(xMin), y(value), x(xMax), y(value), 'grid');
    draw(journey, 'text', { x: x(xMin) - 7, y: y(value) + 4, 'text-anchor': 'end' }, value);
  }
  draw(journey, 'text', { x: width - 12, y: height - 8, 'text-anchor': 'end' }, 'x / y (m)');
  for (const segment of segments) {
    polyline(journey, segment.map(([px, py]) => [x(px), y(py)]), 'valid');
  }
  caption.textContent = `${segments.length} đoạn quan sát · Lưới tọa độ theo mét.`;
}

function renderCamera() {
  const frames = selectedCamera().frames;
  frameInput.max = frames.length - 1;
  const firstObserved = frames.findIndex((frame) => frame.valid !== null);
  frameInput.value = Math.max(0, firstObserved);
  frameInput.disabled = frames.length < 2;
  renderFrame();
  renderJourney();
}

function renderLimits() {
  const { zones, unique, simultaneous } = overview.availability;
  const list = element('limits');
  const rows = [
    ['Lượt vào, thời gian lưu tại khu vực', zones, 'Chưa có ranh giới khu vực được xác thực cho cửa hàng này.'],
    ['Số khách riêng biệt', unique, 'Thiếu bằng chứng độc lập để xác nhận số khách riêng biệt.'],
    ['Số khách đồng thời toàn cửa hàng', simultaneous, 'Đồng bộ thời gian vật lý giữa các camera chưa được xác minh.'],
  ];
  list.replaceChildren();
  for (const [title, status, reason] of rows) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    term.textContent = title;
    const description = document.createElement('dd');
    description.textContent = reason;
    if (typeof status === 'string') description.title = status;
    row.append(term, description);
    list.append(row);
  }
}

async function loadOverview() {
  const loadPanel = element('load-panel');
  const loadStatus = element('load-status');
  const retry = element('retry');
  loadPanel.hidden = false;
  retry.hidden = true;
  loadStatus.textContent = 'Đang tải dữ liệu đã lưu…';
  try {
    const response = await fetch('/overview.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    overview = await response.json();
    if (overview.cameras.length === 0 || overview.cameras.some(({ frames }) => frames.length === 0)) {
      throw new Error('Không có camera hoặc khung hình');
    }
    cameraSelect.replaceChildren(...overview.cameras.map(({ camera, sensor }, index) =>
      new Option(`${camera} · ${sensor}`, index)));
    element('context').textContent = `${overview.site} / ${overview.scenario} · Dự đoán trên dữ liệu thực đã lưu`;
    const { mode, classification, timebase, reportSha256 } = overview.source;
    element('provenance').textContent = `Nguồn quan sát ${mode} · ${classification} · Perceive (CC BY-NC 4.0)`;
    element('timebase').textContent = `Mỗi tick nguồn tương ứng ${timebase.numerator}/${timebase.denominator} giây. Đồng bộ vật lý chưa được xác minh.`;
    element('checksum').textContent = `SHA-256 của báo cáo nguồn ${reportSha256}`;
    renderLimits();
    element('camera-control').hidden = false;
    element('overview').hidden = false;
    renderCamera();
    loadPanel.hidden = true;
  } catch {
    element('camera-control').hidden = true;
    element('overview').hidden = true;
    loadStatus.textContent = 'Không tải được dữ liệu tổng quan. Hãy kiểm tra máy chủ cục bộ rồi thử lại.';
    retry.hidden = false;
  }
}

cameraSelect.addEventListener('change', renderCamera);
frameInput.addEventListener('input', renderFrame);
timeline.addEventListener('click', (event) => {
  const { left, right } = chartWidth;
  const pointer = event.clientX - timeline.getBoundingClientRect().left;
  const ratio = Math.min(1, Math.max(0, (pointer - left) / (right - left)));
  frameInput.value = Math.round(ratio * (selectedCamera().frames.length - 1));
  renderFrame();
  frameInput.focus({ preventScroll: true });
});
element('retry').addEventListener('click', loadOverview);
window.addEventListener('resize', () => {
  if (!element('overview').hidden) {
    renderTimeline();
    renderJourney();
  }
});

loadOverview();

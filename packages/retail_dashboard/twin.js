'use strict';

const byId = (id) => document.getElementById(id);
const map = byId('twin-map');
const cameraSelect = byId('camera-select');
const trackSelect = byId('track-select');
const seek = byId('seek');
const playbackRate = byId('playback-rate');
const formatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });
const fmt = (value) => formatter.format(value);
const view = { oblique: false, angle: -.46, zoom: 1, x: 0, y: 0 };
const colors = { camera: '#fec682', track: '#8be5bb', muted: '#82a59a', selected: '#e1fce9' };
let data;
let cameraViews;
let cursor = 0;
let running = false;
let timer;
let drag;

function element(parent, tag, content = '') {
  const child = document.createElement(tag);
  child.textContent = content;
  parent.append(child);
  return child;
}

function svg(parent, tag, props, content) {
  const child = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(props)) child.setAttribute(name, value);
  if (content !== undefined) child.textContent = content;
  parent.append(child);
  return child;
}

const seconds = (ticks) => ticks * data.timeline.timebase.numerator / data.timeline.timebase.denominator;
const frameIndex = () => data.timeline.frames[cursor].index;

function placeOnMap(width, height) {
  const [xmin, ymin, xmax, ymax] = data.bounds;
  const centerX = (xmin + xmax) / 2;
  const centerY = (ymin + ymax) / 2;
  const cosine = view.oblique ? Math.cos(view.angle) : 1;
  const sine = view.oblique ? Math.sin(view.angle) : 0;
  const tilt = view.oblique ? .65 : 1;
  const raw = ([x, y]) => [cosine * (x - centerX) - sine * (y - centerY),
    -tilt * (sine * (x - centerX) + cosine * (y - centerY))];
  const [a, b] = raw([xmin, ymin]);
  const [c, d] = raw([xmin, ymax]);
  const scale = view.zoom * Math.min((width - 65) / (2 * Math.max(Math.abs(a), Math.abs(c))),
    (height - 55) / (2 * Math.max(Math.abs(b), Math.abs(d))));
  return (point) => {
    const [x, y] = raw(point);
    return [width / 2 + x * scale + view.x, height / 2 + y * scale + view.y];
  };
}

function observed(point) {
  return point.state === 'OBSERVED' && point.position !== null;
}

function trackSegments(points, lastFrame) {
  const segments = [];
  let current = [];
  let prior;
  for (const point of points) {
    if (point.frame > lastFrame) break;
    if (!observed(point) || (prior && (point.frame !== prior.frame + 1 || point.segment !== prior.segment))) {
      if (current.length) segments.push(current);
      current = [];
    }
    if (observed(point)) current.push(point.position);
    prior = point;
  }
  if (current.length) segments.push(current);
  return segments;
}

function drawTrack(track, place, index) {
  const active = trackSelect.value === track.id;
  const focus = track.cameraId === cameraSelect.value;
  const color = active ? colors.selected : focus ? colors.track : colors.muted;
  const segments = trackSegments(track.points, index);
  for (const segment of segments.filter((points) => points.length > 1)) {
    svg(map, 'polyline', { points: segment.map((point) => place(point).join(',')).join(' '),
      fill: 'none', stroke: color, 'stroke-width': active ? 3.5 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-track': track.id, 'data-track-id': track.id });
  }
  const point = track.points.find((point) => point.frame === index);
  if (!point || !observed(point)) return;
  const [cx, cy] = place(point.position);
  svg(map, 'circle', { cx, cy, r: active ? 6 : 4.5, fill: color, stroke: '#152a26', 'stroke-width': 1.5, 'data-track': track.id, 'data-track-id': track.id, 'data-current-point': '' });
  svg(map, 'text', { x: cx + 8, y: cy - 6, class: 'camera-label', 'pointer-events': 'none' }, track.id);
}

function renderMap() {
  if (!data) return;
  const { clientWidth: width, clientHeight: height } = map;
  if (!width || !height) return;
  const place = placeOnMap(width, height);
  const [xmin, ymin, xmax, ymax] = data.bounds;
  const outline = [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]];
  map.setAttribute('viewBox', `0 0 ${width} ${height}`);
  map.dataset.view = view.oblique ? 'oblique' : 'top';
  map.dataset.frameIndex = frameIndex();
  map.replaceChildren();
  svg(map, 'polygon', { points: outline.map((point) => place(point).join(',')).join(' '),
    fill: '#1a352d', stroke: '#77978a', 'stroke-width': 1.2, 'data-coordinate-extent': '' });

  const camera = data.heatmap.cameras.find(({ id }) => id === cameraSelect.value);
  const legend = byId('heat-legend');
  const heatOn = byId('heat-toggle').checked;
  legend.hidden = !heatOn;
  if (heatOn) {
    const cells = camera?.cells ?? [];
    const max = Math.max(0, ...cells.map(({ seconds }) => seconds));
    const size = data.heatmap.cellSize;
    for (const cell of cells) {
      if (!cell.seconds) continue;
      const { x, y } = cell;
      const vertices = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
      const square = svg(map, 'polygon', { points: vertices.map((point) => place(point).join(',')).join(' '),
        fill: '#efae71', opacity: .23 + .72 * Math.sqrt(cell.seconds / max), 'data-heat-cell': '' });
      svg(square, 'title', {}, `${fmt(cell.seconds)} quỹ đạo·giây`);
    }
    legend.textContent = cells.length
      ? `${cameraSelect.value} · Tích lũy toàn cửa sổ theo một camera · 0–${fmt(max)} quỹ đạo·giây/ô ${size} m.`
      : `${cameraSelect.value} · Chưa có khoảng quỹ đạo đủ điều kiện để tính lớp nhiệt.`;
  }

  const gridLine = (from, to) => {
    const [[x1, y1], [x2, y2]] = [place(from), place(to)];
    svg(map, 'line', { x1, y1, x2, y2, class: 'grid-line' });
  };
  for (let x = Math.ceil(xmin); x <= xmax; x += 1) {
    gridLine([x, ymin], [x, ymax]);
    const [px, py] = place([x, ymin]);
    svg(map, 'text', { x: px, y: py + 15, 'text-anchor': 'middle', class: 'meter-label' }, x);
  }
  for (let y = Math.ceil(ymin); y <= ymax; y += 1) {
    gridLine([xmin, y], [xmax, y]);
    const [px, py] = place([xmin, y]);
    svg(map, 'text', { x: px - 7, y: py + 3, 'text-anchor': 'end', class: 'meter-label' }, y);
  }
  svg(map, 'text', { x: width - 12, y: height - 11, 'text-anchor': 'end', class: 'meter-label' }, 'X / Y · m');

  for (const track of data.tracks) if (track.id !== trackSelect.value) drawTrack(track, place, frameIndex());
  const selected = data.tracks.find(({ id }) => id === trackSelect.value);
  if (selected) drawTrack(selected, place, frameIndex());
  for (const [i, item] of data.cameras.entries()) {
    const [x, y] = place(item.position);
    const lift = view.oblique ? item.position[2] * 9 * view.zoom : 0;
    if (view.oblique) svg(map, 'line', { x1: x, y1: y, x2: x, y2: y - lift, stroke: colors.camera, 'stroke-dasharray': '4 3' });
    svg(map, 'rect', { x: x - 5, y: y - lift - 5, width: 10, height: 10, rx: 2,
      fill: colors.camera, stroke: item.id === cameraSelect.value ? '#fff1d7' : '#152a26', 'stroke-width': 2.5, 'data-camera': item.id, 'data-camera-id': item.id });
    svg(map, 'text', { x: x + 9, y: y - lift + 4, class: 'camera-label', 'pointer-events': 'none' }, `C${i + 1}`);
  }
}

function createFeeds() {
  const feeds = byId('camera-feeds');
  feeds.replaceChildren();
  return data.cameras.map((camera, i) => {
    const card = element(feeds, 'article');
    card.dataset.cameraId = camera.id;
    const button = element(card, 'button', `C${i + 1} · ${camera.id}`);
    button.className = 'camera-title';
    button.type = 'button';
    button.dataset.cameraFeed = camera.id;
    element(button, 'span', camera.sensor);
    button.addEventListener('click', () => selectCamera(camera.id));
    const viewport = element(card, 'div');
    viewport.className = 'camera-image';
    viewport.style.aspectRatio = `${camera.width} / ${camera.height}`;
    const image = element(viewport, 'img');
    const overlay = svg(viewport, 'svg', { viewBox: `0 0 ${camera.width} ${camera.height}`, 'aria-hidden': 'true' });
    const note = element(viewport, 'span');
    note.className = 'footage-status';
    overlay.addEventListener('click', (event) => {
      const id = event.target.dataset.track;
      if (id) selectTrack(id);
    });
    return { camera, card, button, image, overlay, note, frame: null };
  });
}

function renderBoxes(feed, frame) {
  feed.overlay.replaceChildren();
  for (const { trackId, xyxy: [x1, y1, x2, y2] } of frame.boxes) {
    const selected = trackId && trackId === trackSelect.value;
    svg(feed.overlay, 'rect', { x: x1, y: y1, width: x2 - x1, height: y2 - y1,
      fill: 'transparent', stroke: selected ? '#fff6bd' : '#8be5bb', 'stroke-width': selected ? 6 : 3.5,
      ...(trackId ? { 'data-track': trackId, 'data-track-id': trackId } : {}) });
    if (trackId) svg(feed.overlay, 'text', { x: x1 + 4, y: Math.max(25, y1 - 5) }, trackId);
  }
}

function renderFeeds() {
  const index = frameIndex();
  for (const feed of cameraViews) {
    const { camera, button, image, note } = feed;
    feed.card.dataset.frameIndex = index;
    button.setAttribute('aria-pressed', camera.id === cameraSelect.value);
    const frame = camera.frames.find((entry) => entry.index === index);
    if (feed.frame === frame) {
      if (frame && !image.hidden) renderBoxes(feed, frame);
      continue;
    }
    feed.frame = frame;
    feed.overlay.replaceChildren();
    image.hidden = true;
    note.hidden = false;
    if (!frame?.url) {
      image.removeAttribute('src');
      note.textContent = 'Chưa có ảnh cho khung này.';
      continue;
    }
    note.textContent = 'Đang tải ảnh…';
    image.alt = `${camera.id} · Khung ${index} · Dữ liệu thật`;
    const url = new URL(frame.url, location.href).href;
    image.onload = () => {
      if (feed.frame !== frame || image.currentSrc !== url || !image.complete || !image.naturalWidth) return;
      image.hidden = false;
      renderBoxes(feed, frame);
      note.hidden = frame.boxes.length > 0;
      if (!note.hidden) note.textContent = 'Có ảnh · Chưa có hộp dự đoán ở khung này.';
    };
    image.onerror = () => {
      if (feed.frame === frame) note.textContent = 'Không tải được ảnh đã xác minh.';
    };
    image.src = url;
  }
}

function renderSelection() {
  const track = data.tracks.find(({ id }) => id === trackSelect.value);
  const status = byId('track-status');
  if (!track) {
    status.textContent = 'Chọn quỹ đạo để xem vị trí hoặc trạng thái ở khung hiện tại.';
    return;
  }
  const point = track.points.find(({ frame }) => frame === frameIndex());
  const label = `${track.id} · ${track.cameraId} · Khung ${frameIndex()}`;
  if (!point) status.textContent = `${label} · Chưa có bản ghi quỹ đạo ở khung này.`;
  else if (observed(point)) status.textContent = `${label} · Vị trí dự đoán (${point.position.map(fmt).join('; ')}) m · Chưa xác định độ bất định.`;
  else if (point.state === 'TERMINATED') status.textContent = `${label} · Quỹ đạo kết thúc ở khung này.`;
  else status.textContent = `${label} · Thiếu vị trí ở khung này.`;
}

function renderFrame() {
  const frame = data.timeline.frames[cursor];
  const label = `Khung ${frame.index} · PTS ${fmt(seconds(frame.ticks))} giây`;
  seek.value = cursor;
  seek.setAttribute('aria-valuetext', label);
  byId('readout').textContent = label;
  byId('frame-prev').disabled = cursor === 0;
  byId('frame-next').disabled = cursor === data.timeline.frames.length - 1;
  renderMap();
  renderFeeds();
  renderSelection();
}

function selectCamera(id) {
  cameraSelect.value = id;
  renderFrame();
}

function selectTrack(id) {
  trackSelect.value = id;
  const track = data.tracks.find((item) => item.id === id);
  if (track) cameraSelect.value = track.cameraId;
  renderFrame();
}

function stopPlayback() {
  running = false;
  clearTimeout(timer);
  byId('play').textContent = 'Phát';
  byId('readout').setAttribute('aria-live', 'polite');
}

function scheduleFrame() {
  clearTimeout(timer);
  const frames = data.timeline.frames;
  if (!running || cursor >= frames.length - 1) {
    stopPlayback();
    return;
  }
  const delay = 1000 * seconds(frames[cursor + 1].ticks - frames[cursor].ticks) / Number(playbackRate.value);
  timer = setTimeout(() => {
    cursor += 1;
    renderFrame();
    scheduleFrame();
  }, Math.max(0, delay));
}

function changeFrame(index) {
  stopPlayback();
  cursor = Math.max(0, Math.min(data.timeline.frames.length - 1, index));
  renderFrame();
}

function setView(oblique) {
  view.oblique = oblique;
  byId('view-top').setAttribute('aria-pressed', !oblique);
  byId('view-oblique').setAttribute('aria-pressed', oblique);
  byId('orbit-left').disabled = !oblique;
  byId('orbit-right').disabled = !oblique;
  renderMap();
}

function pan(dx, dy) {
  view.x += dx;
  view.y += dy;
  renderMap();
}

function zoom(multiplier) {
  view.zoom = Math.max(.5, Math.min(3.5, view.zoom * multiplier));
  renderMap();
}

function orbit(angle) {
  if (!view.oblique) return;
  view.angle += angle;
  renderMap();
}

const actions = {
  'pan-left': () => pan(-24, 0), 'pan-right': () => pan(24, 0),
  'pan-up': () => pan(0, -24), 'pan-down': () => pan(0, 24),
  'zoom-in': () => zoom(1.2), 'zoom-out': () => zoom(1 / 1.2),
  'orbit-left': () => orbit(-Math.PI / 12), 'orbit-right': () => orbit(Math.PI / 12),
  'reset-view': () => { Object.assign(view, { x: 0, y: 0, zoom: 1, angle: -.46 }); renderMap(); },
};

map.addEventListener('keydown', (event) => {
  const action = { arrowleft: 'pan-left', arrowright: 'pan-right', arrowup: 'pan-up', arrowdown: 'pan-down',
    '+': 'zoom-in', '=': 'zoom-in', '-': 'zoom-out', q: 'orbit-left', e: 'orbit-right', '0': 'reset-view' }[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  actions[action]();
});
map.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, target: event.target, moved: false };
  map.setPointerCapture(event.pointerId);
});
map.addEventListener('pointermove', (event) => {
  if (drag?.pointer !== event.pointerId) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  drag.x = event.clientX;
  drag.y = event.clientY;
  map.classList.add('is-dragging');
  pan(dx, dy);
});
map.addEventListener('pointerup', (event) => {
  if (drag?.pointer !== event.pointerId) return;
  const { moved, target } = drag;
  drag = undefined;
  map.classList.remove('is-dragging');
  if (moved) return;
  if (target.dataset.camera) selectCamera(target.dataset.camera);
  if (target.dataset.track) selectTrack(target.dataset.track);
});
map.addEventListener('pointercancel', () => { drag = undefined; map.classList.remove('is-dragging'); });

for (const [id, action] of Object.entries(actions)) byId(id).addEventListener('click', action);
byId('view-top').addEventListener('click', () => setView(false));
byId('view-oblique').addEventListener('click', () => setView(true));
byId('heat-toggle').addEventListener('change', renderMap);
cameraSelect.addEventListener('change', renderFrame);
trackSelect.addEventListener('change', () => selectTrack(trackSelect.value));
seek.addEventListener('input', () => changeFrame(Number(seek.value)));
playbackRate.addEventListener('change', () => {
  if (running) scheduleFrame();
});
byId('frame-prev').addEventListener('click', () => changeFrame(cursor - 1));
byId('frame-next').addEventListener('click', () => changeFrame(cursor + 1));
byId('play').addEventListener('click', () => {
  if (running) {
    stopPlayback();
    return;
  }
  if (cursor === data.timeline.frames.length - 1) changeFrame(0);
  running = true;
  byId('play').textContent = 'Tạm dừng';
  byId('readout').setAttribute('aria-live', 'off');
  scheduleFrame();
});

async function load() {
  const status = byId('load-status');
  status.textContent = 'Đang tải bằng chứng đã xác minh…';
  byId('retry').hidden = true;
  try {
    const response = await fetch('site03.json');
    if (!response.ok) throw new Error('Không tải được Site03');
    const candidate = await response.json();
    if (candidate.schemaVersion !== 1 || candidate.status !== 'AVAILABLE' || candidate.scope?.siteId !== 'site03' ||
        candidate.scope.classification !== 'REAL_RETAIL_RESEARCH' || candidate.scope.layoutStatus !== 'NO_SITE_CAD' ||
        candidate.units !== 'metre' || candidate.timeline.syncStatus !== 'UNVERIFIED') throw new Error('Bằng chứng không khả dụng');
    data = candidate;
    byId('scope').textContent = `Perceive · ${data.scope.sessionId} · Dữ liệu thật đã xử lý quyền riêng tư`;
    cameraSelect.replaceChildren(...data.cameras.map(({ id }, i) => new Option(`C${i + 1} · ${id}`, id)));
    trackSelect.replaceChildren(new Option('Tất cả quỹ đạo', ''), ...data.tracks.map(({ id, cameraId }) => new Option(`${id} · ${cameraId}`, id)));
    cameraViews = createFeeds();
    seek.max = data.timeline.frames.length - 1;
    const legend = byId('map-legend');
    legend.replaceChildren();
    for (const label of ['Vị trí camera', 'Quỹ đạo camera đã chọn', 'Quỹ đạo camera còn lại']) element(legend, 'span', label).className = 'map-key';
    byId('evidence').textContent = `${data.evidence.acceptedLinks} liên kết liên camera được chấp nhận · ${data.evidence.ambiguousCandidates} ứng viên chưa phân định · Chưa đánh giá độ chính xác khoa học.`;
    byId('workspace').hidden = false;
    byId('related-views').hidden = true;
    status.hidden = true;
    renderFrame();
  } catch {
    data = undefined;
    byId('workspace').hidden = true;
    status.hidden = false;
    status.textContent = 'Bằng chứng đã xác minh cho Site03 hiện chưa khả dụng.';
    byId('retry').hidden = false;
    byId('related-views').hidden = false;
  }
}

byId('retry').addEventListener('click', load);
new ResizeObserver(renderMap).observe(map);
void load();

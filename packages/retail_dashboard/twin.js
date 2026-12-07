'use strict';

const byId = (id) => document.getElementById(id);
const map = byId('twin-map');
const parameters = new URLSearchParams(location.search);
const citic = parameters.get('dataset') === 'citic';
const datasetLabel = citic ? 'CITIC' : 'Site03';
byId(citic ? 'source-citic' : 'source-site03').setAttribute('aria-current', 'page');
if (citic) {
  document.body.dataset.source = 'citic';
  document.title = 'SmartStore · Không gian CITIC';
  byId('page-title').textContent = 'Không gian CITIC';
  byId('scope').textContent = 'Capture 3 · Sảnh HA · Trung tâm nghiên cứu';
  byId('source-badge').textContent = 'Dữ liệu thật · Môi trường phi bán lẻ';
  byId('map-title').textContent = 'Mặt bằng gốc của sảnh HA';
  byId('map-description').textContent = 'Mặt bằng do nhà phát hành cung cấp · 25 px/m · Trục X sang phải, trục Y hướng xuống.';
  byId('map-help').textContent = 'Kéo hoặc dùng phím mũi tên để dịch mặt bằng. Dùng +/− để thu phóng.';
  byId('view-oblique').hidden = true;
  byId('orbit-left').hidden = true;
  byId('orbit-right').hidden = true;
  byId('site03-replay').hidden = true;
  byId('synchronization').textContent = 'Canh theo thời gian video do nhà phát hành chuẩn hóa · Đồng bộ vật lý chưa xác minh.';
  byId('camera-description').textContent = 'Khung hình từ HallSeg và HallWide, cùng phiên thu.';
  map.setAttribute('aria-label', 'Mặt bằng CITIC, vùng quan sát do nhà phát hành khai báo và quỹ đạo dự đoán');
}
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
const frameSeconds = (frame) => Number.isFinite(frame.seconds) ? frame.seconds : seconds(frame.ticks);
const point2 = (point) => Array.isArray(point) && point.length >= 2 && point.slice(0, 2).every(Number.isFinite);
const points = (polygon, place) => polygon.map((point) => place(point).join(',')).join(' ');
function citicMediaUrl(url) {
  if (typeof url !== 'string') return undefined;
  const asset = new URL(url, location.href);
  return asset.origin === location.origin && asset.pathname.startsWith('/twin/citic-media/') && !asset.search && !asset.hash ? asset.href : undefined;
}

function placeOnMap(width, height) {
  const [xmin, ymin, xmax, ymax] = data.bounds;
  const centerX = (xmin + xmax) / 2;
  const centerY = (ymin + ymax) / 2;
  const cosine = view.oblique ? Math.cos(view.angle) : 1;
  const sine = view.oblique ? Math.sin(view.angle) : 0;
  const tilt = view.oblique ? .65 : 1;
  const raw = ([x, y]) => [cosine * (x - centerX) - sine * (y - centerY),
    (citic ? 1 : -1) * tilt * (sine * (x - centerX) + cosine * (y - centerY))];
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
  const color = citic ? (active ? '#803516' : focus ? '#185e3b' : '#596278') : active ? colors.selected : focus ? colors.track : colors.muted;
  const segments = trackSegments(track.points, index);
  for (const segment of segments.filter((points) => points.length > 1)) {
    svg(map, 'polyline', { points: segment.map((point) => place(point).join(',')).join(' '),
      fill: 'none', stroke: color, 'stroke-width': active ? 3.5 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-track': track.id, 'data-track-id': track.id });
  }
  const point = track.points.find((point) => point.frame === index);
  if (!point || !observed(point)) return;
  const [cx, cy] = place(point.position);
  svg(map, 'circle', { cx, cy, r: active ? 6 : 4.5, fill: color, stroke: '#152a26', 'stroke-width': 1.5, 'data-track': track.id, 'data-track-id': track.id, 'data-current-point': '' });
  const labelWidth = track.id.length * 8 + 12;
  const labelLeft = citic && cx + labelWidth > map.clientWidth;
  if (!citic || (cx >= 0 && cx <= map.clientWidth && cy >= 0 && cy <= map.clientHeight &&
      (!labelLeft || cx >= labelWidth))) {
    svg(map, 'text', { x: cx + (labelLeft ? -8 : 8), y: citic ? Math.max(14, cy - 6) : cy - 6,
      'text-anchor': labelLeft ? 'end' : 'start', class: 'camera-label', 'pointer-events': 'none' }, track.id);
  }
}

function drawPublisherMap(place, outline) {
  const [left,top] = place(outline[0]);
  const [right,bottom] = place(outline[2]);
  const raster = svg(map, 'image', { x:left,y:top,width:right-left,height:bottom-top,href:citicMediaUrl(data.map.imageUrl),
    preserveAspectRatio:'none','data-publisher-map':'','pointer-events':'none' });
  raster.addEventListener('error', () => {
    byId('map-description').textContent = 'Chưa tải được ảnh mặt bằng. Đang hiển thị các hình chữ nhật phòng từ dữ liệu nhà phát hành.';
  }, { once:true });
  for(const room of data.map.rooms) {
    if(!Array.isArray(room.polygon)||room.polygon.length<3||!room.polygon.every(point2))continue;
    svg(map, 'polygon', {points:points(room.polygon,place),class:room.id==='HA'?'room-outline is-study-room':'room-outline','data-room-id':room.id});
    const count=room.polygon.length;
    const middle=room.polygon.reduce(([x,y],point)=>[x+point[0]/count,y+point[1]/count],[0,0]);
    const [px,py]=place(middle);
    svg(map, 'text', {x:px,y:py,'text-anchor':'middle',class:'room-label'},room.label??room.id);
    for(const door of (room.doors??[]).filter(point2)){
      const [cx,cy]=place(door);
      svg(map,'circle',{cx,cy,r:3,class:'door-point'});
    }
  }
  const camera=data.cameras.find(item=>item.id===cameraSelect.value);
  const coverage=camera?.coveragePolygon??camera?.coverage;
  if(Array.isArray(coverage)&&coverage.length>=3&&coverage.every(point2)){
    const shape=svg(map,'polygon',{points:points(coverage,place),class:'source-coverage','data-coverage-camera':camera.id});
    svg(shape,'title',{},'Vùng quan sát do nhà phát hành khai báo · '+camera.id);
  }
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
    fill: citic ? '#eef5ee' : '#1a352d', stroke: '#77978a', 'stroke-width': 1.2, 'data-coordinate-extent': '' });

  if (citic) drawPublisherMap(place, outline);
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
  if (!citic) for (let x = Math.ceil(xmin); x <= xmax; x += 1) {
    gridLine([x, ymin], [x, ymax]);
    const [px, py] = place([x, ymin]);
    svg(map, 'text', { x: px, y: py + 15, 'text-anchor': 'middle', class: 'meter-label' }, x);
  }
  if (!citic) for (let y = Math.ceil(ymin); y <= ymax; y += 1) {
    gridLine([xmin, y], [xmax, y]);
    const [px, py] = place([xmin, y]);
    svg(map, 'text', { x: px - 7, y: py + 3, 'text-anchor': 'end', class: 'meter-label' }, y);
  }
  svg(map, 'text', { x: width - 12, y: height - 11, 'text-anchor': 'end', class: 'meter-label' }, citic ? 'X → / Y ↓ · m' : 'X / Y · m');

  for (const track of data.tracks) if (track.id !== trackSelect.value && (!citic || track.cameraId === cameraSelect.value)) drawTrack(track, place, frameIndex());
  const selected = data.tracks.find(({ id }) => id === trackSelect.value);
  if (selected && (!citic || selected.cameraId === cameraSelect.value)) drawTrack(selected, place, frameIndex());
  for (const [i, item] of data.cameras.entries()) {
    const [x, y] = place(item.position);
    const lift = view.oblique ? item.position[2] * 9 * view.zoom : 0;
    if (view.oblique) svg(map, 'line', { x1: x, y1: y, x2: x, y2: y - lift, stroke: colors.camera, 'stroke-dasharray': '4 3' });
    svg(map, 'rect', { x: x - 5, y: y - lift - 5, width: 10, height: 10, rx: 2,
      fill: colors.camera, stroke: item.id === cameraSelect.value ? '#fff1d7' : '#152a26', 'stroke-width': 2.5, 'data-camera': item.id, 'data-camera-id': item.id });
    const labelLeft = citic && x > width-90;
    svg(map, 'text', { x: x + (labelLeft ? -9 : 9), y: y - lift + 4, 'text-anchor': labelLeft ? 'end' : 'start', class: 'camera-label', 'pointer-events': 'none' }, citic ? item.id : `C${i + 1}`);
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
    const url = citic ? citicMediaUrl(frame.url) : new URL(frame.url, location.href).href;
    if (!url) {
      image.removeAttribute('src');
      note.textContent = 'Đường dẫn không thuộc bằng chứng phát lại CITIC.';
      continue;
    }
    image.onload = () => {
      if (feed.frame !== frame || image.currentSrc !== url || !image.complete || !image.naturalWidth) return;
      const display = frame.displayImage;
      if (citic && (!display || display.sourceWidth !== camera.width || display.sourceHeight !== camera.height ||
          image.naturalWidth !== display.width || image.naturalHeight !== display.height ||
          display.width / camera.width !== display.height / camera.height)) {
        note.textContent = 'Kích thước ảnh chưa khớp với hiệu chuẩn CITIC.';
        return;
      }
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

function renderCameraFacts() {
  const camera = data.cameras.find(item=>item.id===cameraSelect.value);
  if(!camera)return;
  const stats = data.analytics?.cameras.find(item=>item.id===camera.id);
  const fields = byId('camera-facts');
  fields.replaceChildren();
  byId('camera-observation-title').textContent = 'Quan sát theo camera · '+camera.id;
  const kind = camera.calibrationKind === 'IMAGE_TO_MAP_HOMOGRAPHY' ? 'Phép chiếu ảnh → mặt bằng' : 'Mô hình pinhole chiếu lên z=0';
  const observedNow = stats?.occupancy.find(row=>row.frame===frameIndex())?.count;
  const counts = [
    ['Quỹ đạo có vị trí tại khung',observedNow===undefined?'Chưa có':fmt(observedNow)],
    ['Quỹ đạo cục bộ cả đoạn',stats?fmt(stats.localTrackCount):'Chưa có'],
    ['Định vị trên mặt bằng',stats?fmt(stats.localizedTrackCount)+' quỹ đạo':'Chưa có'],
    ['Cao nhất trong đoạn',stats?fmt(stats.peakOccupancy)+' quỹ đạo':'Chưa có'],
  ];
  for(const [key,value] of [...counts,['Hiệu chuẩn nguồn',kind],['Vị trí camera công bố',camera.position.map(fmt).join('; ')+' m']]){
    const group=element(fields,'div'); element(group,'dt',key); element(group,'dd',value);
  }
  const totals=new Map();
  const roomIds=new Set(data.map.rooms.map(room=>room.id));
  for(const visit of stats?.zoneVisits??[]){
    if(roomIds.has(visit.zoneId)&&Number.isFinite(visit.observedSeconds)&&visit.observedSeconds>0){
      totals.set(visit.zoneId,(totals.get(visit.zoneId)??0)+visit.observedSeconds);
    }
  }
  const detail=byId('camera-dwell');
  const dwell=[...totals].map(([room,value])=>room+' '+fmt(value)+' quỹ đạo·giây').join(' · ');
  detail.textContent=(dwell?'Tích lũy các khoảng quan sát liên tiếp trong phòng: '+dwell+'. ':'')+
    'Các số liệu thuộc từng camera, chưa khử trùng giữa camera.';
  if (Number.isFinite(camera.sourceToOpticalCenterDistanceMetres)) {
    detail.textContent+=' Vị trí công bố và tâm quang học suy ra khác nhau; phép chiếu dùng ma trận nguồn.';
  }
}

function renderSelection() {
  if (citic) renderCameraFacts();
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
  const label = `Khung ${frame.index} · PTS ${fmt(frameSeconds(frame))} giây`;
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
  if (citic && trackSelect.value && !data.tracks.some(track=>track.id===trackSelect.value && track.cameraId===id)) trackSelect.value='';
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
  const delay = 1000 * (frameSeconds(frames[cursor + 1]) - frameSeconds(frames[cursor])) / Number(playbackRate.value);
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
  if (citic && oblique) return;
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
cameraSelect.addEventListener('change', () => selectCamera(cameraSelect.value));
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
    const response = await fetch(citic ? 'citic.json' : 'site03.json');
    if (!response.ok) throw new Error('Không tải được '+datasetLabel);
    const candidate = await response.json();
    const common = [1,'1.0.0'].includes(candidate.schemaVersion) && candidate.status==='AVAILABLE' &&
      candidate.units==='metre' && Array.isArray(candidate.timeline?.frames) && candidate.timeline.frames.length>0 &&
      Array.isArray(candidate.tracks) && Array.isArray(candidate.cameras) && candidate.cameras.length===2 &&
      Array.isArray(candidate.heatmap?.cameras);
    const sourceOK = citic ? candidate.sourceKind==='CITIC_CAPTURE3' && candidate.scope?.siteId==='CITIC' &&
      candidate.scope.sceneId==='HA' && candidate.scope.sessionId==='capture3' && candidate.scope.classification==='REAL_NON_RETAIL_RESEARCH' &&
      candidate.scope.layoutStatus==='PUBLISHER_SAME_SITE_FLOORPLAN' && candidate.map?.normalYAxis===false &&
      candidate.map.pixelsPerMetre===25 && candidate.map.imageWidth===765 && candidate.map.imageHeight===405 &&
      Array.isArray(candidate.bounds) && candidate.bounds.join(',')==='0,0,30.6,16.2' &&
      Array.isArray(candidate.map.rooms) && citicMediaUrl(candidate.map.imageUrl) &&
      ['UNVERIFIED','PUBLISHER_NORMALIZED_UNVERIFIED'].includes(candidate.timeline?.syncStatus??candidate.timeline?.synchronization) :
      candidate.schemaVersion===1 && candidate.scope?.siteId==='site03' && candidate.scope.classification==='REAL_RETAIL_RESEARCH' &&
      candidate.scope.layoutStatus==='NO_SITE_CAD' && candidate.timeline?.syncStatus==='UNVERIFIED';
    if (!common || !sourceOK) throw new Error('Bằng chứng không khả dụng');
    data = candidate;
    if (citic) {
      data.cameras = candidate.cameras.map(camera=>({...camera,width:camera.width??camera.imageWidth,
        height:camera.height??camera.imageHeight,sensor:camera.sensor??camera.sensorId??'mono0'}));
      const dimensions={HallSeg:[720,576],HallWide:[1280,720]};
      if (new Set(data.cameras.map(camera=>camera.id)).size!==2 ||
        !data.cameras.every(camera=>Object.hasOwn(dimensions,camera.id)&&dimensions[camera.id][0]===camera.width&&
          dimensions[camera.id][1]===camera.height&&point2(camera.position)&&Array.isArray(camera.frames))) throw new Error('Camera CITIC không phù hợp');
      byId('camera-observations').hidden = false;
    } else byId('scope').textContent = `Perceive · ${data.scope.sessionId} · Dữ liệu thật đã xử lý quyền riêng tư`;
    cameraSelect.replaceChildren(...data.cameras.map(({ id }, i) => new Option(`C${i + 1} · ${id}`, id)));
    trackSelect.replaceChildren(new Option('Tất cả quỹ đạo', ''), ...data.tracks.map(({ id, cameraId }) => new Option(`${id} · ${cameraId}`, id)));
    cameraViews = createFeeds();
    seek.max = data.timeline.frames.length - 1;
    const legend = byId('map-legend');
    legend.replaceChildren();
    for (const label of ['Vị trí camera', 'Quỹ đạo camera đã chọn', 'Quỹ đạo camera còn lại']) element(legend, 'span', label).className = 'map-key';
    if (citic) {
      element(legend,'span','Vùng quan sát công bố').className='map-key coverage';
      byId('evidence').textContent = 'GTEC-UDC · CC BY-NC-SA 4.0. Mặt bằng và vùng quan sát từ nhà phát hành; vị trí dự đoán trên z=0. Đồng bộ vật lý chưa xác minh. Độ chính xác định vị và liên kết liên camera chưa đánh giá.';
    } else byId('evidence').textContent = `${data.evidence.acceptedLinks} liên kết liên camera được chấp nhận · ${data.evidence.ambiguousCandidates} ứng viên chưa phân định · Chưa đánh giá độ chính xác khoa học.`;
    byId('workspace').hidden = false;
    byId('related-views').hidden = true;
    status.hidden = true;
    renderFrame();
  } catch {
    data = undefined;
    byId('workspace').hidden = true;
    status.hidden = false;
    status.textContent = 'Bằng chứng đã xác minh cho '+datasetLabel+' hiện chưa khả dụng.';
    byId('retry').hidden = false;
    byId('related-views').hidden = false;
  }
}

byId('retry').addEventListener('click', load);
new ResizeObserver(renderMap).observe(map);
void load();

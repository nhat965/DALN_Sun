import { useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { Box, Map, MousePointer2, Plus, Redo2, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { Button } from '../ui/primitives';
import { SemanticScene, type MapProps } from './SemanticMap';
import { heatColor } from './sceneMaterials';
import type { Point } from './semanticTwinData';
import type { StudioDesignData, StudioObject } from './studioTypes';
import './studioDesign.css';

type Props = {
  design: StudioDesignData; onChange: (design: StudioDesignData) => void;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
  marks: MapProps['marks']; heat?: MapProps['heat']; diagnosticPoints?: MapProps['diagnosticPoints'];
  diagnosticLines?: MapProps['diagnosticLines']; onSelect?: (id: string) => void;
};

const catalog = [
  { kind: 'display_table', label: 'Bàn trưng bày', width: 1.4, depth: .65, height: .76 },
  { kind: 'round_table', label: 'Bàn tròn', width: .9, depth: .9, height: .74 },
  { kind: 'shelving', label: 'Kệ ô', width: 1.8, depth: .42, height: 1.8 },
  { kind: 'display_rack', label: 'Giá trưng bày', width: 1.2, depth: .4, height: 1.5 },
  { kind: 'cabinet', label: 'Tủ', width: 1.25, depth: .5, height: 1.35 },
  { kind: 'armchair', label: 'Ghế bành', width: .82, depth: .8, height: .86 },
  { kind: 'sofa', label: 'Sofa', width: 1.7, depth: .82, height: .85 },
  { kind: 'rug', label: 'Thảm', width: 1.4, depth: 2, height: 0 },
  { kind: 'door', label: 'Cửa', width: .9, depth: .09, height: 2.05 },
  { kind: 'wall', label: 'Đoạn tường', width: 2, depth: .12, height: 2.5 },
  { kind: 'checkout_counter', label: 'Quầy thanh toán', width: 1.6, depth: .62, height: 1 },
  { kind: 'obstacle', label: 'Vật cản', width: .6, depth: .6, height: .7 },
] as const;
const color: Record<string, string> = {
  floor_surface: '#dfd2bf', walkable_region: '#b9dce2', wall: '#a99e91', display_table: '#946443',
  rug: '#514d57', shelving: '#d7e9ed', armchair: '#d4c8b2', sofa: '#44676a', seating: '#44676a', door: '#2563eb',
  round_table: '#946443', display_rack: '#d7e9ed', cabinet: '#a99e91', checkout_counter: '#155f64',
};
const empty: [] = [];
const pointString = (points: Point[]) => points.map(([x, y]) => `${x},${-y}`).join(' ');
const round = (value: number) => Number(value.toFixed(5));
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function intersects(a: Point, b: Point, c: Point, d: Point) {
  const side = ([x, y]: Point, [u, v]: Point, [p, q]: Point) => (u - x) * (q - y) - (v - y) * (p - x);
  const on = (p: Point, u: Point, v: Point) => Math.abs(side(u, v, p)) < 1e-8 &&
    p.every((coordinate, i) => coordinate >= Math.min(u[i], v[i]) && coordinate <= Math.max(u[i], v[i]));
  return (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) ||
    on(a, c, d) || on(b, c, d) || on(c, a, b) || on(d, a, b);
}
type Tool = 'select' | 'floor' | 'wall' | 'place';
type Params = NonNullable<StudioObject['parametric']>;
type Drag = { id: string; pointerId: number; start: Point; origin: StudioObject; next: StudioObject };

function footprint({ kind, center: [x, y], width, depth, angleDegrees }: Params): Point[] {
  const a = angleDegrees * Math.PI / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const offsets = kind === 'round_table' ? Array.from({ length: 24 }, (_, index) =>
    [.5 * Math.cos(index * Math.PI / 12), .5 * Math.sin(index * Math.PI / 12)]) : [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]];
  return offsets.map(([u, v]) =>
    [round(x + width * u * cos - depth * v * sin), round(y + width * u * sin + depth * v * cos)]);
}

function dimensions(object: StudioObject): Params {
  if (object.parametric) return object.parametric;
  const points = object.coordinates ?? [];
  const [x0, x1] = points.length ? [Math.min(...points.map(p => p[0])), Math.max(...points.map(p => p[0]))] : [0, 0];
  const [y0, y1] = points.length ? [Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[1]))] : [0, 0];
  return { kind: 'polygon', center: [round((x0 + x1) / 2), round((y0 + y1) / 2)], width: x1 - x0, depth: y1 - y0, angleDegrees: 0 };
}

function transform(object: StudioObject, next: Params): StudioObject {
  const source = dimensions(object);
  const angle = (next.angleDegrees - source.angleDegrees) * Math.PI / 180;
  const local = source.angleDegrees * Math.PI / 180;
  const target = local + angle;
  const coords = source.kind !== 'polygon' ? footprint(next) : object.coordinates?.map(([x, y]): Point => {
    const dx = x - source.center[0], dy = y - source.center[1];
    const u = (dx * Math.cos(local) + dy * Math.sin(local)) * next.width / Math.max(.01, source.width);
    const v = (-dx * Math.sin(local) + dy * Math.cos(local)) * next.depth / Math.max(.01, source.depth);
    return [round(next.center[0] + u * Math.cos(target) - v * Math.sin(target)),
      round(next.center[1] + u * Math.sin(target) + v * Math.cos(target))];
  }) ?? null;
  return { ...object, coordinates: coords, analysisQualified: false, geometryStatus: 'MANUALLY_ANNOTATED',
    ...(next.width >= .02 && next.depth >= .02 ? { parametric: next } : {}) };
}

export function StudioDesign({ design, onChange, canUndo, canRedo, onUndo, onRedo, marks, heat, diagnosticPoints, diagnosticLines, onSelect }: Props) {
  const [selected, setSelected] = useState('');
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [snap, setSnap] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [points, setPoints] = useState<Point[]>([]);
  const [hover, setHover] = useState<Point>();
  const [drag, setDrag] = useState<Drag>();
  const gesture = useRef<Drag | undefined>(undefined);
  const [item, setItem] = useState<(typeof catalog)[number]['kind']>('display_table');
  const [showMarks, setShowMarks] = useState(true);
  const [showHeat, setShowHeat] = useState(true);
  const [notice, setNotice] = useState('');
  const object = design.objects.find(row => row.id === selected);
  const [x0, y0, x1, y1] = design.bounds;
  const width = x1 - x0, height = y1 - y0;
  const visibleObjects = drag ? design.objects.map(row => row.id === drag.id ? drag.next : row) : design.objects;
  const viewWidth = (width + .8) / zoom, viewHeight = (height + .8) / zoom;
  const worldBox = `${(x0 + x1 - viewWidth) / 2} ${(-y0 - y1 - viewHeight) / 2} ${viewWidth} ${viewHeight}`;
  const grid = .25;

  function choose(id: string) { setSelected(id); onSelect?.(id); setNotice(''); }
  function updateDrag(next?: Drag) { gesture.current = next; setDrag(next); }
  function chooseTool(next: Tool) {
    setTool(next); setPoints([]); setHover(undefined); updateDrag(); setNotice('');
    if (next !== 'select') setView('2d');
  }
  function inBounds(p: Point) { return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1; }
  function align(p: Point, edges: boolean): Point {
    if (!snap) return p.map(round) as Point;
    if (edges) {
      let closest: Point | undefined;
      for (const candidate of [...points, ...design.objects.flatMap(row => row.coordinates ?? [])]) {
        if (distance(candidate, p) <= .16 && (!closest || distance(candidate, p) < distance(closest, p))) closest = candidate;
      }
      if (closest) return closest;
    }
    return [round(Math.round(p[0] / grid) * grid), round(Math.round(p[1] / grid) * grid)];
  }
  function location(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const pixel = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return [pixel.x, -pixel.y] as Point;
  }
  function add(type: string, label: string, coordinates: Point[], heightMetres: number | null, parametric?: Params) {
    if (design.objects.length >= 500) { setNotice('Đã đạt giới hạn 500 đối tượng.'); return; }
    if (coordinates.some(point => !inBounds(point))) { setNotice('Đối tượng nằm ngoài phạm vi thiết kế.'); return; }
    let serial = 1;
    while (design.objects.some(row => row.id === 'studio-' + serial)) serial++;
    const id = 'studio-' + serial;
    onChange({ ...design, objects: [...design.objects, { id, type, label, coordinates, heightMetres, parametric,
      geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: false, provenance: 'synthetic',
      intendedUse: 'STUDIO_DESIGN_ONLY', method: 'STUDIO_AUTHORING' }] });
    chooseTool('select');
    choose(id);
  }
  function place(center: Point) {
    const entry = catalog.find(row => row.kind === item)!;
    const data: Params = { kind: entry.kind, center, width: entry.width, depth: entry.depth, angleDegrees: 0 };
    add(entry.kind, entry.label, footprint(data), entry.height, data);
  }
  function closeFloor() {
    if (points.length < 3) return;
    const area = points.reduce((sum, [x, y], index) => {
      const [u, v] = points[(index + 1) % points.length];
      return sum + x * v - y * u;
    }, 0);
    if (points.some((point, index) => points.slice(index + 2).some((other, offset) => {
      const otherIndex = index + 2 + offset;
      return !(index === 0 && otherIndex === points.length - 1) &&
        intersects(point, points[index + 1], other, points[(otherIndex + 1) % points.length]);
    }))) { setNotice('Các cạnh sàn đang cắt nhau. Hãy chỉnh thứ tự các đỉnh.'); return; }
    if (Math.abs(area) <= .001) { setNotice('Chọn các đỉnh tạo thành một vùng sàn có diện tích.'); return; }
    add('floor_surface', 'Mặt sàn thiết kế', points, null);
  }
  function replace(next: StudioObject) {
    if (next.coordinates?.some(point => !inBounds(point))) { setNotice('Đối tượng nằm ngoài phạm vi thiết kế.'); return; }
    onChange({ ...design, objects: design.objects.map(row => row.id === next.id ? next : row) });
    setNotice('');
  }
  function remove() {
    if (!object) return;
    onChange({ ...design, objects: design.objects.filter(row => row.id !== object.id) });
    choose('');
  }
  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    const raw = location(event);
    if (!raw || event.button !== 0 || !event.isPrimary) return;
    const point = align(raw, tool !== 'select');
    if (tool === 'select') {
      const match = (event.target as Element).closest('[data-studio-object]');
      const hit = design.objects.find(row => row.id === match?.getAttribute('data-studio-object'));
      choose(hit?.id ?? '');
      if (hit?.coordinates) {
        event.currentTarget.setPointerCapture(event.pointerId);
        updateDrag({ id: hit.id, pointerId: event.pointerId, origin: hit, next: hit, start: raw });
      }
      return;
    }
    addPoint(point);
  }
  function addPoint(point: Point) {
    if (!inBounds(point)) { setNotice('Điểm nằm ngoài phạm vi thiết kế.'); return; }
    if (tool === 'place') { place(point); return; }
    if (tool === 'floor') {
      if (points.length >= 3 && distance(points[0], point) < .08) closeFloor();
      else if (points.length < 40 && !points.some(previous => distance(previous, point) < .03)) setPoints([...points, point]);
      return;
    }
    const start = points[0];
    if (!start) { setPoints([point]); return; }
    const length = distance(start, point);
    if (length < .15) { setNotice('Chọn hai đầu tường cách nhau ít nhất 0,15 m.'); return; }
    const param: Params = { kind: 'wall', center: [(start[0] + point[0]) / 2, (start[1] + point[1]) / 2],
      width: length, depth: .12, angleDegrees: Math.atan2(point[1] - start[1], point[0] - start[0]) * 180 / Math.PI };
    add('wall', 'Tường thiết kế', footprint(param), 2.5, param);
  }
  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const raw = location(event);
    if (!raw) return;
    const live = gesture.current;
    if (!live) { if (tool !== 'select') setHover(align(raw, true)); return; }
    if (live.pointerId !== event.pointerId) return;
    if (distance(raw, live.start) < .025) { if (live.next !== live.origin) updateDrag({ ...live, next: live.origin }); return; }
    const params = dimensions(live.origin);
    const center = align([params.center[0] + raw[0] - live.start[0], params.center[1] + raw[1] - live.start[1]], false);
    const next = distance(center, params.center) < .00001 ? live.origin : transform(live.origin, { ...params, center });
    if (!next.coordinates?.some(point => !inBounds(point))) updateDrag({ ...live, next });
  }
  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    const live = gesture.current;
    if (!live || live.pointerId !== event.pointerId) return;
    if (live.next !== live.origin) replace(live.next);
    updateDrag();
  }
  function keydown(event: KeyboardEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('input,textarea,select')) return;
    if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      event.preventDefault();
      if (event.shiftKey || event.key.toLowerCase() === 'y') { if (canRedo) onRedo(); }
      else if (canUndo) onUndo();
    } else if (event.key === 'Delete' && object) { event.preventDefault(); remove(); }
    else if (event.key === 'Escape') chooseTool('select');
  }
  const heatLayer = showHeat ? heat : undefined;
  const markers = showMarks ? marks : empty;
  const rawPoints = diagnosticPoints;
  const rawLines = diagnosticLines;
  const polyPreview = hover && inBounds(hover) ? [...points, hover] : points;
  return <section className="studio-design" aria-label="Bộ thiết kế Studio" onKeyDown={keydown}>
    <div className="studio-design-head">
      <div className="studio-tool-group" role="group" aria-label="Công cụ mặt bằng">
        <Button aria-pressed={tool === 'select'} onClick={() => chooseTool('select')}><MousePointer2 size={15} aria-hidden/>Chọn và kéo</Button>
        <Button aria-pressed={tool === 'floor'} onClick={() => chooseTool('floor')}>Vẽ sàn</Button>
        <Button aria-pressed={tool === 'wall'} onClick={() => chooseTool('wall')}>Vẽ tường</Button>
        <Button aria-pressed={tool === 'place'} onClick={() => chooseTool('place')}><Plus size={15} aria-hidden/>Đặt nội thất</Button>
      </div>
      <div className="studio-tool-group" role="group" aria-label="Lịch sử thao tác">
        <Button disabled={!canUndo} onClick={onUndo} aria-label="Hoàn tác"><Undo2 size={16} aria-hidden/></Button>
        <Button disabled={!canRedo} onClick={onRedo} aria-label="Làm lại"><Redo2 size={16} aria-hidden/></Button>
        <Button disabled={!object} onClick={remove} aria-label="Xóa đối tượng"><Trash2 size={16} aria-hidden/></Button>
      </div>
    </div>
    <div className="studio-design-columns">
      <div className="studio-viewport">
        <div className="studio-viewport-controls">
          <div className="studio-tool-group" role="group" aria-label="Góc nhìn Studio">
            <Button aria-pressed={view === '2d'} onClick={() => setView('2d')}><Map size={15} aria-hidden/>2D</Button>
            <Button aria-pressed={view === '3d'} onClick={() => { chooseTool('select'); setView('3d'); }}><Box size={15} aria-hidden/>3D</Button>
          </div>
          <label><input type="checkbox" checked={snap} onChange={event => setSnap(event.target.checked)}/>Bắt lưới 0,25 m</label>
        </div>
        {view === '3d' ? <SemanticScene bounds={design.bounds} objects={visibleObjects} zones={empty} cameras={empty}
          cellSize={.5} heat={heatLayer} marks={markers} tracks={empty} guides={empty} selected={selected}
          showUnknown={true} onPick={choose} revision="studio-design" mapLabel="Mặt bằng Studio 2D theo hệ mét"
          sceneLabel="Mô hình Studio 3D theo hệ mét" semanticPreview diagnosticPoints={rawPoints} diagnosticLines={rawLines}/>
          : <div className="studio-plan-frame">
            <svg className={tool === 'select' ? 'studio-plan' : 'studio-plan studio-drawing'}
              aria-label="Mặt bằng Studio 2D" data-studio-view="2d" data-marks={markers.length}
              data-heat-cells={heatLayer?.cells.length ?? 0} viewBox={worldBox}
              onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
              onPointerCancel={event => { if (gesture.current?.pointerId === event.pointerId) updateDrag(); }}
              onLostPointerCapture={event => { if (gesture.current?.pointerId === event.pointerId) updateDrag(); }}
              onPointerLeave={() => setHover(undefined)}>
              <defs><pattern id="studio-grid" patternUnits="userSpaceOnUse" width="1" height="1">
                <path d="M 1 0 H 0 V 1" fill="none" stroke="var(--color-baseline)" opacity=".36" strokeWidth=".022"/>
              </pattern></defs>
              <rect x={x0} y={-y1} width={width} height={height} fill="url(#studio-grid)" stroke="var(--color-baseline)" strokeWidth=".03"/>
              {[...visibleObjects].sort((a, b) => Number(!a.type.includes('floor')) - Number(!b.type.includes('floor'))).map(row => {
                if (!row.coordinates) return null;
                const [x, y] = dimensions(row).center;
                return <g key={row.id} data-studio-object={row.id} aria-label={row.label} aria-pressed={row.id === selected}
                  role="button" tabIndex={tool === 'select' ? 0 : -1} onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(row.id); }
                  }}>
                  <polygon points={pointString(row.coordinates)} fill={color[row.type] ?? '#64748b'} fillOpacity=".66"
                    stroke={row.id === selected ? '#2563eb' : '#46546a'} strokeWidth={row.id === selected ? '.075' : '.035'}/>
                  <text x={x} y={-y} className="studio-map-label">{row.id}</text>
                  <title>{row.label}</title>
                </g>;
              })}
              <g className="studio-overlay" pointerEvents="none">
                {heatLayer?.cells.map(cell => <rect key={cell.x + '/' + cell.y} x={cell.x} y={-cell.y - heatLayer.cellSize}
                  width={heatLayer.cellSize} height={heatLayer.cellSize} opacity=".6"
                  fill={'#' + heatColor(cell.personSeconds, heatLayer.maxValue).getHexString()}/>)}
                {rawPoints?.length ? <path d={rawPoints.map(([x, y]) => `M${x},${-y}h.001`).join(' ')}
                  stroke="#8b5cf6" strokeWidth=".05" strokeLinecap="round"/> : null}
                {rawLines?.map(row => <polyline key={row.id} points={row.points.map(([x, y]) => `${x},${-y}`).join(' ')}
                  fill="none" stroke="#d97706" strokeWidth=".07" strokeDasharray=".12 .045"/>)}
                {markers.map(({ key, color: fill, point: [x, y] }) => <circle key={key} cx={x} cy={-y} r=".12" fill={fill} stroke="white" strokeWidth=".04"/>)}
                {polyPreview.length > 0 && <polyline points={pointString(polyPreview)} fill="none" stroke="#2563eb" strokeWidth=".075" strokeDasharray=".1 .08"/>}
                {points.map(([x, y], index) => <circle key={index} cx={x} cy={-y} r=".12" fill="#2563eb" stroke="white" strokeWidth=".04"/>)}
              </g>
            </svg>
            <div className="studio-zoom">
              <Button aria-label="Thu nhỏ 2D" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .25))}>−</Button>
              <Button aria-label="Phóng to 2D" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + .25))}>+</Button>
              <Button aria-label="Đặt lại góc nhìn 2D" onClick={() => setZoom(1)}><RotateCcw size={15} aria-hidden/></Button>
            </div>
          </div>}
        <div className="studio-viewport-controls studio-layers" aria-label="Lớp hiển thị Studio">
          <label><input type="checkbox" checked={showMarks} onChange={event => setShowMarks(event.target.checked)}/>Vị trí quan sát</label>
          <label><input type="checkbox" disabled={!heat} checked={showHeat} onChange={event => setShowHeat(event.target.checked)}/>Mật độ theo nguồn</label>
        </div>
      </div>
      <aside className="studio-inspector" aria-label="Thuộc tính thiết kế">
        {tool === 'floor' ? <>
          <h3>Đa giác sàn</h3><p>Chọn các đỉnh trên mặt bằng và đóng đa giác.</p>
          <PointEntry onPoint={addPoint}/>
          <Button disabled={points.length < 3} onClick={closeFloor}>Đóng đa giác</Button>
          <Button disabled={!points.length} onClick={() => setPoints(points.slice(0, -1))}>Bỏ đỉnh cuối</Button>
        </> : tool === 'wall' ? <><h3>Đoạn tường</h3><p>Chọn hai đầu tường trên bản vẽ. Sửa kích thước sau khi đặt.</p><PointEntry onPoint={addPoint}/></>
          : tool === 'place' ? <>
            <h3>Danh mục nội thất</h3>
            <label>Loại đối tượng<select aria-label="Loại đối tượng" value={item} onChange={event => setItem(event.target.value as typeof item)}>
              {catalog.map(row => <option key={row.kind} value={row.kind}>{row.label}</option>)}
            </select></label>
            <p>Chọn vị trí trên mặt bằng hoặc đặt tại tâm.</p>
            <Button onClick={() => place(align([(x0 + x1) / 2, (y0 + y1) / 2], false))}>Đặt tại tâm</Button>
          </> : <>
            <h3>Đối tượng</h3>
            <label>Đối tượng thiết kế<select aria-label="Đối tượng thiết kế" value={object?.id ?? ''} onChange={event => choose(event.target.value)}>
              <option value="">Chọn đối tượng</option>
              {design.objects.map(row => <option key={row.id} value={row.id}>{row.label} · {row.id}</option>)}
            </select></label>
            {object && <Properties key={JSON.stringify(object)} object={object} onChange={replace}/>}
          </>}
        {notice && <p role="status">{notice}</p>}
        <p className="studio-design-note">Hình học thiết kế được lưu riêng. Dữ liệu quan sát dùng hệ tọa độ của nguồn đã hiệu chuẩn.</p>
      </aside>
    </div>
  </section>;
}

function PointEntry({ onPoint }: { onPoint: (point: Point) => void }) {
  return <form className="studio-properties studio-point-entry" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onPoint([Number(data.get('x')), Number(data.get('y'))]);
  }}>
    <div>
      <label>Điểm X (m)<input name="x" type="number" step="any" required/></label>
      <label>Điểm Y (m)<input name="y" type="number" step="any" required/></label>
    </div>
    <Button type="submit">Thêm điểm theo tọa độ</Button>
  </form>;
}

function Properties({ object, onChange }: { object: StudioObject; onChange: (value: StudioObject) => void }) {
  const params = dimensions(object);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const n = (key: string) => Number(data.get(key));
    const next: Params = { ...params, center: [n('x'), n('y')], width: n('width'), depth: n('depth'), angleDegrees: n('rotation') };
    const label = String(data.get('label')).trim();
    const heightMetres = data.get('height') === '' ? null : n('height');
    if (!label) return;
    const geometryChanged = distance(next.center, params.center) > .000005 || Math.abs(next.width - params.width) > .000005 ||
      Math.abs(next.depth - params.depth) > .000005 || next.angleDegrees !== params.angleDegrees;
    if (!geometryChanged && label === object.label && heightMetres === object.heightMetres) return;
    const changed = geometryChanged ? transform(object, next) : object;
    onChange({ ...changed, label, heightMetres, ...(heightMetres !== object.heightMetres ?
      { analysisQualified: false, geometryStatus: 'MANUALLY_ANNOTATED' as const } : {}) });
  }
  return <form className="studio-properties" onSubmit={submit}>
    <label>Tên đối tượng<input name="label" defaultValue={object.label} required maxLength={100}/></label>
    <div>
      <label>Tâm X (m)<input name="x" type="number" step="any" defaultValue={params.center[0]} required/></label>
      <label>Tâm Y (m)<input name="y" type="number" step="any" defaultValue={params.center[1]} required/></label>
      <label>Dài (m)<input name="width" type="number" min=".02" max="500" step="any" defaultValue={round(params.width)} required/></label>
      <label>Rộng (m)<input name="depth" type="number" min=".02" max="500" step="any" defaultValue={round(params.depth)} required/></label>
      <label>Góc xoay (°)<input name="rotation" type="number" min="-360" max="360" step="any" defaultValue={params.angleDegrees} required/></label>
      <label>Cao (m)<input name="height" type="number" min="0" max="8" step="any" defaultValue={object.heightMetres ?? ''}/></label>
    </div>
    <Button type="submit" variant="primary">Áp dụng thuộc tính</Button>
  </form>;
}

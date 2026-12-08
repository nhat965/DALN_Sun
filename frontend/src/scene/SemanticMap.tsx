import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Button } from '../ui/primitives';
import type { Inspection } from './recoveryData';
import type { DiagnosticLine, DiagnosticPoint } from './multiviewDiagnostic';
import { heatColor, vector } from './sceneMaterials';
import { shortCamera, type Heat, type Manifest, type ObjectGeometry, type Point } from './semanticTwinData';

const palette: Record<string, string> = {
  floor: '#eaf1f1', walkable_region: '#7dd3fc', wall: '#64748b', shelf: '#d7e9ed',
  shelving: '#d7e9ed', display_table: '#92400e', display_cluster: '#d97706', seating: '#155f64', rug: '#46546a',
  floor_landmark: '#2563eb', obstacle: '#59677d', table: '#92400e',
};
const showroomPalette: Record<string, string> = {
  floor_surface: '#dfd2bf', walkable_region: '#b9dce2', rug: '#514d57',
  shelving: '#f1eeea', shelf: '#f1eeea', wall: '#a99e91', display_table: '#946443',
  table: '#946443', display_cluster: '#b78b5d', seating: '#44676a', armchair: '#d4c8b2', sofa: '#44676a',
  round_table: '#946443', display_rack: '#d7e9ed', cabinet: '#a99e91', checkout_counter: '#155f64', door: '#946443',
};
const tint = (type: string, preview?: boolean) => (preview ? showroomPalette[type] : undefined) ?? palette[type] ?? palette.obstacle;
const xz = ([x, y]: Point) => [x, -y];
const svgPoints = (points: Point[]) => points.map(point => xz(point).join(',')).join(' ');
function center(points: Point[]): Point {
  return [points.reduce((sum, [x]) => sum + x, 0) / points.length, points.reduce((sum, [, y]) => sum + y, 0) / points.length];
}
export type MapProps = {
  bounds: Manifest['geometry']['bounds'];
  objects: ObjectGeometry[];
  zones: Manifest['geometry']['displayZones'];
  cameras: Manifest['geometry']['cameras'];
  coverage?: Point[];
  cellSize: number;
  heat?: Heat;
  marks: { key: string; point: Point; color: string }[];
  tracks: { points: Point[]; color: string }[];
  guides: Point[];
  selected: string;
  showUnknown: boolean;
  floorClick?: (point: Point) => void;
  onPick: (id: string) => void;
  focus?: string;
  revision: string;
  diagnosticPoints?: DiagnosticPoint[];
  diagnosticLines?: DiagnosticLine[];
  semanticPreview?: boolean;
  mapLabel?: string;
  sceneLabel?: string;
};

export function SemanticPlan(props: MapProps) {
  const { bounds, objects, zones, cameras, coverage, cellSize, heat, marks, tracks, guides, selected, showUnknown, floorClick, onPick, focus, revision } = props;
  const { diagnosticPoints, diagnosticLines, semanticPreview } = props;
  const [zoom, setZoom] = useState(1);
  const [x0, y0, x1, y1] = bounds;
  const focused = cameras.find(camera => camera.id === focus);
  const dx = (x1 - x0 + 1) / zoom, dy = (y1 - y0 + 1) / zoom;
  const midX = focused ? Math.max(x0 + dx / 4, Math.min(x1 - dx / 4, focused.position[0] + (focused.forward?.[0] ?? 0))) : (x0 + x1) / 2;
  const midY = focused ? Math.max(y0 + dy / 4, Math.min(y1 - dy / 4, focused.position[1] + (focused.forward?.[1] ?? 0))) : (y0 + y1) / 2;
  function click(event: MouseEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!floorClick || !matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (point.x >= x0 && point.x <= x1 && -point.y >= y0 && -point.y <= y1) floorClick([point.x, -point.y]);
  }
  return <div className="st-stage">
    <svg className={'st-map' + (floorClick ? ' st-annotating' : '')} aria-label={props.mapLabel ?? 'Mặt bằng Site03 theo hệ mét'} data-revision={revision} data-marks={marks.length}
      viewBox={`${midX - dx / 2} ${-midY - dy / 2} ${dx} ${dy}`} onClick={click}>
      <defs><pattern id="semantic-grid" patternUnits="userSpaceOnUse" width="1" height="1">
        <path d="M 1 0 H 0 V 1" fill="none" stroke="var(--color-baseline)" strokeOpacity=".32" strokeWidth=".025"/>
      </pattern></defs>
      {showUnknown && <rect x={x0} y={-y1} width={x1 - x0} height={y1 - y0} fill="url(#semantic-grid)" stroke="var(--color-baseline)" strokeWidth=".03"/>}
      {coverage?.map(([x, y]) => <rect key={x + '/' + y} x={x} y={-y - cellSize} width={cellSize} height={cellSize} fill="var(--color-camera)" opacity=".13"/>)}
      {zones.map(zone => <polygon key={zone.id} points={svgPoints(zone.coordinates)} data-zone-id={zone.id}
        fill="var(--color-warn-bg)" fillOpacity=".45" stroke="var(--color-warn)" strokeOpacity=".75" strokeDasharray=".1 .07" strokeWidth=".035"/>)}
      {(semanticPreview ? [...objects.filter(object => object.type === 'floor_surface'),
        ...objects.filter(object => object.type !== 'floor_surface')] : objects).flatMap(object => {
        if (!object.coordinates) return [];
        const [x, y] = center(object.coordinates);
        const Shape = object.coordinates.length > 2 && object.type !== 'floor_landmark' ? 'polygon' : 'polyline';
        const color = tint(object.type, semanticPreview);
        const pressed = object.id === selected;
        return <g key={object.id} data-object-id={object.id} role="button" tabIndex={0}
          aria-label={object.id + ' · ' + object.label} aria-pressed={pressed}
          onClick={event => { if (!floorClick) { event.stopPropagation(); onPick(object.id); } }}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick(object.id); } }}>
          <Shape points={svgPoints(object.coordinates)} stroke={pressed ? 'var(--color-accent)' : object.type === 'floor_surface' ? '#927f63' : color}
            fill={Shape === 'polygon' ? color : 'none'} fillOpacity={object.type === 'floor_surface' ? '.82' : object.analysisQualified ? '.58' : '.64'}
            strokeWidth={pressed ? '.085' : '.043'} strokeDasharray={object.analysisQualified ? undefined : '.1 .045'}/>
          {object.id.length <= 10 && <text x={x} y={-y} className="st-map-label">{object.id}</text>}
          <title>{object.label}</title>
        </g>;
      })}
      {heat?.cells.map(cell => <rect key={cell.x + '/' + cell.y} x={cell.x} y={-cell.y - heat.cellSize} width={heat.cellSize} height={heat.cellSize}
        className="st-map-overlay" fill={'#' + heatColor(cell.personSeconds, heat.maxValue).getHexString()} opacity=".57"/>)}
      {diagnosticPoints?.length ? <path className="st-map-overlay" data-diagnostic-points={diagnosticPoints.length}
        d={diagnosticPoints.map(([x, y]) => `M${x},${-y}h.001`).join(' ')}
        stroke="#8b5cf6" strokeWidth=".05" strokeLinecap="round" opacity=".68"/> : null}
      {diagnosticLines?.map(row => <polyline className="st-map-overlay" key={row.id} data-diagnostic-line={row.id}
        points={row.points.map(([x, y]) => `${x},${-y}`).join(' ')}
        stroke="#d97706" strokeWidth=".07" strokeDasharray=".12 .045" fill="none"><title>{row.label} · {row.qualification}</title></polyline>)}
      {tracks.map(({ points, color }, index) => <polyline className="st-map-overlay" key={index} points={svgPoints(points)} stroke={color} strokeWidth=".065" strokeDasharray=".14 .09" fill="none"/>)}
      {marks.map(({ key, point: [x, y], color }) => <circle className="st-map-overlay" key={key} cx={x} cy={-y} r=".13" fill={color} stroke="white" strokeWidth=".04"/>)}
      {cameras.map(camera => {
        const [x, y] = camera.position;
        return <g key={camera.id + '/' + camera.sensorId} className="st-map-overlay">
          {camera.forward && <line x1={x} y1={-y} x2={x + camera.forward[0]} y2={-y - camera.forward[1]} stroke="var(--color-camera)" strokeWidth=".075"/>}
          <circle cx={x} cy={-y} r=".14" fill="var(--color-camera)"/><text x={x + .23} y={-y - .12} className="st-map-label st-camera-label">{shortCamera(camera.id)}</text>
        </g>;
      })}
      {guides.map(([x, y], index) => <circle key={index} cx={x} cy={-y} r=".105" fill="var(--color-accent)" stroke="white" strokeWidth=".04"/>)}
    </svg>
    <div className="st-map-tools" aria-label="Thu phóng mặt bằng">
      <Button aria-label="Thu nhỏ mặt bằng" disabled={zoom <= 1} onClick={() => setZoom(zoom - .3)}>−</Button>
      <Button aria-label="Phóng to mặt bằng" disabled={zoom >= 2.5} onClick={() => setZoom(zoom + .3)}>+</Button>
      <Button aria-label="Đặt lại góc nhìn 2D" onClick={() => setZoom(1)}><RotateCcw size={15} aria-hidden/></Button>
    </div>
  </div>;
}

function dispose(group: T.Object3D) {
  group.traverse(node => {
    if (!(node instanceof T.Mesh || node instanceof T.Line || node instanceof T.Points)) return;
    node.geometry.dispose();
    const list = Array.isArray(node.material) ? node.material : [node.material];
    list.forEach(material => material.dispose());
  });
  group.clear();
}

function slab(points: Point[], height: number, bottom: number, color: string, opacity = 1) {
  const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  const mesh = new T.Mesh(height ? new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }) : new T.ShapeGeometry(shape),
    new T.MeshStandardMaterial({ color, side: T.DoubleSide, transparent: opacity < 1, opacity, depthWrite: opacity === 1 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = bottom;
  return mesh;
}

function line(points: Point[], color: string, height: number, loop = false) {
  const geometry = new T.BufferGeometry().setFromPoints(points.map(([x, y]) => vector(x, y, height)));
  const material = new T.LineBasicMaterial({ color });
  return loop ? new T.LineLoop(geometry, material) : new T.Line(geometry, material);
}

function objectView(object: ObjectGeometry, selected: boolean, semanticPreview?: boolean) {
  const group = new T.Group();
  group.userData.id = object.id;
  const points = object.coordinates;
  if (!points) return group;
  const color = tint(object.type, semanticPreview);
  const height = object.heightMetres;
  const polygon = points.length > 2 && object.type !== 'floor_landmark';
  if (!polygon) {
    group.add(line(points, selected ? '#2563eb' : color, .018));
    return group;
  }
  if (height && object.type === 'round_table') {
    const [cx, cy] = center(points);
    const inset = (ratio: number): Point[] => points.map(([x, y]) => [cx + (x - cx) * ratio, cy + (y - cy) * ratio]);
    group.add(slab(points, height * .08, height * .92, color));
    group.add(slab(inset(.20), height * .92, 0, color));
    group.add(slab(inset(.56), height * .06, 0, color));
  } else if (height && ['display_table', 'table', 'shelf', 'shelving', 'display_rack', 'display_cluster'].includes(object.type)) {
    const [cx, cy] = center(points);
    const shelf = object.type === 'shelf' || object.type === 'shelving';
    const tiers = object.type === 'display_rack' ? [.24, .54, .83] : shelf ? [.06, .34, .63, .94] : [.94];
    for (const fraction of tiers) group.add(slab(points, height * .06, height * fraction, color));
    for (const [x, y] of points) {
      const support = new T.Mesh(new T.BoxGeometry(.055, height * .95, .055), new T.MeshStandardMaterial({ color }));
      support.position.copy(vector(cx + (x - cx) * .88, cy + (y - cy) * .88, height * .475));
      group.add(support);
    }
    if (shelf && points.length === 4) {
      const [a, b, c, d] = points;
      const edge = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const [leftFront, rightFront, rightBack, leftBack] = edge(a, b) >= edge(b, c) ? [a, b, c, d] : [b, c, d, a];
      const along = ([x, y]: Point, [u, v]: Point, t: number): Point => [x + (u - x) * t, y + (v - y) * t];
      for (const divider of [.2, .4, .6, .8]) group.add(slab([
        along(leftFront, rightFront, divider - .008), along(leftFront, rightFront, divider + .008),
        along(leftBack, rightBack, divider + .008), along(leftBack, rightBack, divider - .008),
      ], height * .91, height * .045, color));
    }
  } else if (height && ['cabinet', 'checkout_counter'].includes(object.type)) {
    const [cx, cy] = center(points);
    const body: Point[] = points.map(([x, y]) => [cx + (x - cx) * .92, cy + (y - cy) * .9]);
    group.add(slab(body, height * .89, height * .04, color));
    group.add(slab(points, height * .07, height * .93, object.type === 'checkout_counter' ? '#d4c8b2' : color));
    if (object.type === 'cabinet' && body.length === 4) {
      const a = body[0], b = body[1];
      for (const fraction of [.44, .56]) {
        const x = a[0] + (b[0] - a[0]) * fraction, y = a[1] + (b[1] - a[1]) * fraction;
        const handle = new T.Mesh(new T.BoxGeometry(.035, height * .11, .035), new T.MeshStandardMaterial({ color: '#46546a' }));
        handle.position.copy(vector(x + (x - cx) * .045, y + (y - cy) * .045, height * .58));
        group.add(handle);
      }
    }
  } else if (height && ['seating', 'armchair', 'sofa'].includes(object.type) && points.length === 4) {
    // Shape the existing visual envelope. These fractions make no measurement claim.
    const edge = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [a, b, c, d] = edge(points[0], points[1]) >= edge(points[1], points[2]) ?
      points : [points[1], points[2], points[3], points[0]];
    const lerp = (from: Point, to: Point, t: number): Point =>
      [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    const piece = (start: number, end: number, front: number, back: number): Point[] => [
      lerp(lerp(a, b, start), lerp(d, c, start), front),
      lerp(lerp(a, b, end), lerp(d, c, end), front),
      lerp(lerp(a, b, end), lerp(d, c, end), back),
      lerp(lerp(a, b, start), lerp(d, c, start), back),
    ];
    group.add(slab(points, height * .42, 0, color));
    const cushion = object.type === 'armchair' ? '#e5dbca' : semanticPreview ? '#9eaaa5' : '#4c8386';
    group.add(slab(piece(.13, .87, .06, .78), height * .09, height * .42, cushion));
    group.add(slab(piece(0, 1, .78, 1), height * .58, height * .42, color));
    group.add(slab(piece(0, .13, 0, .78), height * .29, height * .42, color));
    group.add(slab(piece(.87, 1, 0, .78), height * .29, height * .42, color));
  } else {
    const elevation = object.type === 'floor_surface' ? .003 : object.type === 'rug' ? .021 : .009;
    group.add(slab(points, height ?? 0, height ? 0 : elevation, color, object.type === 'walkable_region' ? .45 : 1));
  }
  group.add(line(points, selected ? '#2563eb' : color, height ? .016 : .022, true));
  return group;
}

function addDiagnostic(group: T.Group, points?: DiagnosticPoint[], lines?: DiagnosticLine[]) {
  if (points?.length) group.add(new T.Points(
    new T.BufferGeometry().setFromPoints(points.map(point => vector(...point))),
    new T.PointsMaterial({ color: '#8b5cf6', size: 3, sizeAttenuation: false, transparent: true, opacity: .65 }),
  ));
  for (const row of lines ?? []) {
    const material = new T.LineDashedMaterial({ color: '#d97706', dashSize: .12, gapSize: .045 });
    const item = new T.Line(new T.BufferGeometry().setFromPoints(row.points.map(point => vector(...point))), material);
    item.computeLineDistances();
    group.add(item);
  }
}

export function CalibratedScene({ view, objects, selected, diagnosticPoints, diagnosticLines, semanticPreview }: {
  view: Inspection; objects: ObjectGeometry[]; selected: string;
} & Pick<MapProps, 'diagnosticPoints' | 'diagnosticLines' | 'semanticPreview'>) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let renderer: T.WebGLRenderer;
    try { renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); }
    catch { setError(true); return; }
    const { width, height, fx, fy, cx, cy } = view.rectified;
    const { center: origin, right, down, forward } = view.pose;
    renderer.setSize(width, height, false);
    renderer.setClearColor('#eef3f9');
    target.append(renderer.domElement);
    const scene = new T.Scene();
    const geometry = new T.Group();
    for (const object of objects) geometry.add(objectView(object, object.id === selected, semanticPreview));
    addDiagnostic(geometry, diagnosticPoints, diagnosticLines);
    const sun = new T.DirectionalLight(0xffffff, 2);
    sun.position.set(-4, 9, 6);
    scene.add(geometry, sun, new T.HemisphereLight(0xffffff, 0x64748b, 2.2));
    const near = .025, far = 100;
    const camera = new T.PerspectiveCamera();
    camera.position.copy(vector(...origin));
    // Optical right/down/forward becomes the camera's right/up/back in Three.
    camera.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(
      vector(...right), vector(...down).negate(), vector(...forward).negate()));
    camera.near = near;
    camera.far = far;
    camera.projectionMatrix.makePerspective(-cx * near / fx, (width - cx) * near / fx,
      cy * near / fy, -(height - cy) * near / fy, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    renderer.render(scene, camera);
    return () => { dispose(geometry); renderer.dispose(); renderer.domElement.remove(); };
  }, [view, objects, selected, diagnosticPoints, diagnosticLines, semanticPreview]);
  return <div className="st-calibrated-view" style={{ aspectRatio: view.rectified.width / view.rectified.height }}>
    {error ? <p role="alert">WebGL chưa khả dụng cho góc nhìn hiệu chuẩn.</p> :
      <div ref={host} aria-label="WebGL góc nhìn camera đã hiệu chuẩn" role="img" data-camera={view.cameraId} data-frame={view.sourceFrame}
        data-diagnostic-points={diagnosticPoints?.length} data-diagnostic-lines={diagnosticLines?.length}/>}
  </div>;
}

export function SemanticScene(props: MapProps) {
  const { bounds, objects, zones, cameras, coverage, cellSize, heat, marks, tracks, guides, selected, showUnknown, onPick, focus, revision } = props;
  const { diagnosticPoints, diagnosticLines, semanticPreview } = props;
  const host = useRef<HTMLDivElement>(null);
  const runtime = useRef<{ staticLayer: T.Group; activity: T.Group; render: () => void; reset: (camera?: MapProps['cameras'][number]) => void }>(null);
  const [unavailable, setUnavailable] = useState(false);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let renderer: T.WebGLRenderer;
    try { renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); }
    catch { setUnavailable(true); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.35));
    renderer.setClearColor('#eef3f9');
    target.append(renderer.domElement);
    const scene = new T.Scene();
    const staticLayer = new T.Group(), activity = new T.Group();
    scene.add(staticLayer, activity, new T.HemisphereLight(0xffffff, 0x64748b, 2.2));
    const sun = new T.DirectionalLight(0xffffff, 2.3);
    sun.position.set(-4, 9, 6);
    scene.add(sun);
    const [x0, y0, x1, y1] = bounds;
    const modelSize = Math.hypot(x1 - x0, y1 - y0);
    const center = vector((x0 + x1) / 2, (y0 + y1) / 2);
    const camera = new T.OrthographicCamera(-5, 5, 5, -5, .02, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2;
    controls.minZoom = .55;
    controls.maxZoom = 5;
    const render = () => renderer.render(scene, camera);
    const reset = (pose?: MapProps['cameras'][number]) => {
      const aim = pose ? vector(pose.position[0] + (pose.forward?.[0] ?? 0) * 3, pose.position[1] + (pose.forward?.[1] ?? 0) * 3) : center;
      camera.position.copy(aim.clone().add(new T.Vector3(-modelSize * .53, modelSize * .77, -modelSize * .61)));
      camera.zoom = pose ? 1.65 : 1;
      camera.updateProjectionMatrix();
      controls.target.copy(aim);
      controls.update();
      render();
    };
    const resize = () => {
      const width = Math.max(1, target.clientWidth), height = Math.max(1, target.clientHeight);
      const ratio = width / height;
      const span = modelSize * .37 * Math.max(1, .83 / ratio);
      camera.left = -span * ratio; camera.right = span * ratio; camera.top = span; camera.bottom = -span;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      render();
    };
    let pressed: [number, number] | undefined;
    const down = (event: PointerEvent) => { pressed = [event.clientX, event.clientY]; };
    const choose = (event: PointerEvent) => {
      if (!pressed || Math.hypot(event.clientX - pressed[0], event.clientY - pressed[1]) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ray = new T.Raycaster();
      ray.setFromCamera(new T.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
      const hit = ray.intersectObject(staticLayer).find(({ object }) => typeof object.parent?.userData.id === 'string');
      if (hit) pick.current(hit.object.parent!.userData.id);
    };
    renderer.domElement.addEventListener('pointerdown', down);
    renderer.domElement.addEventListener('pointerup', choose);
    controls.addEventListener('change', render);
    const observer = new ResizeObserver(resize);
    observer.observe(target);
    runtime.current = { staticLayer, activity, render, reset };
    resize();
    reset();
    return () => {
      observer.disconnect();
      controls.dispose();
      dispose(staticLayer); dispose(activity);
      renderer.domElement.removeEventListener('pointerdown', down);
      renderer.domElement.removeEventListener('pointerup', choose);
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = null;
    };
  }, [bounds]);

  useEffect(() => {
    const live = runtime.current;
    if (!live) return;
    dispose(live.staticLayer);
    const layer = live.staticLayer;
    const [x0, y0, x1, y1] = bounds;
    if (showUnknown) {
      const points: T.Vector3[] = [];
      for (let x = x0; x <= x1; x++) points.push(vector(x, y0), vector(x, y1));
      for (let y = y0; y <= y1; y++) points.push(vector(x0, y), vector(x1, y));
      layer.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(points), new T.LineBasicMaterial({
        color: '#64748b', transparent: true, opacity: .32, depthWrite: false,
      })));
    }
    for (const object of objects) layer.add(objectView(object, object.id === selected, semanticPreview));
    addDiagnostic(layer, diagnosticPoints, diagnosticLines);
    for (const zone of zones) layer.add(line(zone.coordinates, '#d97706', .031, true));
    for (const [x, y] of coverage ?? []) layer.add(slab([[x,y],[x+cellSize,y],[x+cellSize,y+cellSize],[x,y+cellSize]], 0, .007, '#0891b2', .12));
    for (const cell of heat?.cells ?? []) {
      const { x, y } = cell, s = heat!.cellSize;
      layer.add(slab([[x,y],[x+s,y],[x+s,y+s],[x,y+s]], 0, .038, '#' + heatColor(cell.personSeconds, heat!.maxValue).getHexString(), .72));
    }
    for (const pose of cameras) {
      const marker = new T.Mesh(new T.SphereGeometry(.115, 8, 6), new T.MeshBasicMaterial({ color: '#0891b2' }));
      marker.position.copy(vector(...pose.position));
      layer.add(marker);
      if (pose.forward) layer.add(new T.Line(new T.BufferGeometry().setFromPoints([marker.position,
        marker.position.clone().add(vector(...pose.forward))]), new T.LineBasicMaterial({ color: '#0891b2' })));
    }
    live.render();
  }, [bounds, objects, zones, cameras, coverage, cellSize, heat, selected, showUnknown, diagnosticPoints, diagnosticLines, semanticPreview]);

  useEffect(() => {
    const live = runtime.current;
    if (!live) return;
    dispose(live.activity);
    for (const { points, color } of tracks) {
      const path = new T.Line(new T.BufferGeometry().setFromPoints(points.map(([x, y]) => vector(x, y, .06))),
        new T.LineDashedMaterial({ color, dashSize: .14, gapSize: .09 }));
      live.activity.add(path.computeLineDistances());
    }
    for (const { point, color } of [...marks, ...guides.map(point => ({ point, color: '#2563eb' }))]) {
      const marker = new T.Mesh(new T.SphereGeometry(.13, 8, 6), new T.MeshBasicMaterial({ color }));
      marker.position.copy(vector(...point, .09));
      live.activity.add(marker);
    }
    live.render();
  }, [marks, tracks, guides]);
  const focused = cameras.find(camera => camera.id === focus);
  useEffect(() => { runtime.current?.reset(focused); }, [focused]);

  return unavailable ? <><p role="status">WebGL chưa khả dụng. Đang hiển thị mặt bằng 2D.</p><SemanticPlan {...props}/></>
    : <div className="st-stage"><div ref={host} className="st-map" role="img" aria-label={props.sceneLabel ?? 'Mô hình 3D Site03 theo hệ mét'}
      data-revision={revision} data-marks={marks.length} data-heat-cell-count={heat?.cells.length ?? 0} data-diagnostic-points={diagnosticPoints?.length}
      data-diagnostic-lines={diagnosticLines?.length} data-object-ids={objects.filter(object => object.coordinates).map(object => object.id).join(' ')}/>
      <div className="st-map-tools"><Button aria-label="Đặt lại góc nhìn 3D" onClick={() => runtime.current?.reset()}>
        <RotateCcw size={15} aria-hidden/></Button></div></div>;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, Map, RotateCcw } from 'lucide-react';
import { z } from 'zod';
import * as Three from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PlaybackBar } from '../playback/PlaybackBar';
import type { PlaybackSpeed } from '../playback/clock';
import { Button, ErrorState, Loading, Status } from '../ui/primitives';
import { heatColor, vector } from './sceneMaterials';
import './reconstructedTwin.css';

const finite = z.number().finite();
const xy = z.tuple([finite, finite]);
const xyz = z.tuple([finite, finite, finite]);
const rect = z.tuple([finite, finite, finite, finite]);
const binding = {
  siteId: z.literal('site03'), sceneId: z.literal('site03_scene03'), sessionId: z.literal('007_site03_sparse_tracks'),
  cameraId: z.literal('C0001056_v2'), sensorId: z.literal('sensor0'), coordinateFrame: z.literal('dataset_world'),
};
const naturals = z.number().int().nonnegative();
const manifest = z.object({
  status: z.literal('AVAILABLE'),
  geometry: z.object({
    schemaVersion: z.literal(1), scope: z.object({ ...binding, unit: z.literal('metre') }), bounds: rect,
    objects: z.array(z.object({ id: z.string(), type: z.string(), coordinates: z.array(z.array(finite).min(2)).min(2),
      provenance: z.enum(['real', 'reconstructed', 'synthetic']), heightMetres: finite.nonnegative().nullable(),
      label: z.string().optional(), qualification: z.string().optional() })),
    cameras: z.array(z.object({ id: z.string(), sensorId: z.string(), position: xyz, forward: xyz.optional() })), unknownRegionPolicy: z.string().optional(),
  }),
  replay: z.object({
    schemaVersion: z.literal(1), mode: z.literal('FILE_REPLAY'), ...binding,
    width: naturals.positive(), height: naturals.positive(), videoUrl: z.literal('/twin/dt01-video.mp4'),
    nativeTimebase: z.object({ numerator: z.literal(1), denominator: z.literal(15360) }),
    frames: z.array(z.object({ index: naturals, pts: naturals, playbackSeconds: finite.nonnegative(),
      boxes: z.array(z.object({ xyxy: rect, score: finite.min(0).max(1), localId: z.string().nullable(), floorPoint: xyz.nullable() })) })).min(2).max(500),
  }),
  heat: z.object({ cellSize: finite.positive(), cells: z.array(z.object({ x: finite, y: finite, personSeconds: finite.nonnegative() })),
    maxValue: finite.nonnegative(), unit: z.literal('track-seconds') }),
}).superRefine(({ geometry, replay, heat }, context) => {
  const [x0, y0, x1, y1] = geometry.bounds;
  const report = (message: string) => context.addIssue({ code: 'custom', message });
  if (x1 <= x0 || y1 <= y0) report('Invalid map bounds');
  const floor = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const ids = new Set<string>();
  for (const object of geometry.objects) {
    if (ids.has(object.id) || object.coordinates.some(([x, y]) => !floor(x, y))) report('Invalid spatial object');
    ids.add(object.id);
  }
  const origin = replay.frames[0];
  replay.frames.forEach((frame, offset) => {
    if (frame.index !== origin.index + offset || frame.pts !== origin.pts + offset * 1024 ||
      Math.abs(frame.playbackSeconds - offset / 15) > 1e-5) report('Invalid native frame binding');
    for (const box of frame.boxes) {
      const [left, top, right, bottom] = box.xyxy;
      if (left < 0 || top < 0 || right > replay.width || bottom > replay.height || left >= right || top >= bottom) report('Invalid detection rectangle');
      if (box.floorPoint && (!floor(box.floorPoint[0], box.floorPoint[1]) || Math.abs(box.floorPoint[2]) > 1e-9)) report('Invalid ground point');
    }
  });
  if (heat.cells.some(cell => cell.personSeconds > heat.maxValue)) report('Invalid heat scale');
});

type Data = z.infer<typeof manifest>;
type Frame = Data['replay']['frames'][number];
type Point = z.infer<typeof xy>;
type SpatialObject = Data['geometry']['objects'][number];
const precision = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const colors = { wall: '#46546a', shelf: '#155f64', floor: '#eaf1f1', walkable_region: '#0891b2', floor_landmark: '#2563eb', unknown: '#64748b' };
const objectColor = (kind: string) => colors[kind as keyof typeof colors] ?? colors.unknown;
const typeLabel: Record<string, string> = { floor: 'Sàn', wall: 'Tường', shelf: 'Kệ', walkable_region: 'Sàn trống', floor_landmark: 'Mốc sàn', unknown: 'Vùng chưa xác định',
  observation: 'Phạm vi khảo sát', coverage: 'Phạm vi camera', checkout: 'Quầy', door: 'Cửa' };
const frameStep = 1 / 15;

async function load(signal: AbortSignal) {
  const result = await fetch('/twin/dt01.json', { signal });
  const value: unknown = await result.json();
  const parsed = manifest.safeParse(value);
  if (!result.ok || !parsed.success) {
    const unavailable = z.object({ reason: z.string() }).safeParse(value);
    throw new Error(unavailable.success ? unavailable.data.reason : 'Chưa có mô hình Site03 khớp với bản ghi, thời gian và hiệu chuẩn.');
  }
  return parsed.data;
}

export function ReconstructedTwin({ onReturn }: { onReturn: () => void }) {
  const query = useQuery({ queryKey: ['research-dt01-site03'], queryFn: ({ signal }) => load(signal), retry: false });
  if (query.isPending) return <Loading label="Đang xác minh mô hình Site03…"/>;
  if (query.isError) return <><ErrorState error={query.error} onRetry={() => void query.refetch()}/>
    <Button className="configured-twin-link" onClick={onReturn}>Về lưới Site03</Button></>;
  return <ReconstructedPlayback data={query.data} onReturn={onReturn}/>;
}

function trajectory(frames: Frame[], id: string, offset: number) {
  const segments: Point[][] = [];
  let active: Point[] | undefined;
  for (const frame of frames.slice(0, offset + 1)) {
    const point = frame.boxes.find(box => box.localId === id)?.floorPoint;
    if (!point) { active = undefined; continue; }
    if (!active) { active = []; segments.push(active); }
    active.push([point[0], point[1]]);
  }
  return segments;
}

function ReconstructedPlayback({ data, onReturn }: { data: Data; onReturn: () => void }) {
  const { geometry, replay, heat } = data;
  const { frames, width, height } = replay;
  const video = useRef<HTMLVideoElement>(null);
  const requested = useRef<number | null>(null);
  const [presented, setPresented] = useState<{ offset: number; time: number }>();
  const [target, setTarget] = useState(0);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [fileError, setFileError] = useState('');
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const [track, setTrack] = useState('');
  const [boxes, setBoxes] = useState(true);
  const [density, setDensity] = useState(true);
  const last = frames.length - 1;
  const frame = presented ? frames[presented.offset] : undefined;
  const offset = presented?.offset ?? target;
  const tracks = useMemo(() => [...new Set(frames.flatMap(row => row.boxes.flatMap(box => box.localId ? [box.localId] : [])))], [frames]);
  const trails = useMemo(() => frame && track ? trajectory(frames, track, offset) : [], [frame, frames, offset, track]);
  const ground = frame?.boxes.flatMap(box => box.floorPoint ? [{ id: box.localId, point: box.floorPoint }] : []) ?? [];
  const selected = frame?.boxes.find(box => box.localId === track);

  useEffect(() => {
    const node = video.current;
    if (!node?.requestVideoFrameCallback) return;
    let handle: number;
    function sync(_: number, actual: VideoFrameCallbackMetadata) {
      const index = Math.round(actual.mediaTime / frameStep);
      if (index >= 0 && index <= last && Math.abs(actual.mediaTime - frames[index].playbackSeconds) < frameStep / 4 &&
        (requested.current === null || requested.current === index)) {
        requested.current = null;
        setPresented({ offset: index, time: actual.mediaTime });
        if (index === last) node!.pause();
      }
      handle = node!.requestVideoFrameCallback(sync);
    }
    handle = node.requestVideoFrameCallback(sync);
    return () => { node.cancelVideoFrameCallback(handle); node.pause(); };
  }, [frames, last]);

  function seek(next: number) {
    const node = video.current;
    if (!node || !ready) return;
    const clamped = Math.min(last, Math.max(0, next));
    if (clamped === presented?.offset && !node.seeking) return;
    requested.current = clamped;
    setTarget(clamped);
    setPresented(undefined);
    node.currentTime = frames[clamped].playbackSeconds + frameStep / 2;
  }

  async function toggle() {
    const node = video.current;
    if (!node || !ready) return;
    if (!node.paused) { node.pause(); return; }
    if (offset === last || node.ended) seek(0);
    try { await node.play(); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setFileError('Trình duyệt chưa phát được tệp nguồn.');
    }
  }

  const cameras = useMemo(() => geometry.cameras.filter(camera => camera.id === replay.cameraId && camera.sensorId === replay.sensorId),
    [geometry, replay.cameraId, replay.sensorId]);
  const panels = { geometry, cameras, heat: density ? heat : undefined, ground, trails, track };
  return <section className="sc-card dt-twin" aria-label="Digital Twin tái dựng từ Site03">
    <div className="sc-heading dt-heading"><div><h2>Site03 · Mặt bằng tái dựng</h2><p>Phiên 007 · {replay.cameraId} / {replay.sensorId}</p></div>
      <Button onClick={onReturn}>Về lưới Site03</Button></div>
    <div className="dt-toolbar">
      <label>Quỹ đạo camera<select aria-label="Quỹ đạo camera" value={track} onChange={event => setTrack(event.target.value)}>
        <option value="">Tất cả quan sát</option>{tracks.map(id => <option key={id} value={id}>{id}</option>)}
      </select></label>
      <label><input type="checkbox" checked={boxes} onChange={event => setBoxes(event.target.checked)}/> Khung phát hiện</label>
      <label><input type="checkbox" checked={density} onChange={event => setDensity(event.target.checked)}/> Mật độ cả đoạn</label>
      <div role="group" aria-label="Góc nhìn mặt bằng" className="dt-view-select">
        <Button aria-pressed={view === '2d'} onClick={() => setView('2d')}><Map size={16} aria-hidden/>2D</Button>
        <Button aria-pressed={view === '3d'} onClick={() => setView('3d')}><Box size={16} aria-hidden/>3D</Button>
      </div>
    </div>
    <div className="dt-panels" data-frame={frame?.index} data-pts={frame?.pts} data-media-time={presented?.time}>
      <div><h3>Bản ghi camera <Status>Phát lại tệp</Status></h3>
        <div className="sc-citic-video" style={{ aspectRatio: width / height }}>
          <video ref={video} src={replay.videoUrl} muted playsInline preload="auto" aria-label="Bản ghi camera Site03"
            onLoadedMetadata={event => {
              const node = event.currentTarget;
              if (!node.requestVideoFrameCallback || node.videoWidth !== width || node.videoHeight !== height ||
                Math.abs(node.duration - frames.length * frameStep) > frameStep / 2 || !Number.isFinite(node.duration)) {
                setFileError('Bản ghi chưa khớp kích thước hoặc trục thời gian đã xác minh.');
              } else setReady(true);
            }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onError={() => { setReady(false); setPresented(undefined); setFileError('Chưa tải được tệp bản ghi Site03.'); }}/>
          {boxes && frame && !fileError && <svg viewBox={'0 0 ' + width + ' ' + height} aria-label="Khung phát hiện trên video">
            {frame.boxes.map(({ xyxy: [x0, y0, x1, y1], localId }, index) => <g key={index}
              className={localId && localId === track ? 'sc-detection is-active' : 'sc-detection'}
              role={localId ? 'button' : undefined} aria-label={localId ? 'Chọn quỹ đạo ' + localId : undefined} tabIndex={localId ? 0 : undefined}
              onClick={() => { if (localId) setTrack(localId); }} onKeyDown={event => {
                if (localId && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setTrack(localId); }
              }}><rect x={x0} y={y0} width={x1 - x0} height={y1 - y0}/></g>)}
          </svg>}
        </div>
        <p className="dt-caption" role={fileError ? 'alert' : undefined}>{fileError || (!frame ? 'Đang chờ khung hình đã xác minh.' :
          track ? selected?.floorPoint ? 'Có điểm chiếu của quỹ đạo tại khung này.' : 'Quỹ đạo chưa có điểm chiếu hợp lệ tại khung này.' :
            frame.boxes.length + ' phát hiện AI tại khung này.')}</p>
      </div>
      <div><h3>Mô hình {view.toUpperCase()} <Status tone="warning">Tái dựng</Status></h3>
        {view === '2d' ? <ReconstructedPlan {...panels}/> : <ReconstructedScene {...panels}/>}
        <p className="dt-caption">{density ? 'Mật độ quan sát: 0–' + precision.format(heat.maxValue) +
          ' quỹ đạo·giây/ô · Lưới ' + precision.format(heat.cellSize) + ' m.' : 'Điểm và vệt thể hiện quan sát chiếu xuống sàn.'}</p>
      </div>
    </div>
    <PlaybackBar label="Mốc bản ghi Site03" stamp={frame ? 'Khung nguồn ' + frame.index : 'Đang chờ khung ' + frames[offset].index}
      detail={frame && 'PTS ' + frame.pts + ' · ' + precision.format(frame.playbackSeconds) + ' s'} sliderStep={1}
      controller={{ time: offset, start: 0, end: ready && !fileError ? last : 0, playing, speed,
        pause: () => video.current?.pause(), seek, step: direction => { video.current?.pause(); seek(offset + (direction ?? 1)); },
        toggle: () => void toggle(), restart: () => { video.current?.pause(); seek(0); },
        setSpeed: value => { if (video.current) video.current.playbackRate = value; setSpeed(value); } }}/>
    <div className="dt-provenance">
      <p>Phát lại đoạn cắt từ video thực Site03. Khung phát hiện và điểm chiếu là dữ liệu suy ra từ mô hình. Mã quỹ đạo chỉ dùng trong camera này.</p>
      <p>Vùng xanh là phần sàn trống tái dựng từ mốc nhìn thấy. Đường xanh đậm là mốc mép thảm. Phần ngoài vùng này, hình học kệ và tường vẫn chưa xác định.</p>
      <p>Điểm chiếu và ô mật độ có thể nằm ngoài phần sàn tái dựng, ở những vùng hình học chưa xác định.</p>
      <details><summary>Nguồn và hình học</summary>
        <p>Hệ tọa độ publisher dataset_world · mét · sàn z = 0. Chiều cao chưa đo hiển thị bằng đường bao trên sàn. Độ chính xác ngoài hiện trường chưa đánh giá.</p>
        <div className="data-scroll"><table><thead><tr><th scope="col">Hình học</th><th scope="col">Nguồn</th><th scope="col">Chiều cao</th></tr></thead><tbody>
          {geometry.objects.map(object => <tr key={object.id}><th scope="row">{object.label ?? typeLabel[object.type] ?? object.id}</th>
            <td>{object.provenance === 'reconstructed' ? 'Tái dựng' : object.provenance === 'real' ? 'Nguồn công bố' : 'Giả định'}</td>
            <td>{object.heightMetres === null ? 'Chưa đo' : precision.format(object.heightMetres) + ' m'}</td></tr>)}
        </tbody></table></div>
      </details>
    </div>
  </section>;
}

type SpatialProps = {
  geometry: Data['geometry']; cameras: Data['geometry']['cameras']; heat?: Data['heat']; ground: { id: string | null; point: [number, number, number] }[];
  trails: Point[][]; track: string;
};

function polygonObject(object: SpatialObject) {
  return object.coordinates.length > 2 && object.type !== 'floor_landmark';
}

function ReconstructedPlan({ geometry, cameras, heat, ground, trails, track }: SpatialProps) {
  const [x0, y0, x1, y1] = geometry.bounds;
  const y = (value: number) => -value;
  return <svg className="dt-floor" viewBox={`${x0 - .3} ${-y1 - .3} ${x1 - x0 + .6} ${y1 - y0 + .6}`} role="img" aria-label="Mặt bằng tái dựng Site03, hệ mét">
    <rect x={x0} y={-y1} width={x1 - x0} height={y1 - y0} className="dt-bounds"/>
    {geometry.objects.map(object => {
      const Shape = polygonObject(object) ? 'polygon' : 'polyline';
      return <Shape key={object.id} data-object-id={object.id}
        points={object.coordinates.map(([x, Y]) => x + ',' + y(Y)).join(' ')}
        fill={polygonObject(object) ? objectColor(object.type) : 'none'} fillOpacity=".24"
        stroke={objectColor(object.type)} strokeWidth=".045">
        <title>{object.label ?? typeLabel[object.type] ?? object.id}</title></Shape>;
    })}
    {heat?.cells.map(cell => <rect key={cell.x + '/' + cell.y} x={cell.x} y={y(cell.y + heat.cellSize)}
      width={heat.cellSize} height={heat.cellSize} fill={'#' + heatColor(cell.personSeconds, heat.maxValue).getHexString()} opacity=".65"/>)}
    {trails.map((path, index) => <polyline key={index} points={path.map(([x, Y]) => x + ',' + y(Y)).join(' ')}
      fill="none" stroke="#2563eb" strokeWidth=".07"/>)}
    {ground.map(({ id, point }, index) => <circle key={index} data-track={id ?? undefined} cx={point[0]} cy={y(point[1])}
      r={id && id === track ? .16 : .09} fill={id && id === track ? '#1d4ed8' : '#172033'}/>)}
    {cameras.map(camera => <g key={camera.id + '/' + camera.sensorId}>
      {camera.forward && <line x1={camera.position[0]} y1={y(camera.position[1])}
        x2={camera.position[0] + camera.forward[0]} y2={y(camera.position[1] + camera.forward[1])} stroke="#0891b2" strokeWidth=".05"/>}
      <circle cx={camera.position[0]} cy={y(camera.position[1])} r=".11" fill="#0891b2"/>
      <title>{camera.id} / {camera.sensorId}</title></g>)}
  </svg>;
}

function objectMesh(object: SpatialObject) {
  const polygon = polygonObject(object);
  const height = object.heightMetres ?? 0;
  const group = new Three.Group();
  const outline = new Three.BufferGeometry().setFromPoints(object.coordinates.map(([x, y]) => vector(x, y, .014)));
  const line = new Three.LineBasicMaterial({ color: objectColor(object.type) });
  group.add(polygon ? new Three.LineLoop(outline, line) : new Three.Line(outline, line));
  if (polygon) {
    const shape = new Three.Shape(object.coordinates.map(([x, y]) => new Three.Vector2(x, y)));
    const solid = new Three.Mesh(height ? new Three.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }) :
      new Three.ShapeGeometry(shape), new Three.MeshBasicMaterial({ color: objectColor(object.type),
      side: Three.DoubleSide, transparent: !height, opacity: height ? .9 : .18 }));
    solid.rotation.x = -Math.PI / 2;
    group.add(solid);
  }
  return group;
}

function dispose(node: Three.Object3D) {
  node.traverse(child => {
    if (!(child instanceof Three.Mesh || child instanceof Three.Line)) return;
    child.geometry.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    materials.forEach(material => material.dispose());
  });
}

function ReconstructedScene(props: SpatialProps) {
  const { geometry, cameras, heat, ground, trails, track } = props;
  const target = useRef<HTMLDivElement>(null);
  const runtime = useRef<{ dynamic: Three.Group; paint: () => void; reset: () => void }>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const host = target.current;
    if (!host) return;
    let renderer: Three.WebGLRenderer;
    try { renderer = new Three.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }); }
    catch { setUnavailable(true); return; }
    host.append(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'Mô hình 3D tái dựng Site03');
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    renderer.setClearColor('#eef3f9');
    const scene = new Three.Scene();
    const [x0, y0, x1, y1] = geometry.bounds;
    const gridPoints = [
      vector(x0, y0), vector(x1, y0), vector(x1, y0), vector(x1, y1),
      vector(x1, y1), vector(x0, y1), vector(x0, y1), vector(x0, y0),
    ];
    for (let x = Math.floor(x0) + 1; x < x1; x++) gridPoints.push(vector(x, y0), vector(x, y1));
    for (let y = Math.floor(y0) + 1; y < y1; y++) gridPoints.push(vector(x0, y), vector(x1, y));
    scene.add(new Three.LineSegments(new Three.BufferGeometry().setFromPoints(gridPoints),
      new Three.LineBasicMaterial({ color: '#64748b', transparent: true, opacity: .3, depthWrite: false })));
    const dynamic = new Three.Group();
    scene.add(dynamic);
    for (const object of geometry.objects) scene.add(objectMesh(object));
    for (const camera of cameras) {
      const marker = new Three.Mesh(new Three.SphereGeometry(.12, 8, 6), new Three.MeshBasicMaterial({ color: '#0891b2' }));
      marker.position.copy(vector(...camera.position));
      scene.add(marker);
      if (camera.forward) scene.add(new Three.Line(new Three.BufferGeometry().setFromPoints([
        marker.position, marker.position.clone().add(vector(...camera.forward)),
      ]), new Three.LineBasicMaterial({ color: '#0891b2' })));
    }
    if (heat) for (const cell of heat.cells) {
      const marker = new Three.Mesh(new Three.PlaneGeometry(heat.cellSize, heat.cellSize),
        new Three.MeshBasicMaterial({ color: heatColor(cell.personSeconds, heat.maxValue), transparent: true, opacity: .64, depthWrite: false }));
      marker.rotation.x = -Math.PI / 2;
      marker.position.copy(vector(cell.x + heat.cellSize / 2, cell.y + heat.cellSize / 2, .025));
      scene.add(marker);
    }
    const modelSize = Math.hypot(x1 - x0, y1 - y0);
    const center = vector((x0 + x1) / 2, (y0 + y1) / 2);
    const camera = new Three.OrthographicCamera(-5, 5, 5, -5, .1, Math.max(100, modelSize * 5));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2;
    controls.minZoom = .45;
    controls.maxZoom = 4;
    const paint = () => renderer.render(scene, camera);
    const reset = () => {
      camera.position.copy(center.clone().add(new Three.Vector3(modelSize * .62, modelSize * .84, modelSize * .58)));
      camera.zoom = 1;
      camera.updateProjectionMatrix();
      controls.target.copy(center);
      controls.update();
      paint();
    };
    const resize = () => {
      const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
      const ratio = width / height;
      const span = modelSize * .45 * Math.max(1, 1 / ratio);
      camera.left = -span * ratio; camera.right = span * ratio; camera.top = span; camera.bottom = -span;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      paint();
    };
    controls.addEventListener('change', paint);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    runtime.current = { dynamic, paint, reset };
    resize();
    reset();
    return () => {
      observer.disconnect();
      controls.dispose();
      dispose(scene);
      renderer.dispose();
      renderer.domElement.remove();
      runtime.current = null;
    };
  }, [geometry, cameras, heat]);

  useEffect(() => {
    const live = runtime.current;
    if (!live) return;
    dispose(live.dynamic);
    live.dynamic.clear();
    for (const path of trails) {
      live.dynamic.add(new Three.Line(new Three.BufferGeometry().setFromPoints(path.map(([x, y]) => vector(x, y, .045))),
        new Three.LineBasicMaterial({ color: '#2563eb' })));
    }
    for (const { id, point } of ground) {
      const active = id !== null && id === track;
      const marker = new Three.Mesh(new Three.SphereGeometry(active ? .14 : .09, 9, 6),
        new Three.MeshBasicMaterial({ color: active ? '#1d4ed8' : '#172033' }));
      marker.position.copy(vector(point[0], point[1], .08));
      live.dynamic.add(marker);
    }
    live.paint();
  }, [geometry, heat, ground, trails, track]);

  return unavailable ? <><p role="status" className="dt-caption">WebGL chưa khả dụng. Đang hiển thị mặt bằng 2D.</p>
    <ReconstructedPlan {...props}/></> : <div className="dt-scene-wrap">
      <div ref={target} className="dt-scene" data-ground-points={ground.length}/>
      <Button className="dt-reset-view" onClick={() => runtime.current?.reset()} aria-label="Đặt lại góc nhìn 3D"><RotateCcw size={15} aria-hidden/></Button>
    </div>;
}

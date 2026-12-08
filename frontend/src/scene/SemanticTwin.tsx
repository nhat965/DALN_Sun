import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, Map as MapIcon } from 'lucide-react';
import { PlaybackBar } from '../playback/PlaybackBar';
import type { PlaybackSpeed } from '../playback/clock';
import { Button, ErrorState, Loading, Status, number } from '../ui/primitives';
import { SemanticEditor } from './SemanticEditor';
import { SemanticPlan, SemanticScene, type MapProps } from './SemanticMap';
import { SemanticCamera, type Presented } from './SemanticReplay';
import { RecoveryInspection } from './RecoveryInspection';
import { RecoveryInference } from './RecoveryInference';
import type { StreamFrame } from './recoveryData';
import { diagnosticSchema } from './multiviewDiagnostic';
import {
  candidateSchema, frameStep, manifestSchema, projectedSchema, readReplay, readTwin, shortCamera, trail, TwinError,
  type Candidate, type Manifest, type ObjectGeometry, type Point, type Replay,
} from './semanticTwinData';
import './semanticTwin.css';

const candidateUrl = '/twin/dt02-candidate.json';
const layers = {
  boxes: 'Khung phát hiện', tracks: 'Quỹ đạo', people: 'Vị trí người', heat: 'Mật độ',
  cameras: 'Camera', coverage: 'Vùng phủ chiếu', qualified: 'Hình học đủ điều kiện',
  approximate: 'Hình học ước lượng', unknown: 'Vùng chưa rõ',
};
const defaults = { boxes: true, tracks: true, people: true, heat: true, cameras: true, coverage: false, qualified: true, approximate: true, unknown: true };
const colors = ['#2563eb', '#155f64'] as const;
const noZones: Manifest['geometry']['displayZones'] = [];
const noCameras: Manifest['geometry']['cameras'] = [];

export function SemanticTwin({ onReturn }: { onReturn: () => void }) {
  const query = useQuery({ queryKey: ['research-dt02-site03'], queryFn: ({ signal }) => readTwin('/twin/dt02.json', manifestSchema, { signal }), retry: false });
  if (query.isPending) return <Loading label="Đang xác minh mô hình và camera Site03…"/>;
  if (query.isError) return <><ErrorState error={query.error} onRetry={() => void query.refetch()}/><Button onClick={onReturn}>Về mặt bằng DT-01</Button></>;
  return <SemanticPlayback model={query.data} onReturn={onReturn}/>;
}

function SemanticPlayback({ model, onReturn }: { model: Manifest; onReturn: () => void }) {
  const { geometry, cameras } = model;
  const primary = cameras.find(camera => camera.id === 'C0001056_v2') ?? cameras[0];
  const secondary = cameras.find(camera => camera.id === 'C0001055_v4') ?? cameras.find(camera => camera.id !== primary.id);
  const [leftId, setLeftId] = useState(primary.id);
  const [rightId, setRightId] = useState(secondary?.id);
  const left = cameras.find(camera => camera.id === leftId) ?? primary;
  const right = cameras.find(camera => camera.id === rightId);
  const leftData = useQuery({ queryKey: ['research-dt02-replay', left.id], queryFn: ({ signal }) => readReplay(left, signal), retry: false });
  const rightData = useQuery({ queryKey: ['research-dt02-replay', right?.id], queryFn: ({ signal }) => readReplay(right!, signal), retry: false, enabled: Boolean(right) });
  const candidateQuery = useQuery({ queryKey: ['research-dt02-candidate'], queryFn: ({ signal }) => readTwin(candidateUrl, candidateSchema, { signal }), retry: false });
  const [saved, setSaved] = useState<Candidate>();
  const [draft, setDraft] = useState<ObjectGeometry[]>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const candidate = saved ?? candidateQuery.data;
  const persisted = candidate?.objects.length ? candidate.objects : geometry.objects;
  const objects = draft ?? persisted;
  const [selected, setSelected] = useState(() => objects.find(object => object.id === 'S01')?.id ?? objects[0]?.id ?? '');
  const object = objects.find(item => item.id === selected) ?? objects[0];
  const [layer, setLayer] = useState(defaults);
  const [view, setView] = useState<'2d' | '3d'>('3d');
  const [inspecting, setInspecting] = useState(false);
  const [inference, setInference] = useState(false);
  const [continuous, setContinuous] = useState<StreamFrame[]>([]);
  const [heatId, setHeatId] = useState(primary.id);
  const [focus, setFocus] = useState<string>();
  const [selectedTrack, setSelectedTrack] = useState('');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [target, setTarget] = useState(0);
  const [leftSeen, setLeftSeen] = useState<Presented>();
  const [rightSeen, setRightSeen] = useState<Presented>();
  const [leftReady, setLeftReady] = useState('');
  const [rightReady, setRightReady] = useState('');
  const [playbackError, setPlaybackError] = useState('');
  const [annotating, setAnnotating] = useState(false);
  const [guides, setGuides] = useState<Point[]>([]);
  const [cameraMarkers, setCameraMarkers] = useState<Record<string, { frame: number; pixel: Point }>>({});
  const [groundStatus, setGroundStatus] = useState('');
  const annotationEpoch = useRef(0);
  const leftVideo = useRef<HTMLVideoElement>(null);
  const rightVideo = useRef<HTMLVideoElement>(null);
  const seekPending = useRef<Record<string, number>>({});
  const playingRef = useRef(false);
  const leftPosition = useRef<Presented | undefined>(undefined);
  const rightPosition = useRef<Presented | undefined>(undefined);
  const last = Math.min(left.frameCount, right?.frameCount ?? left.frameCount) - 1;
  const ready = leftReady === left.id && !!leftData.data && (!right || rightReady === right.id && !!rightData.data);
  const leftFrame = leftSeen?.camera === left.id ? leftData.data?.replay.frames[leftSeen.frame] : undefined;
  const rightFrame = rightSeen?.camera === right?.id && rightSeen ? rightData.data?.replay.frames[rightSeen.frame] : undefined;
  const frame = leftFrame?.index ?? target;
  const aligned = Boolean(leftFrame && (!right || rightFrame?.pts === leftFrame.pts));
  const scopedId = heatId === left.id || heatId === right?.id ? heatId : left.id;
  const heatData = scopedId === right?.id ? rightData.data : leftData.data;
  const floorBounds = geometry.bounds;

  function pause() {
    playingRef.current = false;
    leftVideo.current?.pause();
    rightVideo.current?.pause();
    setPlaying(false);
  }

  function setFileTime(node: HTMLVideoElement | null, camera: string, offset: number) {
    if (!node || node.readyState < 1) return;
    seekPending.current[camera] = offset;
    node.currentTime = offset * frameStep + frameStep / 2;
  }

  function seek(offset: number) {
    const next = Math.min(last, Math.max(0, offset));
    pause();
    setTarget(next);
    if (leftPosition.current?.frame !== next || leftPosition.current?.camera !== left.id || leftVideo.current?.seeking) {
      setLeftSeen(undefined);
      setFileTime(leftVideo.current, left.id, next);
    }
    if (right && (rightPosition.current?.frame !== next || rightPosition.current?.camera !== right.id || rightVideo.current?.seeking)) {
      setRightSeen(undefined);
      setFileTime(rightVideo.current, right.id, next);
    }
  }

  function present(position: Presented, side: 'left' | 'right') {
    const expected = seekPending.current[position.camera];
    if (expected !== undefined && expected !== position.frame && !playingRef.current) return;
    delete seekPending.current[position.camera];
    const primaryView = side === 'left';
    (primaryView ? leftPosition : rightPosition).current = position;
    (primaryView ? setLeftSeen : setRightSeen)(position);
    if (primaryView && playingRef.current && position.frame >= last) { seek(last); return; }
    const peer = rightPosition.current;
    const peerVideo = rightVideo.current;
    if (primaryView && right && playingRef.current && peer?.camera === right.id && peerVideo && !peerVideo.seeking &&
      Math.abs(peer.frame - position.frame) > 2) setFileTime(peerVideo, right.id, position.frame);
  }

  function cameraReady(cameraId: string, value: boolean, side: 'left' | 'right') {
    (side === 'left' ? setLeftReady : setRightReady)(value ? cameraId : '');
    const node = side === 'left' ? leftVideo.current : rightVideo.current;
    if (!value) { pause(); setPlaybackError('Không thể giải mã hoặc xác nhận khung video.'); return; }
    if (node) node.playbackRate = speed;
    if (target > 0) setFileTime(node, cameraId, target);
  }

  async function toggle() {
    if (!ready) return;
    if (playingRef.current) { pause(); return; }
    setAnnotating(false);
    if (frame >= last) seek(0);
    setPlaybackError('');
    playingRef.current = true;
    setPlaying(true);
    try { await Promise.all([leftVideo.current?.play(), rightVideo.current?.play()]); }
    catch (error) {
      pause();
      if (!(error instanceof DOMException && error.name === 'AbortError')) setPlaybackError('Trình duyệt chưa phát được cả hai tệp.');
    }
  }

  function changeCamera(id: string, side: 'left' | 'right') {
    pause();
    setTarget(frame);
    setPlaybackError('');
    seekPending.current = {};
    if (side === 'left') {
      if (id === right?.id) { setRightId(left.id); setRightSeen(undefined); rightPosition.current = undefined; }
      setLeftId(id); setLeftSeen(undefined); leftPosition.current = undefined;
    } else {
      if (id === left.id && right) { setLeftId(right.id); setLeftSeen(undefined); leftPosition.current = undefined; }
      setRightId(id); setRightSeen(undefined); rightPosition.current = undefined;
    }
    setSelectedTrack('');
  }

  function addGuide(point: Point) {
    setGuides(previous => previous.length < 40 ? [...previous, point] : previous);
  }

  async function annotate(cameraId: string, sourceFrame: number, pixel: Point) {
    const epoch = annotationEpoch.current;
    setGroundStatus('Đang chiếu điểm tiếp đất…');
    try {
      const result = await readTwin('/twin/dt02-ground.json', projectedSchema, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cameraId, sourceFrame, pixel, plane: 'z=0' }),
      });
      if (epoch !== annotationEpoch.current) return;
      if (result.cameraId !== cameraId || Math.abs(result.world[2]) > 1e-9) throw new Error('Điểm trả về sai camera hoặc mặt phẳng.');
      setCameraMarkers(previous => ({ ...previous, [cameraId]: { frame: sourceFrame, pixel: result.pixel } }));
      addGuide([result.world[0], result.world[1]]);
      setGroundStatus('Đã chiếu điểm tiếp đất z=0. Điểm phản chiếu hiện trên khung ảnh gốc.');
    } catch (error) { if (epoch === annotationEpoch.current) setGroundStatus(error instanceof Error ? error.message : 'Chưa thể chiếu điểm này.'); }
  }

  function clearGuides() {
    annotationEpoch.current++;
    setGuides([]);
    setCameraMarkers({});
    setGroundStatus('');
  }

  function changeObject(next: ObjectGeometry) {
    const [x0, y0, x1, y1] = floorBounds;
    if (next.coordinates?.some(([x, y]) => x < x0 || x > x1 || y < y0 || y > y1)) {
      setNotice('Đỉnh ứng viên nằm ngoài miền tọa độ của nguồn.');
      return;
    }
    const changed = { ...next, footprint: next.coordinates, provenance: 'reconstructed', intendedUse: 'CANDIDATE_VISUALIZATION_ONLY',
      uncertainty: { status: 'UNQUANTIFIED', sources: ['USER_GEOMETRY_EDIT'] } };
    setDraft(objects.some(item => item.id === next.id) ? objects.map(item => item.id === next.id ? changed : item) : [...objects, changed]);
    setLayer(previous => ({ ...previous, approximate: true }));
    setNotice('');
  }

  function newObject() {
    let serial = 1;
    while (objects.some(item => item.id === 'candidate-' + serial)) serial++;
    const id = 'candidate-' + serial;
    setDraft([...objects, { id, type: 'display_table', label: 'Bàn trưng bày mới', coordinates: null, heightMetres: null,
      geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: false, provenance: 'reconstructed', method: 'MANUAL_EDITOR',
      intendedUse: 'CANDIDATE_VISUALIZATION_ONLY', siteId: geometry.scope.siteId, coordinateFrame: geometry.scope.coordinateFrame,
      geometryRevision: geometry.geometryRevision, evidence: [], uncertainty: { status: 'UNQUANTIFIED' } }]);
    setSelected(id);
    clearGuides();
  }

  async function save() {
    if (!candidate || !draft) return;
    if (draft.some(item => item.id.startsWith('candidate-') && !item.coordinates)) { setNotice('Hoàn tất đa giác mới trước khi lưu.'); return; }
    setPending(true);
    try {
      const response = await readTwin(candidateUrl, candidateSchema, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: candidate.revision, objects: draft }) });
      setSaved(response);
      setDraft(undefined);
      setNotice('Đã lưu bản ứng viên ' + response.revision + '.');
    } catch (error) {
      setNotice(error instanceof TwinError && error.status === 409 ? 'Bản ứng viên đã đổi. Tải bản đã lưu hoặc giữ chỉnh sửa hiện tại để đối chiếu.'
        : error instanceof Error ? error.message : 'Lưu bản ứng viên chưa thành công.');
    } finally { setPending(false); }
  }

  async function reload() {
    const result = await candidateQuery.refetch();
    if (result.isError || !result.data) { setNotice('Chưa tải được bản ứng viên.'); return; }
    setSaved(result.data);
    setDraft(undefined);
    clearGuides();
    setNotice('Đã tải bản ứng viên ' + result.data.revision + '.');
  }

  function selectObject(id: string) {
    setSelected(id);
    clearGuides();
  }

  const shownObjects = useMemo(() => objects.filter(item => item.analysisQualified ? layer.qualified : layer.approximate),
    [objects, layer.qualified, layer.approximate]);
  const diagnosticQuery = useQuery({ queryKey: ['research-site03-multiview'],
    queryFn: ({ signal }) => readTwin('/twin/site03-multiview-diagnostic.json', diagnosticSchema, { signal }), retry: false });
  const diagnostic = diagnosticQuery.data?.status === 'AVAILABLE' &&
    diagnosticQuery.data.baseGeometryRevision === geometry.geometryRevision ? diagnosticQuery.data : undefined;
  const [geometryView, setGeometryView] = useState<'baseline' | 'proposal' | 'editor'>('baseline');
  const [showPoints, setShowPoints] = useState(false);
  const [showLines, setShowLines] = useState(false);
  const activeDiagnostic = geometryView === 'proposal' ? diagnostic : undefined;
  const editing = !diagnostic || geometryView === 'editor';
  const comparisonObjects = useMemo(() => {
    if (editing) return shownObjects;
    const merged = new Map(geometry.objects.map(item => [item.id, item]));
    for (const item of activeDiagnostic?.objects ?? []) merged.set(item.id, item);
    return [...merged.values()].filter(item => item.analysisQualified ? layer.qualified : layer.approximate);
  }, [activeDiagnostic, editing, geometry.objects, layer.qualified, layer.approximate, shownObjects]);

  function importProposal() {
    if (!diagnostic || draft || pending || !candidate) return;
    const base = new Map(geometry.objects.map(item => [item.id, item]));
    const merged = new Map(objects.map(item => [item.id, item]));
    const shape = (item: ObjectGeometry) => JSON.stringify([item.label, item.type, item.coordinates, item.heightMetres]);
    let imported = 0;
    for (const proposed of diagnostic.objects) {
      const existing = merged.get(proposed.id);
      const original = base.get(proposed.id);
      if (existing && (!original || shape(existing) !== shape(original))) continue;
      if (proposed.coordinates && proposed.coordinates.length < 3) continue;
      merged.set(proposed.id, proposed);
      imported++;
    }
    if (imported) setDraft([...merged.values()]);
    setGeometryView('editor');
    setNotice(imported ? `Đã đưa ${imported} đối tượng đề xuất vào bản nháp để sửa và lưu.`
      : 'Bản nháp chưa có đối tượng mới từ đề xuất.');
  }
  const shownZones = useMemo(() => geometry.displayZones.filter(zone => zone.analysisQualified ? layer.qualified : layer.approximate),
    [geometry.displayZones, layer.qualified, layer.approximate]);
  const shownCameras = useMemo(() => layer.cameras ? geometry.cameras.filter(camera => camera.sensorId === 'sensor0') : noCameras, [geometry.cameras, layer.cameras]);
  const tracks = useMemo(() => selectedTrack && layer.tracks ?
    ([leftData.data, rightData.data] as const).flatMap((data, index) => {
      const current = index === 0 ? leftFrame : aligned ? rightFrame : undefined;
      return data && current ? trail(data.replay.frames, selectedTrack, current.index).map(points => ({ points, color: colors[index] })) : [];
    }) : [], [selectedTrack, layer.tracks, leftData.data, rightData.data, leftFrame, rightFrame, aligned]);
  const streamFrame = continuous.at(-1);
  const sourceFrames = inference ? [streamFrame] : [leftFrame, aligned ? rightFrame : undefined];
  const markers = sourceFrames.flatMap((item, index) => item?.boxes.flatMap((row, boxIndex) =>
    row.floorPoint ? [{ key: index + ':' + boxIndex, point: [row.floorPoint[0], row.floorPoint[1]] as Point, color: colors[index] }] : []) ?? []);
  const streamTrails = useMemo(() => {
    if (!inference || !layer.tracks) return [];
    const paths = new Map<string, { last: number; segments: Point[][] }>();
    for (const row of continuous) for (const box of row.boxes) {
      if (!box.localId || !box.floorPoint) continue;
      const track = paths.get(box.localId) ?? { last: -2, segments: [] };
      if (track.last + 1 !== row.index) track.segments.push([]);
      track.segments.at(-1)?.push([box.floorPoint[0], box.floorPoint[1]]);
      track.last = row.index;
      paths.set(box.localId, track);
    }
    return [...paths.values()].flatMap(track => track.segments.filter(points => points.length > 1).map(points => ({ points, color: colors[0] })));
  }, [continuous, inference, layer.tracks]);
  const trackChoices = useMemo(() => [leftData.data, rightData.data].flatMap(data => data ?
    [...new Set(data.replay.frames.flatMap(frame => frame.boxes.flatMap(box => box.localId ? [box.localId] : [])))] : []), [leftData.data, rightData.data]);
  const map: MapProps = {
    bounds: floorBounds, objects: comparisonObjects, zones: shownZones.length ? shownZones : noZones, cameras: shownCameras,
    coverage: layer.coverage ? geometry.coverage?.byCamera[scopedId] : undefined, cellSize: geometry.coverage?.cellSize ?? .5,
    heat: layer.heat && !inference ? heatData?.analysis.heat : undefined, marks: layer.people ? markers : [],
    tracks: inference ? streamTrails : tracks, guides,
    selected: selected || object?.id || '', showUnknown: layer.unknown, floorClick: annotating && !activeDiagnostic ? addGuide : undefined,
    onPick: selectObject, focus, revision: activeDiagnostic?.revision ??
      (editing && (draft || candidate?.revision) ? `${geometry.geometryRevision}/candidate-${candidate?.revision ?? 0}` : geometry.geometryRevision),
    diagnosticPoints: showPoints ? diagnostic?.points : undefined,
    diagnosticLines: showLines ? diagnostic?.lines : undefined,
    semanticPreview: !!activeDiagnostic || (editing && comparisonObjects.some(item => item.type === 'floor_surface')),
  };
  const errorOf = (error: unknown) => error instanceof Error ? error.message : undefined;
  const showGround = (cameraId: string, sourceFrame?: number) => cameraMarkers[cameraId]?.frame === sourceFrame ? cameraMarkers[cameraId] : undefined;
  return <section className="sc-card st-twin" aria-label="Digital Twin showroom Site03">
    <header className="sc-heading st-heading">
      <div><h2>Showroom Site03</h2><p>Video thực · Phiên 007 · Đồng mốc PTS</p></div>
      <div className="st-view">
        <Button aria-expanded={inspecting} onClick={() => { pause(); setInspecting(!inspecting); }}>
          {inspecting ? 'Đóng đối chiếu' : 'Đối chiếu camera'}
        </Button>
        <Button onClick={onReturn}>Về mặt bằng DT-01</Button>
      </div>
    </header>
    {inspecting && <RecoveryInspection cameras={cameras} initialCamera={left.id} frame={frame}
      objects={comparisonObjects} selected={map.selected} onGuide={addGuide}
      editableObjects={editing ? objects : comparisonObjects} readOnly={!editing}
      diagnosticPoints={map.diagnosticPoints} diagnosticLines={map.diagnosticLines}
      semanticPreview={map.semanticPreview}
      onSelect={selectObject} onChange={changeObject} onSave={() => void save()}
      canSave={!!candidate && !!draft && !pending} saveMessage={notice}/>}
    <div className="st-layout">
      <section className="st-spatial" aria-label="Không gian showroom">
        <div className="st-panel-title">
          <h3>Mặt bằng showroom</h3>
          <div className="st-view" role="group" aria-label="Góc nhìn không gian">
            <Button aria-pressed={view === '2d'} onClick={() => setView('2d')}><MapIcon size={15} aria-hidden/>2D</Button>
            <Button aria-pressed={view === '3d'} onClick={() => setView('3d')}><Box size={15} aria-hidden/>3D</Button>
          </div>
        </div>
        {view === '2d' ? <SemanticPlan {...map}/> : <SemanticScene {...map}/>}
        <p className="st-map-caption">Sàn đã tái dựng, vật thể ước lượng và miền lưới tham chiếu. Điểm và vệt người là ước lượng từ đáy khung phát hiện. Vệt ngắt khi thiếu điểm chiếu.</p>
        {diagnostic && <fieldset className="st-diagnostic">
          <legend>Hiển thị hình học Site03</legend>
          <div className="st-view" role="group" aria-label="Phiên bản hình học">
            <Button aria-pressed={geometryView === 'baseline'} onClick={() => { setAnnotating(false); setGeometryView('baseline'); }}>Mặt bằng phân tích</Button>
            <Button aria-pressed={geometryView === 'proposal'} onClick={() => { setAnnotating(false); setGeometryView('proposal'); }}>Mặt bằng đề xuất</Button>
            <Button aria-pressed={geometryView === 'editor'} onClick={() => setGeometryView('editor')}>Bản chỉnh sửa</Button>
          </div>
          <fieldset className="st-diagnostic-overlays">
            <legend>Lớp khảo sát độc lập</legend>
            <div className="st-checkboxes">
              <label><input type="checkbox" checked={showPoints} disabled={!diagnostic.points.length} onChange={event => setShowPoints(event.target.checked)}/>Đám mây điểm ({diagnostic.points.length})</label>
              <label><input type="checkbox" checked={showLines} disabled={!diagnostic.lines.length} onChange={event => setShowLines(event.target.checked)}/>Đường cấu trúc ({diagnostic.lines.length})</label>
            </div>
            {diagnostic.lines.length > 0 && <details><summary>Đường và mức xác minh</summary>
              <ul>{diagnostic.lines.map(line => <li key={line.id}>{line.label} · {line.qualification}</li>)}</ul>
            </details>}
          </fieldset>
          {activeDiagnostic && <>
            <p className="st-map-caption">{diagnostic.revision} · {diagnostic.objects.length} đối tượng đề xuất. Sàn sáng là phần mặt sàn đề xuất. Lưới nền chỉ miền tham chiếu.</p>
            <Button disabled={!!draft || !candidate || pending || !diagnostic.objects.length} onClick={importProposal}>Đưa đề xuất vào bản nháp</Button>
            {draft && <p className="st-map-caption">Lưu hoặc đặt lại thay đổi đang sửa trước khi đưa đề xuất vào bản nháp.</p>}
          </>}
          <p className="st-map-caption">Các chỉ số dùng mặt bằng phân tích đã niêm phong.</p>
        </fieldset>}
        <div className="st-layer-controls">
          {inference ? <p className="st-map-caption">Điểm và quỹ đạo lấy từ khung vừa suy luận. Heatmap chỉ hiển thị trong chế độ phát lại.</p> : <>
          <label>Nguồn mật độ và chỉ số<select aria-label="Nguồn mật độ và chỉ số" value={scopedId} onChange={event => setHeatId(event.target.value)}>
            <option value={left.id}>{left.id}</option>{right && <option value={right.id}>{right.id}</option>}
          </select></label>
          <label>Quỹ đạo camera<select aria-label="Quỹ đạo camera" value={selectedTrack} onChange={event => setSelectedTrack(event.target.value)}>
            <option value="">Chọn quỹ đạo</option>
            {trackChoices.map(id => <option key={id} value={id}>{shortCamera(id)} · {id.split(':').at(-1)}</option>)}
          </select></label>
          </>}
          <details><summary>Lớp hiển thị</summary><div className="st-checkboxes">
            {(Object.keys(layers) as (keyof typeof layers)[]).map(key => <label key={key}>
              <input type="checkbox" checked={layer[key]} onChange={event => setLayer({ ...layer, [key]: event.target.checked })}/>{layers[key]}
            </label>)}
          </div></details>
        </div>
      </section>
      <section className="st-replay" aria-label="Phát lại hai camera">
        <div className="st-panel-title"><h3>{inference ? 'Suy luận liên tục' : 'Bản ghi camera'}</h3>
          {!inference && <Status tone={aligned ? 'success' : 'neutral'}>
          {aligned ? 'Cùng mốc PTS' : 'Đang đối chiếu mốc'}
        </Status>}</div>
        <div className="st-source-mode" role="group" aria-label="Nguồn dữ liệu không gian">
          <Button aria-pressed={!inference} onClick={() => { setInference(false); setContinuous([]); }}>Bản ghi đồng PTS</Button>
          <Button aria-pressed={inference} disabled={!cameras.some(camera => camera.id === 'C0001056_v2')}
            onClick={() => { pause(); setAnnotating(false); setInference(true); }}>Suy luận từ tệp</Button>
        </div>
        {inference && <RecoveryInference cameraId="C0001056_v2" boxes={layer.boxes} frame={streamFrame}
          onFrame={value => setContinuous(previous => value ? [...previous.slice(-89), value] : [])}/>}
        <div hidden={inference}>
        <div className="st-camera-grid" data-aligned={aligned}>
          <SemanticCamera key={left.id + '-left'} camera={left} options={cameras} label="Camera A" video={leftVideo}
            current={leftFrame} time={leftSeen?.time} boxes={layer.boxes} selectedTrack={selectedTrack} selectedCamera={focus === left.id}
            annotation={showGround(left.id, leftFrame?.index)} ready={leftReady === left.id} error={errorOf(leftData.error)}
            onCamera={id => changeCamera(id, 'left')} onPresented={value => present(value, 'left')} onReady={value => cameraReady(left.id, value, 'left')}
            onTrack={setSelectedTrack} onInspect={() => setFocus(focus === left.id ? undefined : left.id)}
            onAnnotate={annotating && !playing && leftFrame?.processed ? pixel => void annotate(left.id, leftFrame.index, pixel) : undefined}/>
          {right && <SemanticCamera key={right.id + '-right'} camera={right} options={cameras} label="Camera B" video={rightVideo}
            current={rightFrame} time={rightSeen?.time} boxes={layer.boxes} selectedTrack={selectedTrack} selectedCamera={focus === right.id}
            annotation={showGround(right.id, rightFrame?.index)} ready={rightReady === right.id} error={errorOf(rightData.error)}
            onCamera={id => changeCamera(id, 'right')} onPresented={value => present(value, 'right')} onReady={value => cameraReady(right.id, value, 'right')}
            onTrack={setSelectedTrack} onInspect={() => setFocus(focus === right.id ? undefined : right.id)}
            onAnnotate={annotating && !playing && rightFrame?.processed ? pixel => void annotate(right.id, rightFrame.index, pixel) : undefined}/>}
        </div>
        {playbackError && <p role="alert">{playbackError}</p>}
        <PlaybackBar label="Mốc phát lại Site03" stamp={`Khung ${frame}`} detail={leftFrame ? 'PTS ' + leftFrame.pts : undefined} sliderStep={1}
          controller={{ time: frame, start: 0, end: ready ? last : 0, playing, speed, pause, seek, toggle: () => void toggle(),
            restart: () => seek(0), step: direction => seek(frame + (direction ?? 1)), setSpeed: value => {
              setSpeed(value);
              for (const node of [leftVideo.current, rightVideo.current]) if (node) node.playbackRate = value;
            } }}/>
        <p className="st-map-caption">Đồng mốc trong tệp. Đồng bộ vật lý giữa camera chưa được xác minh.</p>
        </div>
      </section>
    </div>
    <div className="st-detail">
      {editing && <SemanticEditor object={object} objects={objects} selected={object?.id ?? ''} candidate={candidate} dirty={!!draft} saving={pending}
        saveMessage={notice || (candidateQuery.isError ? 'Chưa mở được kho bản ứng viên.' : '')}
        guides={guides} annotating={annotating} groundStatus={groundStatus} onSelect={selectObject} onNew={newObject}
        onChange={changeObject} onSave={() => void save()} onReset={() => { setDraft(undefined); setNotice('Đã đặt lại thay đổi chưa lưu.'); clearGuides(); }}
        onReload={() => void reload()} onAnnotate={value => { pause(); setAnnotating(value); if (value) setView('2d'); }} onClearGuides={clearGuides}/>}
      {!inference && <BehaviorSummary data={heatData} cameraId={scopedId} selected={object?.id}/>}
    </div>
    <details className="st-source-notes"><summary>Nguồn và giới hạn</summary>
      <p>Perceive Site03 · {geometry.scope.coordinateFrame} · mét · mặt phẳng z=0 theo nguồn.</p>
      <p>{model.mode} · đồng bộ vật lý {model.physicalSynchronization} · {geometry.geometryRevision}</p>
      <p>Mã quỹ đạo chỉ dùng trong một camera. Chỉ số của từng camera có thể phản ánh cùng người ở vùng chồng lấp.</p>
      <p>Vùng phủ chiếu theo hiệu chuẩn cần được đọc cùng các vùng chưa xác định hoặc bị che.</p>
    </details>
  </section>;
}

function BehaviorSummary({ data, cameraId, selected }: { data?: Replay; cameraId: string; selected?: string }) {
  const analysis = data?.analysis;
  const engagement = analysis?.engagement;
  const zoneRows = engagement ? [...engagement.qualified, ...engagement.exploratory] : [];
  const displayed = zoneRows.filter(zone => zone.objectId === selected);
  return <section className="st-behavior" aria-label="Hiện diện theo camera">
    <h3>Hiện diện camera {shortCamera(cameraId)}</h3>
    {analysis && <>
      <dl className="st-metrics">
        <div><dt>Điểm chiếu cao nhất / khung</dt><dd>{number(analysis.occupancy.peak)}</dd></div>
        <div><dt>Quỹ đạo·giây</dt><dd>{number(analysis.heat.seconds)}</dd></div>
        <div><dt>Mật độ cực đại / ô {number(analysis.heat.cellSize)} m</dt><dd>{number(analysis.heat.maxValue)}</dd></div>
      </dl>
      <h4>Vùng trưng bày</h4>
      {engagement?.qualified.length === 0 && <p>Chưa có vùng trưng bày đủ điều kiện phân tích.</p>}
      {(displayed.length ? displayed : zoneRows).map(row => <div key={row.id} data-display-zone={row.id} className="st-zone-summary">
        <strong>{row.label}</strong><Status tone={engagement?.qualified.includes(row) ? 'success' : 'warning'}>
          {engagement?.qualified.includes(row) ? 'Đủ điều kiện' : 'Thăm dò'}
        </Status>
        <p>Tiếp cận {row.approaches} · Đi qua {row.passes} · Dừng gần {row.stops} · {number(row.observedSeconds)} giây quan sát</p>
      </div>)}
      <details><summary>Khoảng dừng, chuyển vùng và đường đi</summary>
        <pre>{JSON.stringify({ dwell: analysis.dwell, transitions: analysis.transitions, fragments: analysis.fragments }, null, 2)}</pre>
      </details>
    </>}
  </section>;
}

import { useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, ErrorState, Loading, Status, number } from '../ui/primitives';
import { CalibratedScene, type MapProps } from './SemanticMap';
import { inspectCamera, type Inspection, type Landmark, type WorldPoint } from './recoveryData';
import { projectedSchema, readTwin, TwinError, type Camera, type ObjectGeometry, type Point } from './semanticTwinData';

const noLandmarks: Landmark[] = [];
type Anchor = { cameraId: string; frame: number; pixel: Point; world: WorldPoint };
type Pair = { anchor: Anchor; target: { cameraId: string; frame: number; pixel: Point } };
type Props = {
  cameras: Camera[]; initialCamera: string; frame: number; objects: ObjectGeometry[]; selected: string;
  editableObjects: ObjectGeometry[]; onSelect: (id: string) => void; onChange: (object: ObjectGeometry) => void;
  onSave: () => void; canSave: boolean; saveMessage: string; readOnly?: boolean;
  onGuide: (point: Point) => void;
} & Pick<MapProps, 'diagnosticPoints' | 'diagnosticLines' | 'semanticPreview'>;

export function RecoveryInspection({ cameras, initialCamera, frame, objects, selected, editableObjects,
  onSelect, onChange, onSave, canSave, saveMessage, onGuide, diagnosticPoints, diagnosticLines, semanticPreview, readOnly = false }: Props) {
  const [source, setSource] = useState({ cameraId: initialCamera, frame });
  const [frameInput, setFrameInput] = useState(frame);
  const [mode, setMode] = useState<'anchor' | 'target'>();
  const [anchor, setAnchor] = useState<Anchor>();
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [notice, setNotice] = useState('');
  const [isolate, setIsolate] = useState(false);
  const editable = editableObjects.find(object => object.id === selected);
  const shownObjects = isolate && editable ? [editable] : objects;
  const running = useRef(false);
  const targetPairs = pairs.filter(pair => pair.target.cameraId === source.cameraId && pair.target.frame === source.frame);
  const landmarks = targetPairs.length ? targetPairs.map(pair => ({
    id: 'moc-' + (pairs.indexOf(pair) + 1), world: pair.anchor.world, observed: pair.target.pixel,
  })) : noLandmarks;
  const key = ['recovery-camera', source.cameraId, source.frame,
    shownObjects.map(({ id, coordinates, heightMetres, analysisQualified }) => [id, coordinates, heightMetres, analysisQualified]), landmarks];
  const data = useQuery({
    queryKey: key, queryFn: ({ signal }) => inspectCamera(source.cameraId, source.frame, shownObjects, landmarks, signal),
    // A previous camera request may still be releasing the single local worker.
    retry: (attempt, error) => attempt < 4 && error instanceof TwinError && error.status === 429,
    retryDelay: attempt => 350 * (attempt + 1),
    staleTime: 0,
  });
  const reference = data.data;
  const camera = cameras.find(row => row.id === source.cameraId);
  const max = (camera?.frameCount ?? 1) - 1;

  function changeReference(cameraId: string, selectedFrame: number) {
    const limit = (cameras.find(row => row.id === cameraId)?.frameCount ?? 1) - 1;
    const clamped = Math.min(limit, Math.max(0, Math.floor(selectedFrame)));
    setFrameInput(clamped);
    setSource({ cameraId, frame: clamped });
    setNotice('');
  }

  async function pick(pixel: Point) {
    if (!mode || !reference || running.current) return;
    if (mode === 'target') {
      if (!anchor || anchor.cameraId === reference.cameraId) {
        setNotice('Chọn camera khác để đánh dấu cùng mốc tiếp đất.');
        return;
      }
      if (anchor.frame !== reference.sourceFrame) {
        setNotice('Chọn cùng mốc khung nguồn với ảnh đã đánh dấu.');
        return;
      }
      setPairs(previous => [...previous.slice(-15), { anchor, target: { cameraId: reference.cameraId, frame: reference.sourceFrame, pixel } }]);
      setMode(undefined);
      setNotice('Đã ghi mốc đối chiếu thủ công. Kiểm tra chênh lệch trên ảnh camera hiện tại.');
      return;
    }
    running.current = true;
    setNotice('Đang chiếu mốc tiếp đất xuống z=0…');
    try {
      const projected = await readTwin('/twin/dt02-ground.json', projectedSchema, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cameraId: reference.cameraId, sourceFrame: reference.sourceFrame, pixel, plane: 'z=0' }),
      });
      if (projected.cameraId !== reference.cameraId || Math.abs(projected.world[2]) > 1e-9) throw new Error('Điểm trả về sai camera hoặc mặt phẳng.');
      setAnchor({ cameraId: reference.cameraId, frame: reference.sourceFrame, pixel, world: projected.world });
      setMode(undefined);
      setNotice('Đã chiếu mốc nguồn. Đổi camera để chọn cùng mốc.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Chưa chiếu được điểm đã chọn.');
    } finally { running.current = false; }
  }

  const marked = anchor?.cameraId === reference?.cameraId && anchor?.frame === reference?.sourceFrame ? anchor?.pixel : undefined;
  const values = reference?.landmarks.flatMap(row => row.residualPixels === null ? [] : [row.residualPixels]).sort((a, b) => a - b) ?? [];
  const middle = values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2 : undefined;
  return <section className="st-recovery" aria-label="Đối chiếu hình học qua camera">
    <div className="st-inspector-head"><div><h3>Đối chiếu qua camera</h3><p>Ảnh gốc, ảnh đã hiệu chỉnh méo và góc nhìn 3D dùng cùng pose và mặt phẳng ảnh đã hiệu chỉnh.</p></div></div>
    <div className="st-recovery-toolbar">
      <label>Camera đối chiếu<select aria-label="Camera đối chiếu" value={source.cameraId}
        onChange={event => changeReference(event.target.value, source.frame)}>
        {cameras.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}
      </select></label>
      <form onSubmit={event => { event.preventDefault(); changeReference(source.cameraId, frameInput); }}>
        <label>Khung nguồn<input type="number" min={0} max={max} value={frameInput}
          onChange={event => setFrameInput(event.target.valueAsNumber || 0)}/></label>
        <Button type="submit">Mở khung</Button>
      </form>
      <Button onClick={() => changeReference(source.cameraId, frame)}>Dùng mốc phát lại</Button>
      {reference && <Status>Khung {reference.sourceFrame} · PTS {reference.pts}</Status>}
    </div>
    <div className="st-recovery-toolbar">
      <label>Đối tượng chiếu<select aria-label="Đối tượng chiếu" value={selected} onChange={event => onSelect(event.target.value)}>
        {!editable && <option value="">Chọn đối tượng</option>}
        {editableObjects.map(object => <option key={object.id} value={object.id}>{object.id} · {object.label}</option>)}
      </select></label>
      <label className="st-wire-isolate"><input type="checkbox" checked={isolate} onChange={event => setIsolate(event.target.checked)}/>Chỉ hiện đối tượng đã chọn</label>
      {!readOnly && <Button disabled={!canSave} onClick={onSave}>Lưu ứng viên từ đối chiếu</Button>}
    </div>
    {!readOnly && editable?.coordinates && editable.coordinates.length >= 3 &&
      <ObjectTransform key={JSON.stringify([editable.id, editable.coordinates, editable.heightMetres])}
        object={editable} coordinates={editable.coordinates} onChange={onChange}/>}
    {saveMessage && <p role="status">{saveMessage}</p>}
    {readOnly && <p className="st-map-caption">Chọn Bản chỉnh sửa để thay đổi hoặc lưu hình học.</p>}
    {data.isPending && <Loading label="Đang dựng ảnh đối chiếu theo hiệu chuẩn…"/>}
    {data.isError && <ErrorState error={data.error} onRetry={() => void data.refetch()}/>}
    {reference && <div className="st-compare" data-camera={reference.cameraId} data-frame={reference.sourceFrame} data-pts={reference.pts}>
      <InspectionImage view={reference} kind="native" title="Ảnh gốc và chiếu ngược" selected={selected} anchor={marked} onPick={mode ? point => void pick(point) : undefined}/>
      <InspectionImage view={reference} kind="rectified" title="Ảnh hiệu chỉnh méo" selected={selected}/>
      <figure><figcaption>Góc nhìn 3D hiệu chuẩn</figcaption>
        <CalibratedScene view={reference} objects={shownObjects} selected={selected}
          diagnosticPoints={diagnosticPoints} diagnosticLines={diagnosticLines} semanticPreview={semanticPreview}/></figure>
    </div>}
    <p className="st-map-caption">Xanh lam là hình học đủ điều kiện. Nét cam đứt là hình học ước lượng hoặc ứng viên. Góc nhìn 3D dùng cùng nội tại với ảnh hiệu chỉnh méo.</p>
    <div className="st-recovery-toolbar st-landmark-tools">
      <Button disabled={!reference} aria-pressed={mode === 'anchor'} onClick={() => setMode(mode === 'anchor' ? undefined : 'anchor')}>Đánh dấu mốc tiếp đất</Button>
      <Button disabled={!reference || !anchor || source.cameraId === anchor.cameraId || source.frame !== anchor.frame}
        aria-pressed={mode === 'target'} onClick={() => setMode(mode === 'target' ? undefined : 'target')}>Đánh dấu mốc tương ứng</Button>
      {!readOnly && <Button disabled={!anchor} onClick={() => { if (anchor) onGuide([anchor.world[0], anchor.world[1]]); }}>Thêm mốc vào bộ sửa đa giác</Button>}
      <Button disabled={!anchor && !pairs.length} onClick={() => { setAnchor(undefined); setPairs([]); setMode(undefined); setNotice(''); }}>Xóa mốc</Button>
    </div>
    {mode && <p role="status">{mode === 'anchor'
      ? 'Chọn mốc tiếp đất z=0 trên ảnh gốc. Chọn góc có thể nhận ra ở camera khác.'
      : 'Chọn cùng mốc vật lý trên ảnh gốc của camera đối chiếu.'}</p>}
    {notice && <p role="status">{notice}</p>}
    {anchor && <p className="st-map-caption">Mốc nguồn {anchor.cameraId}, khung {anchor.frame} · X {number(anchor.world[0])} m · Y {number(anchor.world[1])} m.</p>}
    {reference?.landmarks.length ? <details open><summary>Sai lệch mốc ảnh thủ công</summary>
      <p>{values.length}/{reference.landmarks.length} mốc chiếu được. Trung vị {number(middle)} px · Trung bình {number(values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined)} px · Lớn nhất {number(values.at(-1))} px.</p>
      <ul>{reference.landmarks.map(row => <li key={row.id}>{row.id}: {row.residualPixels === null ? 'Không chiếu được' : number(row.residualPixels) + ' px'}</li>)}</ul>
      <p className="st-map-caption">Đây là sai lệch ảnh giữa camera do người dùng đánh dấu. Sai số vị trí vật lý chưa được đo.</p>
    </details> : null}
  </section>;
}

function ObjectTransform({ object, coordinates, onChange }: {
  object: ObjectGeometry; coordinates: Point[]; onChange: (object: ObjectGeometry) => void;
}) {
  const [error, setError] = useState('');
  const [cx, cy] = coordinates.reduce(([x, y], point) => [x + point[0] / coordinates.length, y + point[1] / coordinates.length], [0, 0]);
  const edges = coordinates.map(([x, y], index) => {
    const next = coordinates[(index + 1) % coordinates.length];
    return { x: next[0] - x, y: next[1] - y, length: Math.hypot(next[0] - x, next[1] - y) };
  });
  const axis = edges.reduce((longest, edge) => edge.length > longest.length ? edge : longest);
  const angle = (Math.atan2(axis.y, axis.x) + Math.PI * 2) % Math.PI;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const local = coordinates.map(([x, y]) => [(x - cx) * cos + (y - cy) * sin, -(x - cx) * sin + (y - cy) * cos]);
  const extent = (axisIndex: number) => Math.max(...local.map(point => point[axisIndex])) - Math.min(...local.map(point => point[axisIndex]));
  const length = extent(0), width = extent(1);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (width <= 0.00001 || length <= 0.00001) { setError('Đa giác cần có diện tích để đổi kích thước.'); return; }
    const data = new FormData(event.currentTarget);
    const x = Number(data.get('x')), y = Number(data.get('y'));
    const newLength = Number(data.get('length')), newWidth = Number(data.get('width'));
    const theta = Number(data.get('angle')) * Math.PI / 180;
    const c = Math.cos(theta), s = Math.sin(theta);
    const value = data.get('height');
    const footprint: Point[] = local.map(([u, v]) => [
      x + u * newLength / length * c - v * newWidth / width * s,
      y + u * newLength / length * s + v * newWidth / width * c,
    ]);
    const heightMetres = value === '' ? null : Number(value);
    if (heightMetres === object.heightMetres && footprint.every((point, i) =>
      Math.hypot(point[0] - coordinates[i][0], point[1] - coordinates[i][1]) < 1e-8)) return;
    onChange({ ...object, coordinates: footprint, heightMetres, geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: false });
    setError('');
  }
  return <form className="st-camera-transform" onSubmit={apply}>
    <label>Tâm X (m)<input name="x" type="number" step="any" required defaultValue={cx}/></label>
    <label>Tâm Y (m)<input name="y" type="number" step="any" required defaultValue={cy}/></label>
    <label>Hướng (°)<input name="angle" type="number" step="any" min="-360" max="360" required defaultValue={angle * 180 / Math.PI}/></label>
    <label>Dài theo cạnh chính (m)<input name="length" type="number" step="any" min=".001" required defaultValue={length}/></label>
    <label>Rộng (m)<input name="width" type="number" step="any" min=".001" required defaultValue={width}/></label>
    <label>Cao (m)<input name="height" type="number" step="any" min="0" max="6" defaultValue={object.heightMetres ?? ''} placeholder="Chưa rõ"/></label>
    <Button type="submit">Chiếu lại ứng viên</Button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function InspectionImage({ view, title, kind, onPick, anchor, selected }: {
  view: Inspection; title: string; kind: 'native' | 'rectified'; onPick?: (point: Point) => void; anchor?: Point; selected: string;
}) {
  const asset = view[kind];
  return <figure>
    <figcaption>{title}</figcaption>
    <div className="st-recovery-image" style={{ aspectRatio: asset.width / asset.height }}>
      <img src={asset.url} width={asset.width} height={asset.height} alt={`${title} ${view.cameraId}, khung ${view.sourceFrame}`}/>
      <svg viewBox={`0 0 ${asset.width} ${asset.height}`} className={onPick ? 'st-annotating' : undefined} aria-label={'Dây chiếu ' + view.cameraId}
        onClick={event => {
          const matrix = event.currentTarget.getScreenCTM();
          if (!matrix || !onPick) return;
          const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
          onPick([x, y]);
        }}>
        {view.objects.map(object => <g key={object.id} data-wire-object={object.id} data-selected={object.id === selected}
          className={object.analysisQualified ? 'st-wire-qualified' : 'st-wire-approximate'}>
          {object.edges.flatMap((edge, index) => edge[kind].map((segment, part) => segment.length > 1 &&
            <polyline key={index + '/' + part} points={segment.map(point => point.join(',')).join(' ')}/>))}
        </g>)}
        {anchor && <circle cx={anchor[0]} cy={anchor[1]} r="6" className="st-landmark-observed"/>}
        {view.landmarks.map(row => {
          const projected = kind === 'native' ? row.pixel : row.rectified;
          return <g key={row.id} data-landmark={row.id}>
            {kind === 'native' && <circle cx={row.observed[0]} cy={row.observed[1]} r="6" className="st-landmark-observed"/>}
            {projected && <circle cx={projected[0]} cy={projected[1]} r="5" className="st-landmark-projected"/>}
            {kind === 'native' && projected && <line x1={row.observed[0]} y1={row.observed[1]} x2={projected[0]} y2={projected[1]} className="st-landmark-error"/>}
          </g>;
        })}
      </svg>
    </div>
  </figure>;
}

import { useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Camera, FileDown, FolderOpen, Plus, Save } from 'lucide-react';
import { Button, Loading, Status } from '../ui/primitives';
import { StudioDesign } from './StudioDesign';
import { StudioCamera } from './StudioCamera';
import { StudioInference } from './StudioInference';
import { RecoveryInspection } from './RecoveryInspection';
import { candidateSchema, manifestSchema, readTwin, type Heat } from './semanticTwinData';
import { diagnosticSchema } from './multiviewDiagnostic';
import type { MapProps } from './SemanticMap';
import type { StudioAsset, StudioCameraRecord, StudioDesignData, StudioStore, StudioStoreSummary } from './studioTypes';
import './semanticTwin.css';
import './studio.css';

const storeUrl = '/studio/stores';
const localFrame = { unit: 'metre', floorZ: 0, frame: 'store-local-xy' } as const;
const noMarks: MapProps['marks'] = [];
const assetTypes: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4' };
const synthetic: StudioDesignData = {
  bounds: [0, 0, 8, 6],
  objects: [
    { id: 'floor-1', label: 'Sàn mẫu 8 × 6 m', type: 'floor_surface', coordinates: [[0, 0], [8, 0], [8, 6], [0, 6]],
      heightMetres: 0, geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: false },
    { id: 'shelf-1', label: 'Kệ mẫu', type: 'shelving', coordinates: [[.6, 4.25], [2.4, 4.25], [2.4, 4.75], [.6, 4.75]],
      heightMetres: 1.65, geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: false,
      parametric: { kind: 'shelving', center: [1.5, 4.5], width: 1.8, depth: .5, angleDegrees: 0 } },
  ],
};
const originLabels = { real: 'Không gian thực · chờ nghiệm thu', synthetic: 'Mẫu giả lập', reconstructed: 'Site03 · ứng viên tái dựng' };

async function studioRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const problem = await response.json().catch(() => undefined);
    throw new Error(problem?.error ?? 'Không tải được cấu hình Studio.');
  }
  return response.json();
}

type History = { present: StudioStore; undo: StudioStore[]; redo: StudioStore[] };
type Edit = { type: 'edit' | 'open' | 'sync'; value: StudioStore }
  | { type: 'undo' | 'redo' | 'close' };
function reduceHistory(history: History | undefined, action: Edit): History | undefined {
  if (action.type === 'close') return undefined;
  if (action.type === 'open') return { present: action.value, undo: [], redo: [] };
  if (!history) return history;
  const { present, undo, redo } = history;
  if (action.type === 'edit') {
    if (JSON.stringify(action.value) === JSON.stringify(present)) return history;
    return { present: action.value, undo: [...undo.slice(-49), present], redo: [] };
  }
  if (action.type === 'sync') {
    const revision = action.value.revision;
    const promote = (value: StudioStore) => ({ ...value, revision });
    return { present: action.value, undo: undo.map(promote), redo: redo.map(promote) };
  }
  if (action.type === 'undo' && undo.length) return { present: undo.at(-1)!, undo: undo.slice(0, -1), redo: [present, ...redo] };
  if (action.type === 'redo' && redo.length) return { present: redo[0], undo: [...undo, present], redo: redo.slice(1) };
  return history;
}

function freshStore(id: string, name: string, provenance: 'real' | 'synthetic', workflow: 'measured' | 'camera-assisted',
  width: number, depth: number): StudioStore {
  return { id, name, provenance, workflow, revision: 0, schemaVersion: 1, coordinateSystem: localFrame, cameras: [],
    design: provenance === 'synthetic' ? structuredClone(synthetic) : { bounds: [0, 0, width, depth], objects: [] } };
}

export function Studio({ onReview }: { onReview: () => void }) {
  const [history, dispatch] = useReducer(reduceHistory, undefined);
  const store = history?.present;
  const currentStore = useRef(store);
  currentStore.current = store;
  const [savedValue, setSavedValue] = useState('');
  const dirty = Boolean(store && savedValue !== JSON.stringify(store));
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const [newMode, setNewMode] = useState<StudioStore['workflow']>('measured');
  const [isSynthetic, setSynthetic] = useState(false);
  const [openId, setOpenId] = useState('');
  const [cameraId, setCameraId] = useState('');
  const [cameraInput, setCameraInput] = useState('');
  const [selected, setSelected] = useState('');
  const [showPoints, setShowPoints] = useState(false);
  const [showLines, setShowLines] = useState(true);
  const [showHeat, setShowHeat] = useState(true);
  const [observation, setObservation] = useState<{ marks: MapProps['marks']; heat?: Heat }>();
  const cameraSection = useRef<HTMLElement>(null);
  const stores = useQuery({ queryKey: ['studio-stores'], queryFn: () => studioRequest<StudioStoreSummary[]>(storeUrl), retry: false });
  const siteEnabled = store?.workflow === 'site03-candidate';
  const site03 = useQuery({ queryKey: ['studio-site03-twin'], queryFn: ({ signal }) => readTwin('/twin/dt02.json', manifestSchema, { signal }),
    enabled: Boolean(siteEnabled), retry: false });
  const preview = useQuery({ queryKey: ['studio-site03-preview'], queryFn: ({ signal }) =>
    readTwin('/twin/site03-multiview-diagnostic.json', diagnosticSchema, { signal }), enabled: Boolean(siteEnabled), retry: false });
  const diagnostic = preview.data?.status === 'AVAILABLE' && preview.data.baseGeometryRevision === store?.site03?.baseGeometryRevision &&
    (!store?.site03?.candidateRevision || store.site03.candidateRevision === preview.data.revision) ? preview.data : undefined;
  const camera = store?.cameras.find(item => item.id === cameraId) ?? store?.cameras[0];
  const referenceCamera = site03.data?.geometry.geometryRevision === store?.site03?.baseGeometryRevision
    ? site03.data?.cameras[0] : undefined;
  const streamReady = Boolean(!dirty && store?.revision && camera?.video);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function open(value: StudioStore, saved: boolean) {
    dispatch({ type: 'open', value });
    setSavedValue(saved ? JSON.stringify(value) : '');
    setCameraId(value.cameras[0]?.id ?? '');
    setSelected('');
    setObservation(undefined);
    setNotice(saved ? 'Đã mở bản lưu ' + value.revision + '.' : '');
  }

  async function perform(operation: () => Promise<void>) {
    setWorking(true);
    setProblem('');
    try { await operation(); }
    catch (error) { setProblem(error instanceof Error ? error.message : 'Thao tác Studio thất bại.'); }
    finally { setWorking(false); }
  }

  function update(next: StudioStore) {
    setObservation(undefined);
    dispatch({ type: 'edit', value: next });
  }

  function newStore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const id = String(fields.get('store-id')).trim();
    const name = String(fields.get('store-name')).trim();
    if (!name) { setProblem('Nhập tên cửa hàng.'); return; }
    void perform(async () => {
      const available = await stores.refetch({ throwOnError: true });
      if (available.data?.some(item => item.id === id)) throw new Error('Mã cửa hàng đã tồn tại. Mở bản lưu hoặc chọn mã mới.');
      if (newMode !== 'site03-candidate') {
        open(freshStore(id, name, isSynthetic ? 'synthetic' : 'real', newMode,
          Number(fields.get('width')), Number(fields.get('depth'))), false);
        return;
      }
      const [model, previous, reconstruction] = await Promise.all([
        readTwin('/twin/dt02.json', manifestSchema),
        readTwin('/twin/dt02-candidate.json', candidateSchema).catch(() => undefined),
        readTwin('/twin/site03-multiview-diagnostic.json', diagnosticSchema).catch(() => undefined),
      ]);
      const base = model.geometry;
      const edited = previous?.baseGeometryRevision === base.geometryRevision && previous.objects.length ? previous.objects : base.objects;
      const proposal = reconstruction?.status === 'AVAILABLE' && reconstruction.baseGeometryRevision === base.geometryRevision
        ? reconstruction : undefined;
      const baseObjects = new Map(base.objects.map(object => [object.id, object]));
      const objects = new Map(edited.map(object => [object.id, { ...object, analysisQualified: false }]));
      const shape = (item?: StudioDesignData['objects'][number]) => JSON.stringify(item &&
        [item.label, item.type, item.coordinates, item.heightMetres]);
      for (const item of proposal?.objects ?? []) {
        const prior = objects.get(item.id);
        if (!prior || shape(prior) === shape(baseObjects.get(item.id))) objects.set(item.id, item);
      }
      open({ id, name, schemaVersion: 1, revision: 0, workflow: 'site03-candidate', provenance: 'reconstructed',
        coordinateSystem: { ...localFrame, frame: 'dataset_world' }, cameras: [],
        design: { bounds: base.bounds, objects: [...objects.values()] },
        site03: { baseGeometryRevision: base.geometryRevision, ...(proposal ? { candidateRevision: proposal.revision } : {}) } }, false);
    });
  }

  function save() {
    if (!store) return;
    void perform(async () => {
      const value = await studioRequest<StudioStore>(storeUrl, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(store) });
      dispatch({ type: 'sync', value });
      setSavedValue(JSON.stringify(value));
      setNotice('Đã lưu phiên bản ' + value.revision + '.');
      void stores.refetch();
    });
  }

  function reopen() {
    const id = openId;
    if (!id) return;
    void perform(async () => open(await studioRequest<StudioStore>(storeUrl + '?' + new URLSearchParams({ storeId: id })), true));
  }

  function addCamera(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!store) return;
    const id = cameraInput.trim();
    if (store.cameras.some(item => item.id === id)) { setProblem('Mã camera đã tồn tại trong cửa hàng.'); return; }
    const next: StudioCameraRecord = { id, sourceType: 'local-file', width: 1920, height: 1080, fps: 30, coverageNotes: '' };
    update({ ...store, cameras: [...store.cameras, next] });
    setCameraId(id);
    setCameraInput('');
    setProblem('');
  }

  async function attach(kind: 'reference' | 'video', file: File, provenance: 'real' | 'synthetic') {
    if (!store || !camera) throw new Error('Chọn camera để gắn tệp.');
    const query = new URLSearchParams({ kind, storeId: store.id, cameraId: camera.id, name: file.name, provenance });
    return studioRequest<StudioAsset>('/studio/asset?' + query, { method: 'POST', body: file,
      headers: { 'Content-Type': assetTypes[file.name.split('.').at(-1)?.toLowerCase() ?? ''] ?? file.type } });
  }

  function exportStore() {
    if (!store) return;
    const json = JSON.stringify(store, null, 2);
    const blob = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = blob;
    link.download = store.id + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(blob), 1000);
  }

  return <div className="studio-workspace" data-studio-store={store?.id} data-studio-revision={store?.revision}>
    {problem && <p role="alert" className="studio-problem">{problem}</p>}
    {notice && <p role="status" className="studio-notice">{notice}</p>}
    {!store ? <div className="studio-launch">
      <section className="studio-launch-create" aria-labelledby="studio-create-heading">
        <h2 id="studio-create-heading">Tạo cấu hình cửa hàng</h2>
        <form onSubmit={newStore}>
          <label>Phương pháp dựng<select value={newMode} onChange={event => setNewMode(event.currentTarget.value as StudioStore['workflow'])}>
            <option value="measured">Dựng theo kích thước đo</option>
            <option value="camera-assisted">Vẽ với ảnh camera</option>
            <option value="site03-candidate">Mở ứng viên AI Site03</option>
          </select></label>
          <label>Tên cửa hàng<input name="store-name" placeholder="Phòng trưng bày" maxLength={120} required/></label>
          <label>Mã cửa hàng<input name="store-id" placeholder="phong-trung-bay" pattern="[a-z0-9][a-z0-9_\-]{0,63}" required /></label>
          {newMode !== 'site03-candidate' && <>
            <label className="studio-check"><input type="checkbox" checked={isSynthetic} onChange={event => setSynthetic(event.currentTarget.checked)}/>
              Dùng mặt bằng mẫu giả lập 8 × 6 m</label>
            {!isSynthetic && <div className="studio-dimensions">
              <label>Rộng vùng vẽ (m)<input name="width" type="number" min=".5" max="100" step=".01" defaultValue="8" required/></label>
              <label>Sâu vùng vẽ (m)<input name="depth" type="number" min=".5" max="100" step=".01" defaultValue="6" required/></label>
            </div>}
          </>}
          <Button variant="primary" type="submit" disabled={working}><Plus size={17}/> Tạo bản nháp</Button>
        </form>
      </section>
      <section className="studio-launch-open" aria-labelledby="studio-open-heading">
        <h2 id="studio-open-heading">Mở bản lưu</h2>
        {stores.isPending ? <Loading/> : stores.isError ? <p role="alert">Không đọc được danh sách cửa hàng.</p>
          : !stores.data?.length ? <p>Chưa có cửa hàng đã lưu.</p> : <div className="studio-open-controls">
            <label>Cửa hàng<select value={openId} onChange={event => setOpenId(event.currentTarget.value)}>
              <option value="">Chọn cửa hàng</option>
              {stores.data.map(row => <option key={row.id} value={row.id}>{row.name} · bản {row.revision}</option>)}
            </select></label>
            <Button disabled={!openId || working} onClick={reopen}><FolderOpen size={17}/> Mở cửa hàng</Button>
          </div>}
      </section>
    </div> : <fieldset className="studio-document" disabled={working} key={store.id}>
      <div className="studio-document-bar">
        <div><h2>{store.name}</h2><span>{store.id} · {store.revision ? 'Bản ' + store.revision : 'Bản mới'}</span></div>
        <Status tone={store.provenance === 'real' ? 'warning' : 'neutral'}>{originLabels[store.provenance]}</Status>
        <div className="studio-document-actions">
          <Button onClick={() => cameraSection.current?.scrollIntoView({ block: 'start' })}><Camera size={17}/> {siteEnabled ? 'Đối chiếu camera' : 'Camera'}</Button>
          <Button variant="ghost" disabled={dirty} onClick={exportStore}><FileDown size={17}/> JSON</Button>
          <Button variant="ghost" disabled={dirty} onClick={() => { dispatch({ type: 'close' }); setNotice(''); }}><FolderOpen size={17}/> Cửa hàng</Button>
          {dirty && <Button variant="ghost" onClick={() => {
            if (window.confirm('Bỏ các thay đổi chưa lưu và trở về danh sách cửa hàng?')) {
              dispatch({ type: 'close' }); setNotice('');
            }
          }}>Bỏ bản nháp</Button>}
          <Button variant="primary" disabled={!dirty} onClick={save}><Save size={17}/> Lưu cấu hình</Button>
        </div>
      </div>
      {diagnostic && <div className="studio-sources">
        <label className="studio-check"><input type="checkbox" checked={showPoints} onChange={event => setShowPoints(event.currentTarget.checked)}/> Điểm DA3</label>
        <label className="studio-check"><input type="checkbox" checked={showLines} onChange={event => setShowLines(event.currentTarget.checked)}/> Đường khảo sát</label>
      </div>}
      <StudioDesign design={store.design} onChange={design => update({ ...store, design })}
        canUndo={Boolean(history?.undo.length)} canRedo={Boolean(history?.redo.length)}
        onUndo={() => { setObservation(undefined); dispatch({ type: 'undo' }); }}
        onRedo={() => { setObservation(undefined); dispatch({ type: 'redo' }); }} onSelect={setSelected}
        marks={observation?.marks ?? noMarks} heat={showHeat ? observation?.heat : undefined}
        diagnosticPoints={showPoints ? diagnostic?.points : undefined} diagnosticLines={showLines ? diagnostic?.lines : undefined}/>
      <section className="studio-camera-section" ref={cameraSection} aria-labelledby="studio-camera-heading">
        <div className="studio-panel-title"><h2 id="studio-camera-heading">{siteEnabled ? 'Camera tham chiếu Site03' : 'Camera và hiệu chuẩn'}</h2>
          {siteEnabled && <Button onClick={onReview}>Mở replay Site03</Button>}
        </div>
        {siteEnabled ? referenceCamera && site03.data ?
          <RecoveryInspection cameras={site03.data.cameras} initialCamera={referenceCamera.id} frame={0}
            objects={store.design.objects} selected={selected} editableObjects={store.design.objects}
            onSelect={setSelected} onChange={() => {}} onSave={() => {}} canSave={false} saveMessage=""
            onGuide={() => {}} readOnly diagnosticPoints={showPoints ? diagnostic?.points : undefined}
            diagnosticLines={showLines ? diagnostic?.lines : undefined} semanticPreview/>
          : <p>Chưa có bằng chứng camera gốc khớp revision Site03.</p> : <>
          <div className="studio-camera-controls">
            {camera && <label>Camera đang mở<select value={camera.id} onChange={event => {
              setCameraId(event.currentTarget.value); setObservation(undefined);
            }}>{store.cameras.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}</select></label>}
            <form onSubmit={addCamera} className="studio-camera-add">
              <label>Mã camera mới<input value={cameraInput} onChange={event => setCameraInput(event.currentTarget.value)}
                pattern="[a-z0-9][a-z0-9_\-]{0,63}" placeholder="cam-01" required/></label>
              <Button type="submit"><Plus size={16}/> Thêm camera tệp</Button>
            </form>
          </div>
          {camera && <StudioCamera key={camera.id} camera={camera} design={store.design} onAttach={attach}
            onChange={value => {
              const latest = currentStore.current;
              if (latest?.id === store.id) update({ ...latest, cameras: latest.cameras.map(item => item.id === value.id ? value : item) });
            }}/> }
        </>}
      </section>
      {!siteEnabled && camera?.video && <section className="studio-camera-section" aria-labelledby="studio-inference-heading">
        <div className="studio-panel-title"><h2 id="studio-inference-heading">Suy luận video và vị trí</h2>
          <label className="studio-check"><input type="checkbox" checked={showHeat} onChange={event => setShowHeat(event.currentTarget.checked)}/> Mật độ trên bản đồ</label>
        </div>
        <StudioInference key={store.id + '/' + camera.id + '/' + store.revision + '/' + camera.video.id + '/' + streamReady}
          store={store} camera={camera} enabled={streamReady} onObservation={setObservation}/>
      </section>}
    </fieldset>}
  </div>;
}

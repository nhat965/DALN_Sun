import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Empty, ErrorState, Loading, Section, Status } from '../ui/primitives';
import { configurationApi, configurationKey, coverageLabel, zoneLabels } from './storeConfiguration';
import type { Bounds, Camera, Snapshot, StoreConfiguration, Validation, Zone } from './storeConfiguration';
import './store-setup.css';

const issueLabels: Record<string, string> = {
  NAME: 'Nhập tên từ 1 đến 100 ký tự.', IDENTITY: 'Mã phải hợp lệ và duy nhất.',
  GEOMETRY: 'Tọa độ phải hợp lệ và nằm trong vùng chứa.', ANGLE: 'Góc phải từ 0 đến dưới 360 độ.',
  ZONE_REFERENCE: 'Kiểm tra khu vực của kệ hoặc quầy.', BUSINESS_REFERENCE: 'Kiểm tra liên kết nguồn nghiệp vụ.',
  COVERAGE: 'Kiểm tra ranh giới và nguồn vùng phủ.', SOURCE_REFERENCE: 'Nguồn không thuộc camera này.',
  CALIBRATION_REFERENCE: 'Hiệu chuẩn mô phỏng không khớp vị trí hoặc nguồn.', ZONE_KIND: 'Chọn loại khu vực hợp lệ.',
  COLLECTION: 'Vượt giới hạn số mục.', FIELDS: 'Thiếu trường cấu hình hoặc có trường không hỗ trợ.',
  COORDINATES: 'Hệ tọa độ không khớp mặt bằng.', SCOPE: 'Chỉ lưu cấu hình của cửa hàng mô phỏng.', VERSION: 'Phiên bản cấu hình không được hỗ trợ.',
};

function usable(bounds: Bounds) {
  return bounds.every(Number.isFinite) && bounds[0] < bounds[2] && bounds[1] < bounds[3];
}

function ConfigurationPlan({ config, selected }: { config: StoreConfiguration; selected?: string }) {
  const [left, bottom, right, top] = config.floor.bounds;
  const camera = config.cameras.find(row => row.id === selected);
  const rect = (bounds: Bounds) => ({ x: bounds[0], y: top - bounds[3], width: bounds[2] - bounds[0], height: bounds[3] - bounds[1] });
  return <div className="store-plan">
    <svg role="img" aria-label="Mặt bằng cửa hàng mô phỏng" viewBox={`${left - .25} ${-.25} ${right - left + .5} ${top - bottom + .5}`}>
      <rect className="store-plan-floor" {...rect(config.floor.bounds)}/>
      {camera?.coverage && usable(camera.coverage.bounds) && <rect className="store-plan-coverage" {...rect(camera.coverage.bounds)}/>}
      {config.zones.filter(zone => usable(zone.bounds)).map(zone => <g key={zone.id} data-zone-id={zone.id}>
        <title>{zone.name}</title>
        <rect className={`store-plan-zone ${zone.kind}`} data-selected={zone.id === selected} {...rect(zone.bounds)}/>
        <text x={(zone.bounds[0] + zone.bounds[2]) / 2} y={top - zone.bounds[3] + .37}>{zone.name.length > 15 ? zone.name.slice(0, 14) + '…' : zone.name}</text>
      </g>)}
      {config.shelves.map(row => <rect key={row.id} className="store-plan-shelf" {...rect(row.bounds)}><title>{row.name}</title></rect>)}
      {config.checkouts.map(row => <rect key={row.id} className="store-plan-checkout" {...rect(row.bounds)}><title>{row.name}</title></rect>)}
      {config.cameras.filter(row => row.position.every(Number.isFinite)).map((row, index) => <g key={row.id} data-camera-id={row.id} data-position={row.position.join(',')}>
        <title>{row.name}</title>
        <circle className="store-plan-camera" data-selected={row.id === selected} cx={row.position[0]} cy={top - row.position[1]} r={.26}/>
        <text className="store-plan-camera-label" x={row.position[0]} y={top - row.position[1] + .08}>{index + 1}</text>
      </g>)}
    </svg>
  </div>;
}

function StorePlanSection({ config, revision, selected, editing = false, dirty = false, onOpen }: {
  config: StoreConfiguration; revision: number; selected?: string; editing?: boolean; dirty?: boolean; onOpen: () => void;
}) {
  return <Section title={config.store.name} description={`${config.floor.id} · ${config.floor.bounds[2]} × ${config.floor.bounds[3]} m · ${revision ? `Bản lưu ${revision}` : 'Cấu hình mẫu'}`}
    action={<Status tone="warning">Mô phỏng</Status>}>
    <div className="business-section-body">
      <ConfigurationPlan config={config} selected={selected}/>
      <p className="business-note">Gốc tọa độ ở góc trái dưới. X sang phải, Y hướng lên.</p>
      <dl className="store-plan-legend">
        <div><dt>Khu vực</dt><dd>{config.zones.map(zone => zone.name).join(', ') || 'Chưa có khu vực'}</dd></div>
        <div><dt>Kệ hàng</dt><dd>{config.shelves.map(row => row.name).join(', ') || 'Chưa có kệ'}</dd></div>
        <div><dt>Quầy thanh toán</dt><dd>{config.checkouts.map(row => row.name).join(', ') || 'Chưa có quầy'}</dd></div>
        <div><dt>Camera</dt><dd>{config.cameras.map((row, index) => `${index + 1}. ${row.name}`).join(' · ') || 'Chưa có camera'}</dd></div>
      </dl>
      <Button disabled={dirty} onClick={onOpen}>{editing ? 'Mở Digital Twin' : 'Về cấu hình cửa hàng'}</Button>
      {dirty && <p className="business-note">Lưu hoặc bỏ thay đổi để mở Digital Twin.</p>}
    </div>
  </Section>;
}

function Coordinates({ labels, values, onChange }: {
  labels: string[]; values: number[]; onChange: (values: number[]) => void;
}) {
  return <div className="store-coordinates">{labels.map((label, index) => <label key={label}>{label}
    <input type="number" step="any" value={Number.isFinite(values[index]) ? values[index] : ''} onChange={event => {
      const next = [...values];
      next[index] = event.currentTarget.valueAsNumber;
      onChange(next);
    }}/>
  </label>)}</div>;
}

function CameraEditor({ camera, onChange }: { camera: Camera; onChange: (camera: Camera) => void }) {
  return <>
    <label>Tên camera<input maxLength={100} value={camera.name} onChange={event => onChange({ ...camera, name: event.currentTarget.value })}/></label>
    <Coordinates labels={['Vị trí X (m)', 'Vị trí Y (m)']} values={camera.position} onChange={position => onChange({
      ...camera, position: position as Camera['position'], calibrationRef: null,
      coverage: camera.coverage?.kind === 'MANUAL' ? camera.coverage : null,
    })}/>
    <p className="business-note">{camera.sourceRef ? 'Nguồn: mô hình camera tổng hợp' : 'Nguồn: chưa có bản ghi'} · {camera.calibrationRef ? 'Hiệu chuẩn mô phỏng' : 'Chưa hiệu chuẩn'}</p>
    <label>Vùng phủ<select aria-label="Vùng phủ" value={camera.coverage?.kind ?? ''} onChange={event => onChange({ ...camera,
      coverage: event.currentTarget.value === 'MANUAL' ? { kind: 'MANUAL', bounds: camera.coverage?.bounds ?? [0, 0, 2, 2] } : null,
    })}>
      <option value="">Chưa biết vùng phủ</option><option value="MANUAL">Vùng phủ khai báo</option>
      {camera.coverage?.kind === 'SIMULATED' && <option value="SIMULATED">Vùng phủ mô phỏng</option>}
    </select></label>
    {camera.coverage?.kind === 'MANUAL' && <Coordinates labels={['Phủ từ X (m)', 'Phủ từ Y (m)', 'Phủ đến X (m)', 'Phủ đến Y (m)']} values={camera.coverage.bounds}
      onChange={bounds => onChange({ ...camera, coverage: { kind: 'MANUAL', bounds: bounds as Bounds } })}/>}
  </>;
}

function ZoneEditor({ zone, onChange }: { zone: Zone; onChange: (zone: Zone) => void }) {
  return <>
    <label>Tên khu vực<input maxLength={100} value={zone.name} onChange={event => onChange({ ...zone, name: event.currentTarget.value })}/></label>
    <label>Loại khu vực<select aria-label="Loại khu vực" value={zone.kind} onChange={event => onChange({ ...zone, kind: event.currentTarget.value as Zone['kind'] })}>
      {Object.entries(zoneLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <Coordinates labels={['Từ X (m)', 'Từ Y (m)', 'Đến X (m)', 'Đến Y (m)']} values={zone.bounds}
      onChange={bounds => onChange({ ...zone, bounds: bounds as Bounds })}/>
  </>;
}

export function StoreSetup({ onNavigate }: { onNavigate: (route: string) => void }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: configurationKey, queryFn: ({ signal }) => configurationApi.read(signal), refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<Snapshot>();
  const [kind, setKind] = useState<'cameras' | 'zones'>('cameras');
  const [selection, setSelection] = useState('');
  const [validation, setValidation] = useState<Validation>();
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = draft ?? query.data;
  if (!loaded) return query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()}/> : <Loading label="Đang tải cấu hình cửa hàng…"/>;
  const snapshot = loaded;
  const config = snapshot.configuration;
  const active = config[kind].find(row => row.id === selection) ?? config[kind][0];
  const index = config[kind].findIndex(row => row.id === active?.id);
  const currentIssues = validation?.issues.filter(issue => issue.field.startsWith(`${kind}.${index}.`)) ?? [];

  function edit(configuration: StoreConfiguration) {
    setDraft({ revision: snapshot.revision, configuration });
    setValidation(undefined);
    setFailure('');
    setMessage('');
  }

  function add() {
    const id = `${kind === 'cameras' ? 'camera' : 'zone'}-${crypto.randomUUID()}`;
    setSelection(id);
    if (kind === 'cameras') edit({ ...config, cameras: [...config.cameras, { id, name: 'Camera mới', position: [1, 1], orientationDegrees: null, sourceRef: null, calibrationRef: null, coverage: null }] });
    else edit({ ...config, zones: [...config.zones, { id, name: 'Khu vực mới', kind: 'aisle', bounds: [1, 1, 2, 2] }] });
  }

  async function submit(save: boolean) {
    setBusy(true);
    setFailure('');
    setMessage('');
    try {
      const checked = await configurationApi.validate(config);
      setValidation(checked);
      if (save && checked.valid) {
        const next = await configurationApi.save(snapshot);
        client.setQueryData(configurationKey, next);
        void client.invalidateQueries({ queryKey: ['behavior', 'SIMULATION'] });
        void client.invalidateQueries({ queryKey: ['retail-context'] });
        void client.invalidateQueries({ queryKey: ['decision-context'] });
        setDraft(undefined);
        setMessage(`Đã lưu cấu hình · Bản ${next.revision}`);
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Chưa thể xử lý cấu hình.');
    } finally { setBusy(false); }
  }

  async function reload() {
    setBusy(true);
    setFailure('');
    const next = await query.refetch();
    if (next.isSuccess) {
      setDraft(undefined);
      setValidation(undefined);
      setMessage('Đã tải lại cấu hình.');
    } else setFailure(next.error?.message ?? 'Chưa tải được cấu hình.');
    setBusy(false);
  }

  return <div className="store-setup-grid">
    <StorePlanSection config={config} revision={snapshot.revision} selected={active?.id} editing dirty={Boolean(draft)} onOpen={() => onNavigate('twin-config')}/>
    <Section title="Thiết lập mặt bằng" description="Chọn khu vực hoặc camera để sửa. Digital Twin hiển thị bản đã lưu.">
      <div className="business-section-body">
        <fieldset className="store-editor business-form" disabled={busy}>
          <label>Loại đối tượng<select aria-label="Loại đối tượng" value={kind} onChange={event => { setKind(event.currentTarget.value as typeof kind); setSelection(''); }}>
            <option value="cameras">Camera</option><option value="zones">Khu vực</option>
          </select></label>
          {active ? <>
            <label>{kind === 'cameras' ? 'Chọn camera' : 'Chọn khu vực'}<select aria-label={kind === 'cameras' ? 'Chọn camera' : 'Chọn khu vực'} value={active.id} onChange={event => setSelection(event.currentTarget.value)}>
              {config[kind].map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select></label>
            {'position' in active ? <CameraEditor camera={active} onChange={row => edit({ ...config, cameras: config.cameras.map(item => item.id === row.id ? row : item) })}/>
              : <ZoneEditor zone={active} onChange={row => edit({ ...config, zones: config.zones.map(item => item.id === row.id ? row : item) })}/>}
            {currentIssues.length > 0 && <ul className="business-error">{currentIssues.map(issue => <li key={issue.field}>{issueLabels[issue.code]}</li>)}</ul>}
          </> : <p className="business-note">Chưa có {kind === 'cameras' ? 'camera' : 'khu vực'}.</p>}
          <Button type="button" onClick={add} disabled={config[kind].length >= (kind === 'cameras' ? 32 : 64)}>{kind === 'cameras' ? 'Thêm camera' : 'Thêm khu vực'}</Button>
          <div className="store-setup-actions">
            <Button type="button" onClick={() => void submit(false)}>Kiểm tra cấu hình</Button>
            <Button type="button" variant="primary" onClick={() => void submit(true)}>Lưu cấu hình</Button>
            <Button type="button" onClick={() => void reload()}>{draft ? 'Bỏ thay đổi và tải lại' : 'Tải lại'}</Button>
          </div>
        </fieldset>
        {busy && <p role="status">Đang xử lý cấu hình…</p>}
        {failure && <p className="business-error" role="alert">{failure}</p>}
        {message && <p role="status">{message}</p>}
        {validation && <div role="status" className="business-validation">
          <Status tone={validation.valid ? 'success' : 'warning'}>{validation.valid ? 'Cấu hình hợp lệ' : 'Cấu hình chưa hợp lệ'}</Status>
          {validation.issues.length > 0 && <details><summary>Xem mục cần sửa</summary><ul>{validation.issues.map(issue => <li key={issue.field}>{issueLabels[issue.code]} <code>{issue.field}</code></li>)}</ul></details>}
        </div>}
      </div>
    </Section>
  </div>;
}

export function ConfiguredTwin({ onNavigate }: { onNavigate: (route: string) => void }) {
  const query = useQuery({ queryKey: configurationKey, queryFn: ({ signal }) => configurationApi.read(signal), refetchOnMount: 'always' });
  const [selected, setSelected] = useState('');
  if (query.isPending) return <Loading label="Đang tải mặt bằng đã cấu hình…"/>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()}/>;
  const { configuration: config, revision } = query.data;
  return <div className="store-setup-grid">
    <StorePlanSection config={config} revision={revision} selected={selected} onOpen={() => onNavigate('setup')}/>
    <Section title="Camera trên mặt bằng" description="Vị trí khai báo dùng cho bố trí. Hành trình và các chỉ số dùng mặt bằng mẫu r11-graph-v1 trong cửa sổ mô phỏng 0–240 giây.">
      <div className="business-section-body">
        {config.cameras.length ? <dl className="store-plan-legend">{config.cameras.map((camera, index) => <div key={camera.id}>
          <dt><Button variant="ghost" aria-pressed={selected === camera.id} onClick={() => setSelected(selected === camera.id ? '' : camera.id)}>{index + 1}. {camera.name}</Button></dt>
          <dd>{camera.position.join(', ')} m · {coverageLabel(camera)} · {camera.calibrationRef ? 'Hiệu chuẩn mô phỏng' : 'Chưa hiệu chuẩn'}</dd>
        </div>)}</dl> : <Empty title="Chưa có camera"/>}
        <Button onClick={() => onNavigate('twin')}>Mở mô phỏng hành trình</Button>
      </div>
    </Section>
  </div>;
}

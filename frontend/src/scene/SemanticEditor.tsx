import { useState, type FormEvent } from 'react';
import { Button, Status } from '../ui/primitives';
import type { Candidate, ObjectGeometry, Point } from './semanticTwinData';

export const geometryLabel: Record<string, string> = {
  VERIFIED: 'Đã xác minh', RECONSTRUCTED: 'Tái dựng', MANUALLY_ANNOTATED: 'Chú thích thủ công',
  APPROXIMATE: 'Ước lượng', UNKNOWN: 'Chưa xác định',
};
const itemTypes = [
  ['display_table', 'Bàn trưng bày'], ['shelf', 'Kệ'], ['seating', 'Cụm ghế'], ['rug', 'Thảm'],
  ['wall', 'Tường'], ['obstacle', 'Vật cản'], ['walkable_region', 'Vùng sàn trống'],
  ['floor_surface', 'Mặt sàn quan sát'], ['armchair', 'Ghế bành'], ['sofa', 'Ghế sofa'],
];
const printVertices = (points?: Point[] | null) => points?.map(([x, y]) => `${Number(x.toFixed(4))}, ${Number(y.toFixed(4))}`).join('\n') ?? '';
function vertices(value: string): Point[] | null {
  const points: Point[] = [];
  for (const row of value.trim().split('\n')) {
    const parts = row.split(',').map(part => part.trim());
    if (parts.length !== 2 || parts.some(part => !part || !Number.isFinite(Number(part)))) return null;
    points.push([Number(parts[0]), Number(parts[1])]);
  }
  return points.length >= 3 && points.length <= 40 ? points : null;
}

function evidenceLine(value: unknown) {
  if (value == null) return 'Chưa có ghi chép.';
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

type EditorProps = {
  object?: ObjectGeometry;
  objects: ObjectGeometry[];
  selected: string;
  candidate?: Candidate;
  dirty: boolean;
  saving: boolean;
  saveMessage: string;
  guides: Point[];
  annotating: boolean;
  groundStatus: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onChange: (object: ObjectGeometry) => void;
  onSave: () => void;
  onReset: () => void;
  onReload: () => void;
  onAnnotate: (enabled: boolean) => void;
  onClearGuides: () => void;
};

export function SemanticEditor(props: EditorProps) {
  const { object, objects, selected, candidate, dirty, saving, saveMessage, guides, annotating, groundStatus,
    onSelect, onNew, onChange, onSave, onReset, onReload, onAnnotate, onClearGuides } = props;
  return <section className="st-inspector" aria-label="Đối tượng và chỉnh sửa hình học">
    <div className="st-inspector-head">
      <div><h3>Đối tượng showroom</h3><p>{candidate ? 'Bản ứng viên ' + candidate.revision : 'Hình học nguồn'}{dirty ? ' · Có thay đổi chưa lưu' : ''}</p></div>
      <Button onClick={onNew} disabled={saving}>Thêm đa giác</Button>
    </div>
    <label className="st-object-select">Đối tượng<select aria-label="Đối tượng" value={selected} onChange={event => onSelect(event.target.value)}>
      {objects.map(item => <option key={item.id} value={item.id}>{item.id} · {item.label}</option>)}
    </select></label>
    {object && <>
      <div className="st-provenance-line"><Status tone={object.analysisQualified ? 'success' : 'warning'}>
        {geometryLabel[object.geometryStatus]}
      </Status><span>{object.analysisQualified ? 'Đủ điều kiện theo mô hình phân tích' : 'Lớp xem thử'}</span></div>
      <details className="st-object-evidence"><summary>Bằng chứng của {object.id}</summary>
        <p><strong>Phương pháp</strong> {evidenceLine(object.method)}</p>
        <p><strong>Bất định</strong> {evidenceLine(object.uncertainty)}</p>
        <p><strong>Phạm vi dùng</strong> {evidenceLine(object.intendedUse)}</p>
        <pre>{evidenceLine(object.evidence)}</pre>
      </details>
      <GeometryForm key={object.id + ':' + printVertices(object.coordinates) + ':' + object.heightMetres} object={object}
        guides={guides} annotating={annotating} groundStatus={groundStatus}
        onAnnotate={onAnnotate} onClearGuides={onClearGuides} onChange={onChange}/>
    </>}
    <div className="st-inspector-actions">
      <Button variant="primary" onClick={onSave} disabled={!candidate || !dirty || saving}>{saving ? 'Đang lưu' : 'Lưu bản ứng viên'}</Button>
      <Button onClick={onReset} disabled={!dirty || saving}>Đặt lại thay đổi</Button>
      <Button onClick={onReload} disabled={saving}>Tải bản đã lưu</Button>
    </div>
    {saveMessage && <p role="status">{saveMessage}</p>}
  </section>;
}

function GeometryForm({ object, guides, annotating, groundStatus, onAnnotate, onClearGuides, onChange }: {
  object: ObjectGeometry;
  guides: Point[];
  annotating: boolean;
  groundStatus: string;
  onAnnotate: (enabled: boolean) => void;
  onClearGuides: () => void;
  onChange: (object: ObjectGeometry) => void;
}) {
  const [coordinates, setCoordinates] = useState(printVertices(object.coordinates));
  const [height, setHeight] = useState(object.heightMetres?.toString() ?? '');
  const [label, setLabel] = useState(object.label);
  const [type, setType] = useState(object.type);
  const [error, setError] = useState('');
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const footprint = vertices(coordinates);
    if (!footprint || !label.trim()) { setError('Nhập tên và từ 3 đến 40 đỉnh, mỗi dòng theo dạng X, Y.'); return; }
    const cx = footprint.reduce((sum, point) => sum + point[0], 0) / footprint.length;
    const cy = footprint.reduce((sum, point) => sum + point[1], 0) / footprint.length;
    const angle = Number(data.get('angle')) * Math.PI / 180;
    const dx = Number(data.get('dx')), dy = Number(data.get('dy'));
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const projected: Point[] = footprint.map(([x, y]) => [
      Number((cx + (x - cx) * cos - (y - cy) * sin + dx).toFixed(5)),
      Number((cy + (x - cx) * sin + (y - cy) * cos + dy).toFixed(5)),
    ]);
    const sample = { ...object, label: label.trim(), type, coordinates: projected, heightMetres: height === '' ? null : Number(height),
      geometryStatus: 'MANUALLY_ANNOTATED' as const, analysisQualified: false };
    onChange(sample);
    onClearGuides();
    setError('');
  }
  return <details className="st-edit" open={!object.coordinates || undefined}>
    <summary>Sửa hình học ứng viên</summary>
    <form onSubmit={apply} className="st-edit-form">
      <div className="st-edit-pair">
        <label>Tên đối tượng<input required maxLength={80} value={label} onChange={event => setLabel(event.target.value)}/></label>
        <label>Loại<select value={type} onChange={event => setType(event.target.value)}>
          {!itemTypes.some(([value]) => value === type) && <option value={type}>{type}</option>}
          {itemTypes.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
      </div>
      <label>Đỉnh đa giác X, Y (m)<textarea rows={4} value={coordinates}
        onChange={event => setCoordinates(event.target.value)} placeholder="-1.2, 2.5"/></label>
      <div className="st-guide-actions">
        <Button type="button" aria-pressed={annotating} onClick={() => onAnnotate(!annotating)}>{annotating ? 'Dừng đánh dấu' : 'Đánh dấu điểm sàn'}</Button>
        <Button type="button" disabled={guides.length < 3} onClick={() => { setCoordinates(printVertices(guides)); onAnnotate(false); }}>Dùng {guides.length} điểm</Button>
        <Button type="button" disabled={!guides.length} onClick={onClearGuides}>Xóa điểm</Button>
      </div>
      {(annotating || groundStatus) && <p role="status">{groundStatus || 'Chọn điểm tiếp đất z=0 trên video đang dừng hoặc trên mặt bằng 2D.'}</p>}
      <div className="st-edit-offset">
        <label>Dời X (m)<input type="number" name="dx" step="any" min="-20" max="20" defaultValue={0}/></label>
        <label>Dời Y (m)<input type="number" name="dy" step="any" min="-20" max="20" defaultValue={0}/></label>
        <label>Xoay (°)<input type="number" name="angle" step="any" min="-360" max="360" defaultValue={0}/></label>
        <label>Cao (m)<input type="number" step="any" min={0} max={6} value={height} onChange={event => setHeight(event.target.value)} placeholder="Chưa rõ"/></label>
      </div>
      <p>Thay đổi được lưu ở lớp ứng viên để xem thử.</p>
      {error && <p role="alert">{error}</p>}
      <Button type="submit">Áp dụng vào bản xem thử</Button>
    </form>
  </details>;
}

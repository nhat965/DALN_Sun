import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Layers3, Package, ShoppingBag } from 'lucide-react';
import type { SourceMode } from '../types-ui';
import type { DecisionKind, DecisionOptions } from '../workspaceContext';
import { Chart } from '../ui/Chart';
import { Button, Empty, ErrorState, Loading, Section, Status, number } from '../ui/primitives';
import { BehaviorMap, type BehaviorMapProps } from './BehaviorMap';
import './decision-workspace.css';

const categories = {
  checkout: { title: 'Quầy thanh toán', icon: ShoppingBag, objectives: { waiting: 'Giảm lượt chờ cuối kỳ', completed: 'Tăng lượt hoàn tất' } },
  inventory: { title: 'Nhập hàng', icon: Package, objectives: { unmet: 'Giảm lượng thiếu', stockout: 'Giảm số ngày thiếu' } },
  staffing: { title: 'Nhân sự', icon: Activity, objectives: { arrivals: 'Ưu tiên khung có nhiều lượt vào' } },
  layout: { title: 'Bố trí trưng bày', icon: Layers3, objectives: { exposure: 'Tăng tiếp xúc mô hình', distance: 'Giảm tổng quãng đường' } },
};

type Options = DecisionOptions;
type Day = { date: string; openingStock: number; receivedUnits: number; demandUnits: number; fulfilledUnits: number;
  lostDemandUnits: number; closingStock: number; orderedUnits: number };
type Profile = { seconds: number; waiting: number };
type Arm = {
  parameters: Record<string, number | string>; metrics: Record<string, number | null>;
  profile?: Profile[]; days?: Day[]; map?: BehaviorMapProps['map']; targetZoneId?: string;
};
type Bin = { startSeconds: number; endSeconds: number; arrivals: number; peakOccupancy?: number; meanOccupancy?: number };
type Decision = {
  schemaVersion: 1; status: 'AVAILABLE'; mode: 'SIMULATION'; provenance: 'synthetic'; kind: DecisionKind;
  scope: { start: number; end: number; storeId: string; floorId: string; fixtureRevision: string; layoutRevision: number;
    clockId: string; placementRevision: string };
  baseline: Arm; candidate: Arm; comparison: Record<string, { absolute: number; relative: number | null }>;
  objective: { id: string };
  recommendation: { severity: string; problem: string; action: string; modeledEffect: string; tradeOff: string;
    objectiveResult: string; priorityRule: string };
  source: { bins?: Bin[]; priority?: Bin[]; checkoutBins?: Bin[]; topZone?: { id: string; label: string; dwellSeconds: number } };
  assumptions: string[]; limitations: string[];
  cutoff?: { date: string; timeZone: string; anchorSeconds: number }; expiryDateExclusive?: string;
  initialOnHandUnits?: number; scheduledInbound?: { units: number; etaDate: string }; leadTimeDays?: number;
  reorderPoint?: number; forecastProxy?: { dailyUnits: number }; sku?: string;
};
type Product = { sku: string; name: string };
type Drill = { sku?: string; zone?: string };
type Props = {
  mode: SourceMode; kind: DecisionKind; products: Product[]; initialSku?: string; initialZone?: string;
  initialLayout: string; initialRevision?: number; initialOptions?: Options; onApplied: (options: Options) => void;
  onKind: (kind: DecisionKind) => void; onSource: (route: string, selection?: Drill) => void;
};

const fields = {
  checkout: [['counters', 'Số quầy thử', 1, 4], ['serviceSeconds', 'Giây phục vụ mỗi lượt', 10, 120]],
  inventory: [['etaDays', 'Ngày nhận tính từ mốc dự báo', 0, 30], ['dailyDemand', 'Nhu cầu giả định mỗi ngày', 0, 100],
    ['orderQuantity', 'Số sản phẩm mỗi lần đặt', 1, 100]],
  staffing: [],
  layout: [],
} as const;

const metrics = {
  checkout: [['waitingAtHorizon', 'Chờ cuối kỳ', 'lượt'], ['completedCount', 'Hoàn tất', 'lượt'],
    ['inServiceAtHorizon', 'Đang phục vụ cuối kỳ', 'lượt'], ['maxQueueLength', 'Hàng chờ dài nhất', 'lượt'],
    ['meanWaitSeconds', 'Chờ trung bình trong nhóm đã bắt đầu', 'giây'], ['busySeconds', 'Tổng thời gian quầy bận', 'quầy·giây'],
    ['nominalCompletions', 'Công suất danh nghĩa', 'lượt']],
  inventory: [['lostDemandUnits', 'Tổng lượng thiếu mô phỏng', 'sản phẩm'], ['stockoutDays', 'Ngày có lượng thiếu', 'ngày'],
    ['fulfilledUnits', 'Đã đáp ứng', 'sản phẩm'], ['endingStock', 'Tồn cuối kỳ', 'sản phẩm'],
    ['endingPendingUnits', 'Còn đang về cuối kỳ', 'sản phẩm'], ['ordersPlaced', 'Số lần đặt', 'lần'],
    ['leadTimeDemandUnits', 'Nhu cầu trong thời gian chờ hàng', 'sản phẩm'], ['netShortfallUnits', 'Thiếu ròng trong kỳ chờ', 'sản phẩm'],
    ['beforeEtaShortfallUnits', 'Thiếu trước ETA trong kỳ chờ', 'sản phẩm']],
  staffing: [['arrivals', 'Lượt vào trong khung', 'lượt'], ['peakOccupancy', 'Hiện diện đỉnh', 'quỹ đạo'],
    ['meanOccupancy', 'Hiện diện trung bình', 'quỹ đạo/mẫu']],
  layout: [['promotionExposures', 'Lượt tiếp xúc quảng bá', 'lượt'], ['distanceMetres', 'Tổng quãng đường', 'm'],
    ['promotionDwellSeconds', 'Dừng tại điểm quảng bá', 'quỹ đạo·giây'], ['stationaryDwellSeconds', 'Dừng trong vùng đích', 'quỹ đạo·giây'],
    ['checkoutArrivals', 'Lượt đến quầy', 'lượt']],
} as const;

const displayDate = (value: string) => value.split('-').reverse().join('/');
const windowText = (start: number, end: number) => `[${start}, ${end}) giây`;
const formatDelta = (value?: number) => value === undefined ? '—' : (value > 0 ? '+' : '') + number(value);
const mark = { UNCHANGED: 'Mục tiêu giữ nguyên', CANDIDATE_IMPROVES_OBJECTIVE: 'Phương án thử cải thiện mục tiêu',
  BASELINE_BETTER_ON_OBJECTIVE: 'Phương án gốc đạt mục tiêu tốt hơn' };
const kindRoute = (type: DecisionKind) => 'what-if-' + type;

async function fetchDecision(kind: DecisionKind, options: Options, signal: AbortSignal): Promise<Decision | { status: string; message: string }> {
  const query = new URLSearchParams({ ...options, kind, mode: 'SIMULATION' });
  const response = await fetch('/store/decision-context.json?' + query, { signal });
  const result = await response.json();
  if (response.status === 409 || result.status === 'UNAVAILABLE') return result;
  if (!response.ok) throw new Error(result.message ?? 'Chưa tính được phương án.');
  if (result.schemaVersion !== 1 || result.status !== 'AVAILABLE' || result.kind !== kind ||
      result.mode !== 'SIMULATION' || result.provenance !== 'synthetic') throw new Error('Kết quả ngoài phạm vi phương án.');
  return result;
}

export function DecisionWorkspace(props: Props) {
  if (props.mode === 'RESEARCH') return <Empty title="Nguồn nghiên cứu chưa đủ điều kiện cho quyết định bán lẻ"
    description="Xem chỉ số theo từng camera trong Phân tích hiện diện."
    action={<Button onClick={() => props.onSource('behavior')}>Mở phân tích hiện diện</Button>}/>;
  if (props.mode === 'RETAIL_PILOT') return <Empty title="Cửa hàng pilot chưa kết nối"
    description="Cần dữ liệu nghiệp vụ cùng cửa hàng trước khi chạy phương án."
    action={<Button onClick={() => props.onSource('setup')}>Xem yêu cầu kết nối</Button>}/>;
  return <DecisionView key={props.kind} {...props}/>;
}

function DecisionView({ kind, products, initialSku, initialZone, initialLayout, initialRevision, initialOptions, onApplied, onKind, onSource }: Props) {
  const [applied, setApplied] = useState<Options>(() => {
    const compatible = kind !== 'inventory' || !initialSku || initialOptions?.sku === initialSku;
    const stored = compatible ? initialOptions : undefined;
    const layout = stored?.layout ?? initialLayout;
    return { ...stored, layout,
      ...(layout === 'saved' && initialRevision !== undefined && !stored?.revision ? { revision: String(initialRevision) } : {}),
      ...(kind === 'inventory' && initialSku ? { sku: initialSku } : {}),
      ...(initialZone && layout === 'fixture' ? { zone: initialZone } : {}),
    };
  });
  const [draft, setDraft] = useState<Options>(applied);
  const request = useQuery({ queryKey: ['decision-context', kind, applied], queryFn: ({ signal }) => fetchDecision(kind, applied, signal),
    retry: false, refetchOnMount: 'always' });
  const data = request.data && 'baseline' in request.data ? request.data : undefined;
  const result = applied.layout === 'saved' && request.isFetching ? undefined : data;
  const message = request.data && 'message' in request.data ? request.data.message : undefined;
  const category = categories[kind];
  const set = (key: string, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const apply = (options: Options) => {
    setDraft(options);
    setApplied(options);
    const { zone: _zone, ...portable } = options;
    onApplied(portable);
  };
  const value = (key: string, fallback = '') => draft[key] ?? String(result?.candidate.parameters[key] ?? fallback);
  const scopeOnly = ({ layout, sku, zone, objective, revision }: Options) => ({ layout, ...(sku ? { sku } : {}),
    ...(zone ? { zone } : {}), ...(objective ? { objective } : {}), ...(revision ? { revision } : {}) });
  const changeLayout = (layout: string) => {
    const { zone: _zone, revision: _revision, ...scope } = scopeOnly(draft);
    apply({ ...scope, layout });
  };
  const reset = () => {
    if (!result) return;
    const keys = [...fields[kind].map(([key]) => key), ...(kind === 'layout' ? ['placement'] : kind === 'staffing' ? ['bin'] : [])];
    const parameters = Object.fromEntries(keys.map(key => [key, String(result.baseline.parameters[key])]));
    apply({ ...scopeOnly(applied), ...parameters });
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(applied);
  const sku = result?.sku ?? draft.sku ?? products[0]?.sku ?? 'VN-BANH-01';
  const objectiveLabels = Object.entries(category.objectives);

  return <div className="decision-workspace">
    <div className="decision-tabs sub-navigation" role="group" aria-label="Nhóm quyết định">
      {(Object.keys(categories) as DecisionKind[]).map(id => {
        const { title, icon: Icon } = categories[id];
        return <button type="button" key={id} className={id === kind ? 'active' : ''} aria-pressed={id === kind} onClick={() => onKind(id)}>
          <Icon size={16}/> {title}</button>;
      })}
    </div>
    <div className="decision-grid">
      <Section title={category.title} description={kind === 'inventory' ? 'Lịch ngày kinh doanh của fixture.' : 'Toàn kỳ nguồn [0, 240) giây.'}
        action={<Status tone="warning">Mô phỏng</Status>}>
        <form className="decision-form" onSubmit={event => { event.preventDefault(); apply(draft); }}>
          <label>Bố trí nguồn<select aria-label="Bố trí nguồn" value={draft.layout} onChange={event => changeLayout(event.currentTarget.value)}>
            <option value="fixture">Mặt bằng mẫu</option><option value="saved">Bản cấu hình mới nhất</option>
          </select></label>
          <label>Mục tiêu<select aria-label="Mục tiêu" value={draft.objective ?? objectiveLabels[0][0]} onChange={event => set('objective', event.currentTarget.value)}>
            {objectiveLabels.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          {kind === 'inventory' && <label>Sản phẩm<select aria-label="Sản phẩm" value={sku} onChange={event =>
            apply({ ...scopeOnly(draft), sku: event.currentTarget.value })}>
            {(products.length ? products : [{ sku, name: sku }]).map(product => <option value={product.sku} key={product.sku}>{product.name}</option>)}
          </select></label>}
          {result && fields[kind].map(([key, label, min, max]) => <label key={key}>{label}
            <input aria-label={label} type="number" min={min} max={max} step={1} required value={value(key)}
              onChange={event => set(key, event.currentTarget.value)}/><small>{min}–{max}</small></label>)}
          {kind === 'layout' && result && <label>Điểm quảng bá thử<select aria-label="Điểm quảng bá thử" value={value('placement', 'rear')}
            onChange={event => set('placement', event.currentTarget.value)}>
            <option value="front">Khu hàng nổi bật phía trước</option><option value="rear">Khu đặc sản phía sau</option>
          </select></label>}
          {kind === 'staffing' && result && <label>Khung quan sát thử<select aria-label="Khung quan sát thử" value={value('bin')}
            onChange={event => set('bin', event.currentTarget.value)}>
            {result.source.bins?.map(bin => <option key={bin.startSeconds} value={bin.startSeconds}>{windowText(bin.startSeconds, bin.endSeconds)}</option>)}
          </select></label>}
          {kind === 'inventory' && result?.cutoff && <p>Ngày 0 là {displayDate(result.cutoff.date)}. Lượng đặt áp dụng cho đơn bổ sung mới.</p>}
          {kind === 'checkout' && Number(value('counters')) > 2 && <p role="status">
            {value('counters')} quầy là năng lực phục vụ giả định. Mặt bằng mẫu thể hiện hai vị trí quầy.
          </p>}
          <div className="decision-actions">
            <Button type="submit" variant="primary" disabled={!result || request.isFetching}>Tính phương án</Button>
            <Button type="button" disabled={!result || request.isFetching} onClick={reset}>Đặt lại theo phương án gốc</Button>
          </div>
          {dirty && <p role="status">Có tham số chưa tính lại.</p>}
          {request.isFetching && <p role="status">Đang kiểm tra và tính phương án…</p>}
        </form>
      </Section>
      <div className="decision-results">
        {request.error && <><ErrorState error={request.error} onRetry={() => void request.refetch()}/>
          <Button className="decision-recover" onClick={() => apply({ layout: 'fixture' })}>Khôi phục tham số mặc định</Button></>}
        {!request.error && message && <Empty title="Chưa thể so sánh phương án" description={message}
          action={<div className="button-row">
            {applied.layout === 'saved' ? <>
              <Button onClick={() => { if (applied.revision) changeLayout('saved'); else void request.refetch(); }}>Tải bố trí mới nhất</Button>
              <Button onClick={() => changeLayout('fixture')}>Dùng mặt bằng mẫu</Button>
            </> : <Button onClick={() => void request.refetch()}>Thử tải lại</Button>}
          </div>}/>}
        {!request.error && !message && !result && <Loading label="Đang tải kết quả từ fixture…"/>}
        {result && !request.error && <Result data={result} onSource={onSource}/>}
      </div>
    </div>
  </div>;
}

function Result({ data, onSource }: { data: Decision; onSource: Props['onSource'] }) {
  const { kind, baseline, candidate, comparison, recommendation, scope } = data;
  const current = baseline.parameters;
  const trial = candidate.parameters;
  const noChange = Object.keys(current).every(key => current[key] === trial[key]);
  const period = kind === 'inventory' && data.cutoff && data.expiryDateExclusive
    ? `[${displayDate(data.cutoff.date)}, ${displayDate(data.expiryDateExclusive)}) · ${data.cutoff.timeZone}`
    : windowText(scope.start, scope.end);
  const armLabel = (arm: Arm) => kind === 'checkout' ? `${arm.parameters.counters} quầy · ${arm.parameters.serviceSeconds} giây/lượt`
    : kind === 'inventory' ? `ETA ${displayDate(String(arm.parameters.etaDate))} · ${arm.parameters.dailyDemand}/ngày · đặt ${arm.parameters.orderQuantity}`
    : kind === 'staffing' ? windowText(Number(arm.parameters.bin), Number(arm.parameters.endSeconds))
    : arm.parameters.placement === 'front' ? 'Điểm quảng bá phía trước' : 'Điểm quảng bá phía sau';
  return <>
    <Section title="Đề xuất để quản lý xem xét" description={period} action={<Status tone={recommendation.severity === 'HIGH' ? 'danger'
      : recommendation.severity === 'MEDIUM' ? 'warning' : 'neutral'}>{recommendation.severity === 'HIGH' ? 'Có lượng thiếu'
      : recommendation.severity === 'MEDIUM' ? 'Còn lượt chờ' : 'Đối chiếu'}</Status>}>
      <div className="decision-explanation" data-decision-result={kind}>
        <h3>{recommendation.problem}</h3>
        <p>{recommendation.action} {recommendation.modeledEffect}</p>
        <p>{recommendation.tradeOff}</p>
        <p role="status"><strong>{noChange ? 'Đang xem phương án gốc' : mark[recommendation.objectiveResult as keyof typeof mark]}.</strong> Cần quản lý xác nhận trước khi áp dụng.</p>
      </div>
    </Section>
    <Section title="So sánh kết quả mô phỏng" description={kind === 'layout' ? 'Đổi điểm quảng bá và sinh tuyến mô hình trên cùng đồ thị R11.'
      : Object.entries(categories[kind].objectives).find(([id]) => id === data.objective.id)?.[1]}>
      <div className="decision-comparison">
        <div><span>Gốc</span><strong>{armLabel(baseline)}</strong></div>
        <div><span>Thử</span><strong>{armLabel(candidate)}</strong></div>
      </div>
      <div className="data-scroll decision-table"><table>
        <thead><tr><th scope="col">Chỉ số</th><th scope="col">Gốc</th><th scope="col">Thử</th><th scope="col">Chênh lệch</th></tr></thead>
        <tbody>{metrics[kind].map(([metric, label, unit]) => <tr key={metric} data-decision-metric={metric}>
          <th scope="row">{label}<small>{unit}</small></th><td>{number(baseline.metrics[metric])}</td>
          <td>{number(candidate.metrics[metric])}</td><td>{formatDelta(comparison[metric]?.absolute)}</td>
        </tr>)}</tbody>
      </table></div>
    </Section>
    {kind === 'checkout' && baseline.profile && candidate.profile && <QueueProfile baseline={baseline.profile} candidate={candidate.profile}/>}
    {kind === 'inventory' && <InventoryTrace data={data}/>}
    {kind === 'staffing' && <StaffingWindows data={data}/>}
    {kind === 'layout' && <LayoutMaps baseline={baseline} candidate={candidate}/>}
    <Section title="Giả định và bằng chứng">
      <div className="decision-explanation">
        <details><summary>Xem nguồn, điều kiện và giới hạn</summary>
          <p>{scope.storeId} / {scope.floorId} · {scope.fixtureRevision} · {scope.clockId} · Bố trí {scope.layoutRevision} · {scope.placementRevision}.</p>
          <ul>{[...data.assumptions, ...data.limitations, recommendation.priorityRule].map(item => <li key={item}>{item}</li>)}</ul>
        </details>
        <div className="decision-actions">
          <Button onClick={() => onSource('retail', { sku: data.sku })}>Mở phân tích kinh doanh</Button>
          <Button onClick={() => onSource(kind === 'layout' ? 'twin' : 'behavior',
            { zone: kind === 'layout' ? data.baseline.targetZoneId : undefined })}>{kind === 'layout' ? 'Mở Digital Twin' : 'Mở phân tích hiện diện'}</Button>
          {kind !== 'staffing' && <Button onClick={() => onSource('what-if-replay-' + kind, { sku: data.sku })}>Mở phát lại chi tiết</Button>}
        </div>
      </div>
    </Section>
  </>;
}

function QueueProfile({ baseline, candidate }: { baseline: Profile[]; candidate: Profile[] }) {
  const seconds = [...new Set([...baseline, ...candidate].map(row => row.seconds))].sort((a, b) => a - b);
  const trace = (profile: Profile[]) => {
    let index = 0;
    return seconds.map(second => {
      while (index + 1 < profile.length && profile[index + 1].seconds <= second) index += 1;
      return profile[index]?.waiting ?? 0;
    });
  };
  return <Section title="Diễn biến hàng chờ">
    <Chart labels={seconds.map(second => second + ' s')} x={seconds} step type="line"
      series={[{ name: 'Gốc', data: trace(baseline) }, { name: 'Thử', data: trace(candidate) }]} unit="lượt" height={230}/>
  </Section>;
}

function InventoryTrace({ data }: { data: Decision }) {
  const [view, setView] = useState<'candidate' | 'baseline'>('candidate');
  const { baseline, candidate, cutoff, initialOnHandUnits, scheduledInbound, leadTimeDays, forecastProxy, reorderPoint } = data;
  if (!cutoff || !scheduledInbound || !candidate.days || !baseline.days) return null;
  return <Section title="Tồn và lượng thiếu theo ngày"
    description={`Tồn đầu ${initialOnHandUnits} tại giây ${cutoff.anchorSeconds} · Bán dự báo ${forecastProxy?.dailyUnits} sản phẩm/ngày · Nhận ${scheduledInbound.units} sản phẩm · Chờ đơn mới ${leadTimeDays} ngày · Điểm đặt ${reorderPoint}`}>
    <div className="decision-trace-tabs" role="group" aria-label="Nhật ký tồn kho">
      <Button type="button" aria-pressed={view === 'baseline'} onClick={() => setView('baseline')}>Nhật ký gốc</Button>
      <Button type="button" aria-pressed={view === 'candidate'} onClick={() => setView('candidate')}>Nhật ký thử</Button>
    </div>
    <div className="data-scroll decision-table" role="region" aria-label="Sổ tồn từng ngày" tabIndex={0}><table>
      <thead><tr>{['Ngày', 'Thiếu', 'Tồn cuối', 'Nhận', 'Tồn đầu', 'Nhu cầu', 'Đáp ứng', 'Đặt'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{data[view].days?.map(row => <tr key={row.date}>
        <th scope="row">{displayDate(row.date)}</th><td>{row.lostDemandUnits}</td><td>{row.closingStock}</td><td>{row.receivedUnits}</td>
        <td>{row.openingStock}</td><td>{row.demandUnits}</td><td>{row.fulfilledUnits}</td><td>{row.orderedUnits}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="decision-table-hint">Cuộn bảng theo chiều ngang để xem các cột còn lại.</p>
  </Section>;
}

function StaffingWindows({ data }: { data: Decision }) {
  const { bins, checkoutBins, priority, topZone } = data.source;
  return <Section title="Các khung cần theo dõi"
    description={topZone ? `Vùng có thời gian hiện diện cao nhất: ${topZone.label} · ${number(topZone.dwellSeconds)} quỹ đạo·giây.` : undefined}>
    <div className="data-scroll decision-table"><table>
      <thead><tr><th>Khung 60 giây</th><th>Lượt vào</th><th>Hiện diện đỉnh</th><th>Đến quầy</th></tr></thead>
      <tbody>{bins?.map((row, index) => <tr key={row.startSeconds} data-staffing-bin={row.startSeconds}>
        <th scope="row">{windowText(row.startSeconds, row.endSeconds)}{priority?.some(bin => bin.startSeconds === row.startSeconds)
          && <small>Ưu tiên theo lượt vào</small>}</th><td>{row.arrivals}</td><td>{row.peakOccupancy}</td><td>{checkoutBins?.[index]?.arrivals}</td>
      </tr>)}</tbody>
    </table></div>
  </Section>;
}

function LayoutMaps({ baseline, candidate }: { baseline: Arm; candidate: Arm }) {
  return <Section title="Hai điểm quảng bá trên mặt bằng" description="Viền xanh đánh dấu vùng của điểm quảng bá trong mỗi phương án.">
    <div className="decision-maps">{([['Gốc', baseline], ['Thử', candidate]] as const).map(([label, arm]) =>
      <LayoutMap key={label + arm.targetZoneId} label={label} arm={arm}/>)}</div>
  </Section>;
}

function LayoutMap({ label, arm }: { label: string; arm: Arm }) {
  const [selected, setSelected] = useState(arm.targetZoneId ?? '');
  if (!arm.map) return null;
  return <div><h3>{label} · {arm.map.zones.find(zone => zone.id === arm.targetZoneId)?.label}</h3>
    <BehaviorMap map={arm.map} selectedZone={selected} onZone={setSelected} showHeat={false} heatmap={{ cellSize: 1, max: 0, cells: [] }}/>
  </div>;
}

export const decisionRoute = kindRoute;

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { EChart } from '../ui/Chart';
import { Button, Empty, ErrorState, Loading, Section, Stat, Status } from '../ui/primitives';
import { heatColor } from '../scene/sceneMaterials';
import { BehaviorMap, type BehaviorMapProps } from './BehaviorMap';
import './behavior-workspace.css';
import type { AnalyticsContext, Camera, ResearchContext } from '../workspaceContext';

type Mode = 'SIMULATION' | 'RESEARCH' | 'RETAIL_PILOT';
type Filters = { camera: Camera; start: number; end: number; cell: number; layout: 'fixture' | 'saved'; revision?: number };
type Behavior = {
  schemaVersion: 1; status: 'AVAILABLE' | 'NO_PROCESSED_FRAMES'; metricVersion: string;
  scope: { mode: Mode; cameraId: Camera | null; datasetId: string; siteId: string; floorId: string; layoutRevision: string | number;
    sourceClock: string; coordinateRef: string; timebase: { numerator: number; denominator: number }; ticksPerFrame: number };
  window: { start: number; end: number; startTicks: number; endTicks: number; seconds: number };
  map: BehaviorMapProps['map'];
  quality: { processedFrames: number; expectedFrames: number; unavailableFrames: number; unprocessedFrames: number; observed: number;
    mapped: number; rejected: number; missing: number; terminated: number; emptyDetectionFrames: number | null; eligiblePairs: number;
    rawPairs: number; coveredTimelinePairs: number; unknownTimelinePairs: number; fragments: number };
  occupancy: { series: { frame: number; count: number | null }[]; peak: number | null; mean: number | null; current: number | null;
    numerator: number; denominator: number };
  heatmap: BehaviorMapProps['heatmap'] & { seconds: number; excludedRawSeconds: number };
  dwell: { zones: { id: string; label: string; observedSeconds: number; validSamples: number; latestCount: number | null;
    completeVisits: number; censoredVisits: number; positiveVisits: number; meanObservedFragmentSeconds: number | null;
    visits: { left: string; right: string; seconds: number }[] }[] };
  transitions: { edges: { from: string; to: string; count: number }[]; count: number; denominator: number; unknown: number };
  fragments: { id: string; trackId: string; startFrame: number; endFrame: number; seconds: number; projectedMetres: number;
    points: number[][]; zoneSequence: (string | null)[] }[];
  capabilities: { footfall: { arrivals: number | null }; queue: { checkoutArrivals?: number; comparison?: {
    baseline: { metrics: { waitingAtHorizon: number } }; alternative: { metrics: { waitingAtHorizon: number } } } } };
};

const fmt = (value: number | null) => value === null ? 'Chưa có dữ liệu' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(value);
const names: Record<string, string> = { WINDOW: 'Biên cửa sổ', GAP: 'Gián đoạn', COVERAGE_OR_PROJECTION: 'Phép chiếu bị loại',
  TERMINATED: 'Kết thúc theo dõi', UNKNOWN: 'Chưa rõ', ZONE_CHANGE: 'Có quan sát đổi vùng' };

async function loadBehavior(mode: Exclude<Mode, 'RETAIL_PILOT'>, filters: Filters, signal: AbortSignal): Promise<Behavior> {
  const query = new URLSearchParams({ mode, source: mode === 'RESEARCH' ? 'citic' : 'r11',
    start: String(filters.start), end: String(filters.end), cell: String(filters.cell) });
  if (mode === 'RESEARCH') query.set('camera', filters.camera);
  else {
    query.set('layout', filters.layout);
    if (filters.layout === 'saved' && filters.revision !== undefined) query.set('revision', String(filters.revision));
  }
  const response = await fetch('/behavior/analytics.json?' + query, { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? 'Chưa tải được phân tích.');
  if (data.schemaVersion !== 1 || data.scope?.mode !== mode || data.scope.cameraId !== (mode === 'RESEARCH' ? filters.camera : null) ||
      data.window?.start !== filters.start || data.window?.end !== filters.end) throw new Error('Phản hồi ngoài phạm vi đã chọn.');
  return data;
}

type BehaviorProps = {
  mode: Mode; researchContext: ResearchContext; retailContext: AnalyticsContext;
  onResearchChange: (value: ResearchContext) => void; onRetailChange: (value: AnalyticsContext) => void;
  onOpenRetail: (value: AnalyticsContext) => void;
  onOpenTwin: (camera: Camera | null, frame: number) => void; onNavigate: (route: string) => void;
};

export function BehaviorWorkspace({ mode, ...props }: BehaviorProps) {
  if (mode === 'RETAIL_PILOT') return <Empty title="Cửa hàng pilot chưa kết nối" description="Cần nguồn camera và mặt bằng đủ điều kiện."
    action={<Button onClick={() => props.onNavigate('setup')}>Xem yêu cầu triển khai</Button>}/>;
  return <BehaviorView key={mode} mode={mode} {...props}/>;
}

function BehaviorView({ mode, researchContext, retailContext, onResearchChange, onRetailChange, onOpenRetail, onOpenTwin, onNavigate }:
  Omit<BehaviorProps, 'mode'> & { mode: Exclude<Mode, 'RETAIL_PILOT'> }) {
  const research = mode === 'RESEARCH';
  const maximum = research ? 750 : 240;
  const [filters, setFilters] = useState<Filters>({ camera: researchContext.camera,
    start: research ? researchContext.start : retailContext.start, end: research ? researchContext.end : retailContext.end,
    cell: research ? .5 : 1, layout: research ? 'fixture' : retailContext.layout,
    revision: research ? undefined : retailContext.revision });
  const [start, setStart] = useState(String(filters.start));
  const [end, setEnd] = useState(String(filters.end));
  const [showHeat, setShowHeat] = useState(true);
  const [zoneId, setZoneId] = useState(research ? researchContext.zone : retailContext.zone);
  const [fragmentId, setFragmentId] = useState('');
  const request = useQuery({ queryKey: ['behavior', mode, filters], queryFn: ({ signal }) => loadBehavior(mode, filters, signal),
    retry: false, staleTime: 0, refetchOnMount: 'always' });
  const result = filters.layout === 'saved' && request.isFetching ? undefined : request.data;
  const zone = result?.dwell.zones.find(row => row.id === zoneId);
  const fragment = result?.fragments.find(row => row.id === fragmentId);
  const interval = result ? result.scope.ticksPerFrame * result.scope.timebase.numerator / result.scope.timebase.denominator : 1;
  const visibleFlows = result?.transitions.edges.filter(edge => !zone || edge.from === zone.id || edge.to === zone.id) ?? [];
  const validWindow = start !== '' && end !== '' && Number.isInteger(Number(start)) && Number.isInteger(Number(end)) &&
    Number(start) >= 0 && Number(start) < Number(end) && Number(end) <= maximum;
  const queue = result?.capabilities.queue.comparison;
  const retailScope = (next: Filters, zone: string): AnalyticsContext => ({
    start: next.start, end: next.end, revision: next.revision, layout: next.layout, zone,
    sku: zone === retailContext.zone ? retailContext.sku : '',
  });
  const apply = (next: Filters, zone: string) => {
    setFilters(next);
    setZoneId(zone);
    if (research) onResearchChange({ ...researchContext, camera: next.camera, start: next.start, end: next.end, zone });
    else onRetailChange(retailScope(next, zone));
  };
  useEffect(() => {
    const revision = result?.scope.layoutRevision;
    if (!research && filters.layout === 'saved' && filters.revision === undefined && typeof revision === 'number' && !request.isError) {
      const next = { ...filters, revision };
      setFilters(next);
      onRetailChange({ ...retailContext, revision });
    }
  }, [research, filters, result, onRetailChange, retailContext, request.isError]);
  const selectZone = (id: string) => apply(filters, id);
  function applyWindow() {
    setFragmentId('');
    apply({ ...filters, start: Number(start), end: Number(end) }, zoneId);
  }
  return <div className="behavior-workspace">
    <Section title={research ? 'CITIC Capture 3 · Sảnh HA' : 'Hiện diện trong cửa hàng mô phỏng'}
      description={research ? 'Phân tích từng camera từ quan sát dự đoán đã chiếu lên mặt bằng.' : 'Phân loại lại vị trí trên quỹ đạo R11 đã có theo ranh giới khu vực đã chọn.'}
      action={<Status tone={research ? 'neutral' : 'warning'}>{research ? 'Nghiên cứu phi bán lẻ' : 'Dữ liệu mô phỏng'}</Status>}>
      <form className="behavior-filters" onSubmit={event => { event.preventDefault(); if (validWindow) applyWindow(); }}>
        {research ? <label>Camera<select value={filters.camera} onChange={event => {
          const camera = event.currentTarget.value as Camera;
          setFragmentId(''); apply({ ...filters, camera }, '');
        }} aria-label="Camera phân tích"><option>HallSeg</option><option>HallWide</option></select></label>
          : <label>Bố trí<select aria-label="Bố trí phân tích" value={filters.layout} onChange={event => {
            const layout = event.currentTarget.value as Filters['layout'];
            setFragmentId(''); apply({ ...filters, layout, revision: undefined }, '');
          }}><option value="fixture">Mặt bằng mẫu</option><option value="saved">Bản cấu hình mới nhất</option></select></label>}
        <label>Bắt đầu ({research ? 'khung' : 's'})<input aria-label="Mốc bắt đầu" type="number" min={0} max={maximum - 1} value={start} onChange={event => setStart(event.currentTarget.value)}/></label>
        <label>Đến trước ({research ? 'khung' : 's'})<input aria-label="Mốc kết thúc" type="number" min={1} max={maximum} value={end} onChange={event => setEnd(event.currentTarget.value)}/></label>
        <label>Ô lưới<select aria-label="Kích thước ô lưới" value={filters.cell} onChange={event => {
          const cell = Number(event.currentTarget.value); setFilters(current => ({ ...current, cell }));
        }}><option value="0.5">0,5 m</option><option value="1">1 m</option><option value="2">2 m</option></select></label>
        <Button type="submit" variant="primary" disabled={!validWindow}>Áp dụng cửa sổ</Button>
        {!research && <Button type="button" onClick={() => {
          if (filters.revision === undefined) void request.refetch();
          else apply({ ...filters, revision: undefined }, zoneId);
        }}>Tải lại bố trí</Button>}
        {!research && result && <Button type="button" onClick={() => onOpenRetail(retailScope(filters, zone?.id ?? ''))}>Mở phân tích kinh doanh</Button>}
      </form>
      {!validWindow && <p className="behavior-message" role="alert">Mốc bắt đầu phải nhỏ hơn mốc kết thúc trong phạm vi 0–{maximum}.</p>}
      {result && <p className="behavior-message" data-window={`${result.window.start},${result.window.end}`}>
        [{result.window.start}, {result.window.end}) {research ? `khung · PTS ${result.window.startTicks}–${result.window.endTicks}` :
          `giây · r11-graph-v1 · bản bố trí ${result.scope.layoutRevision}`} · {fmt(result.window.seconds)} giây
      </p>}
    </Section>
    {request.isPending || filters.layout === 'saved' && request.isFetching ? <Loading label="Đang tính phân tích…"/> : request.isError ? <ErrorState error={request.error} onRetry={() => void request.refetch()}/> : result && <>
      {result.status === 'NO_PROCESSED_FRAMES' && <Empty title="Cửa sổ chưa có khung đã xử lý"/>}
      <div className="behavior-summary" aria-label="Hiện diện theo cửa sổ">
        <Stat label="Mốc cuối cửa sổ" value={fmt(result.occupancy.current)}/>
        <Stat label="Cao nhất trong cửa sổ" value={fmt(result.occupancy.peak)}/>
        <Stat label="Trung bình mỗi mẫu đã xử lý" value={fmt(result.occupancy.mean)} note={`${result.occupancy.numerator} lượt track-mẫu / ${result.occupancy.denominator} mẫu`}/>
      </div>
      <div className="behavior-grid">
        <Section title="Mặt bằng và mật độ" description={research ? 'Nét đứt là vùng phủ công bố của camera. Vùng xám chưa được quan sát.' : 'Mặt bằng tổng hợp, trục Y hướng lên.'}
          action={<label className="behavior-toggle"><input type="checkbox" checked={showHeat} onChange={event => setShowHeat(event.currentTarget.checked)}/> Hiện mật độ</label>}>
          <BehaviorMap map={result.map} heatmap={result.heatmap} showHeat={showHeat} selectedZone={zone?.id ?? ''} onZone={selectZone} fragment={fragment?.points}/>
          {showHeat && <div className="behavior-message behavior-legend">
            {result.quality.eligiblePairs > 0 ? <>
              <div aria-hidden="true">{[0, .2, .4, .6, .8, 1].map(ratio => <span key={ratio} style={{ background: heatColor(ratio * 100, 100).getStyle() }}/>)}</div>
              <p>0–{fmt(result.heatmap.max)} giây-quỹ đạo/ô · {fmt(result.heatmap.seconds)} giây-quỹ đạo có dữ liệu · thang màu riêng cho cửa sổ</p>
            </> : <p>Chưa có cặp quan sát liên tiếp hợp lệ để tính mật độ.</p>}
          </div>}
        </Section>
        <Section title="Thời gian hiện diện theo khu vực" description="Chỉ cộng khoảng giữa hai quan sát liên tiếp, hợp lệ và cùng khu vực.">
          <div className="behavior-detail">
            <label>Khu vực<select aria-label="Khu vực phân tích" value={zone?.id ?? ''} onChange={event => selectZone(event.currentTarget.value)}>
              <option value="">Tất cả khu vực</option>{result.dwell.zones.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
            </select></label>
            {zone ? <>
              <p data-zone-result={zone.id}><strong>{zone.label}</strong> · {fmt(zone.observedSeconds)} giây-quỹ đạo</p>
              <p>{zone.validSamples} lượt track-mẫu · {fmt(zone.latestCount)} tại mốc cuối</p>
              <p>{zone.visits.length} đoạn · {zone.completeVisits} có quan sát hai biên · {zone.censoredVisits} thiếu ít nhất một biên</p>
              <p>Trung bình đoạn có thời lượng · {fmt(zone.meanObservedFragmentSeconds)}{zone.positiveVisits ? ` giây · ${zone.positiveVisits} đoạn` : ''}</p>
              {!!zone.visits.length && <details><summary>Biên quan sát từng đoạn</summary><ul>{zone.visits.map((visit, index) =>
                <li key={index}>{fmt(visit.seconds)} s · {names[visit.left]} / {names[visit.right]}</li>)}</ul></details>}
            </> : <ol className="behavior-zone-list">{[...result.dwell.zones].sort((a, b) => b.observedSeconds - a.observedSeconds).map(row =>
              <li key={row.id}><button type="button" onClick={() => selectZone(row.id)}>{row.label}</button><span>{row.validSamples ? `${fmt(row.observedSeconds)} s` : 'Chưa có quan sát'}</span></li>)}</ol>}
          </div>
        </Section>
      </div>
      <Section title="Hiện diện theo thời gian" description="Mỗi điểm là số quỹ đạo định vị được. Khoảng trống thể hiện mẫu chưa xử lý.">
        <EChart label="Số quỹ đạo theo thời gian" height={230} option={{ animation: false, grid: { left: 45, right: 20, top: 25, bottom: 38 },
          tooltip: { trigger: 'axis' }, xAxis: { type: 'value', name: 's', min: result.window.start * interval, max: result.window.end * interval },
          yAxis: { type: 'value', min: 0, minInterval: 1 }, series: [{ type: 'line', name: 'Quỹ đạo', showSymbol: result.occupancy.series.length <= 10,
            connectNulls: false, step: 'end', data: result.occupancy.series.map(row => [row.frame * interval, row.count]) }] }}/>
      </Section>
      <div className="behavior-grid">
        <Section title="Chuyển vùng quan sát được" description={`${result.transitions.count} chuyển vùng / ${result.transitions.denominator} cặp hợp lệ trong hai vùng`}>
          <div className="behavior-detail">{visibleFlows.length ? <table><thead><tr><th>Từ</th><th>Đến</th><th>Lượt</th></tr></thead>
            <tbody>{visibleFlows.map(row => <tr key={`${row.from}/${row.to}`}><td>{result.map.zones.find(zone => zone.id === row.from)?.label}</td>
              <td>{result.map.zones.find(zone => zone.id === row.to)?.label}</td><td>{row.count}</td></tr>)}</tbody></table> : <p>Chưa có chuyển vùng đủ điều kiện trong lựa chọn này.</p>}
            <p>{result.transitions.unknown} cặp thiếu liên tục, thiếu vị trí hoặc ngoài vùng. Chuyển vùng là đổi polygon giữa hai mẫu.</p>
          </div>
        </Section>
        <Section title="Đoạn hành trình" description="Chọn một đoạn liên tục để xem trên mặt bằng.">
          <div className="behavior-detail">
            <label>Đoạn quỹ đạo<select aria-label="Đoạn quỹ đạo" value={fragment?.id ?? ''} onChange={event => setFragmentId(event.currentTarget.value)}>
              <option value="">Chọn đoạn</option>{result.fragments.map(row => <option key={row.id} value={row.id}>{row.trackId} · {row.startFrame}–{row.endFrame}</option>)}
            </select></label>
            {fragment && <p>{fmt(fragment.projectedMetres)} m chiếu · {fmt(fragment.seconds)} s · {fragment.zoneSequence.map(id =>
              result.map.zones.find(zone => zone.id === id)?.label ?? 'Ngoài khu vực').join(' → ')}</p>}
            <Button onClick={() => onOpenTwin(result.scope.cameraId, fragment?.startFrame ?? result.window.start)}>Mở Digital Twin</Button>
          </div>
        </Section>
      </div>
      <Section title="Chất lượng dữ liệu" description={`${result.scope.datasetId} · ${result.scope.siteId}/${result.scope.floorId} · ${result.scope.coordinateRef} · Metric v${result.metricVersion}`}>
        <div className="behavior-detail">
          <p>{result.quality.processedFrames}/{result.quality.expectedFrames} mẫu đã xử lý · {result.quality.unavailableFrames} thiếu · {result.quality.unprocessedFrames} chưa xử lý</p>
          <p>{result.quality.mapped}/{result.quality.observed} quan sát có vị trí · {result.quality.rejected} phép chiếu bị loại · {result.quality.missing} bản ghi mất quan sát · {result.quality.terminated} bản ghi kết thúc</p>
          <p>{result.quality.eligiblePairs}/{result.quality.rawPairs} cặp quan sát liên tiếp hợp lệ · {result.quality.unknownTimelinePairs} khoảng thời gian chưa có cặp hợp lệ</p>
          {result.quality.emptyDetectionFrames !== null && <p>{result.quality.emptyDetectionFrames} khung đã xử lý chưa có phát hiện. Điều này chưa xác nhận khu vực trống.</p>}
          <p>{research ? 'Lượt vào và hàng chờ chưa đủ dữ liệu. Hiện diện tính theo từng camera trong sảnh nghiên cứu.' :
            `${fmt(result.capabilities.footfall.arrivals)} lượt vào theo sự kiện mô phỏng trong cửa sổ. Chỉ số hiện diện chưa đo tương tác sản phẩm hoặc mua hàng.`}</p>
          {queue && <p>{result.capabilities.queue.checkoutArrivals} lượt đến quầy trong fixture gốc 0–240 s · {queue.baseline.metrics.waitingAtHorizon} chờ cuối kỳ với 1 quầy và {queue.alternative.metrics.waitingAtHorizon} với 2 quầy (45 s/lượt). <Button variant="ghost" onClick={() => onNavigate('operations')}>Xem vận hành</Button></p>}
        </div>
      </Section>
    </>}
  </div>;
}

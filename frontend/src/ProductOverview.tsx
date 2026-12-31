import { onlineManager, type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Activity, ArrowRight, Box, Camera, Package, ShoppingBag, Users } from 'lucide-react';
import { z } from 'zod';
import { api } from './api';
import { EvidenceStateSummary } from './EvidenceState';
import {
  evidenceStateSchema, matchShelfSchedule, matchesShelfForecast, shelfComparisonControls, shelfDecisionSchema,
  retailWindowChecks, verifyEvidenceView,
} from './evidence-state';
import type { ResearchDataset } from './citic';
import type { Selection, SourceMode } from './types-ui';
import { Button, ErrorState, Loading, Section, Stat, Status, money, number } from './ui/primitives';
import './product-overview.css';

type Props = {
  mode: SourceMode;
  onNavigate: (route: string, selection?: Selection) => void;
  onOpenResearch: (dataset: ResearchDataset, route: 'twin' | 'behavior' | 'camera' | 'research') => void;
};

const count = z.number().int().nonnegative();
const interval = z.object({ startSeconds: count, endSeconds: count, arrivals: count });
const scope = z.object({ storeId: z.string(), floorId: z.string(), fixtureRevision: z.string(),
  clockId: z.string(), layoutRevision: count, placementRevision: z.string(), start: count, end: count });
// Check the raw response before stripping metadata. A missing forecast
// withholds the shelf comparison but leaves a valid closing count visible.
export const retailOverviewSchema = z.object({
  schemaVersion: z.literal(1), status: z.literal('AVAILABLE'), mode: z.literal('SIMULATION'), provenance: z.literal('synthetic'),
  layout: z.literal('fixture'), scope: scope.extend({ layoutVersion: z.string() }),
  catalog: z.array(z.object({ sku: z.string(), forecast: z.unknown() })).catch([]),
  placements: z.array(z.object({
    sku: z.string(), shelfId: z.string(), shelfName: z.string(), zoneId: z.string(),
    fromSeconds: count, toSeconds: count, placementRevision: z.string(), layoutRevision: count,
    status: z.string(), provenance: z.string(),
  })).optional(),
  compatibility: z.object({ status: z.literal('AVAILABLE'), mismatches: z.array(z.string()).optional() }),
  behavior: z.object({
    arrivals: count,
    occupancy: z.object({ mean: z.number().nonnegative().nullable(), peak: count.nullable() }),
  }),
  sales: z.object({ status: z.literal('AVAILABLE'), grossRecordedMinor: count, transactions: count }),
  inventory: z.object({
    status: z.enum(['AVAILABLE', 'UNAVAILABLE']), throughSeconds: count.nullable(),
    rows: z.array(z.object({ sku: z.string(), name: z.string(), onHandUnits: count,
      status: z.enum(['STOCKOUT', 'LOW_STOCK', 'IN_STOCK']) })),
  }),
}).and(z.unknown().transform(retailWindowChecks));
const decisionSchema = z.object({
  schemaVersion: z.literal(1), status: z.literal('AVAILABLE'), mode: z.literal('SIMULATION'), provenance: z.literal('synthetic'),
  kind: z.literal('checkout'), scope,
  baseline: z.object({
    parameters: z.object({ counters: count, serviceSeconds: count }),
    metrics: z.object({ waitingAtHorizon: count, arrivalCount: count }),
  }),
});
const staffingSchema = z.object({
  schemaVersion: z.literal(1), status: z.literal('AVAILABLE'), mode: z.literal('SIMULATION'), provenance: z.literal('synthetic'),
  kind: z.literal('staffing'), scope,
  source: z.object({ bins: z.array(interval), priority: z.array(interval), checkoutBins: z.array(interval),
    topZone: z.object({ id: z.string(), label: z.string(), dwellSeconds: z.number().nonnegative() }).nullable() }),
});
const researchSummarySchema = z.object({
  schemaVersion: z.literal(1), status: z.literal('AVAILABLE'),
  scope: z.object({ mode: z.literal('RESEARCH'), cameraId: z.enum(['HallSeg', 'HallWide']),
    datasetId: z.literal('citic-mtmc'), siteId: z.literal('CITIC'), floorId: z.literal('HA') }),
  occupancy: z.object({ peak: count.nullable() }),
  quality: z.object({ processedFrames: count, expectedFrames: count, mapped: count, observed: count, rejected: count }),
});

async function get<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal }).catch((error: unknown) => {
    if (signal.aborted) throw error;
    throw new Error('Mất kết nối với SmartStore. Hãy kiểm tra kết nối rồi tải lại.');
  });
  const body = await response.json().catch(() => null);
  signal.throwIfAborted();
  const result = schema.safeParse(body);
  if (!response.ok || !result.success) {
    throw new Error('Dữ liệu chưa khả dụng hoặc chưa khớp với nguồn đã chọn.');
  }
  return result.data;
}

type Scope = z.infer<typeof scope>;
function sameScope(a: Scope, b: Scope) {
  return a.storeId === b.storeId && a.floorId === b.floorId && a.fixtureRevision === b.fixtureRevision &&
    a.clockId === b.clockId && a.layoutRevision === b.layoutRevision && a.placementRevision === b.placementRevision &&
    a.start === b.start && a.end === b.end;
}

export function ProductOverview(props: Props) {
  if (props.mode === 'RESEARCH') return <ResearchOverview {...props}/>;
  if (props.mode === 'RETAIL_PILOT') return <PilotOverview onNavigate={props.onNavigate}/>;
  return <SimulationOverview onNavigate={props.onNavigate}/>;
}

class ShelfComparisonMismatch extends Error {}

export async function loadShelfEvidence(signal: AbortSignal) {
  const state = await verifyEvidenceView(await get('/store/evidence-state.json', evidenceStateSchema, signal));
  signal.throwIfAborted();
  if (state.simulatedState.status === 'WITHHELD') return { state, schedule: null };
  const zone = state.decision?.zoneId;
  if (!zone) throw new Error('Chưa xác nhận khu vực của kệ.');
  const query = new URLSearchParams({
    mode: 'SIMULATION', kind: 'inventory', zone, ...shelfComparisonControls(state.simulatedState),
  });
  const decision = await get('/store/decision-context.json?' + query, shelfDecisionSchema, signal);
  const schedule = matchShelfSchedule(state, decision);
  if (!schedule) throw new ShelfComparisonMismatch('Kết quả phát lại không khớp với lịch nhập hàng mô phỏng.');
  return { state, schedule };
}

// A shelf comparison is valid only after both sources have been checked on this visit.
const shelfQuery = { refetchOnMount: 'always', staleTime: 0, retry: false } as const;
const retailKey = ['overview', 'retail'] as const;
const evidenceKey = ['overview', 'evidence-state'] as const;

export function recheckShelf(client: QueryClient) {
  // Refetch alone reuses a pending first read. Cancel it on either side
  // of the join, but keep settled retail metrics visible during a retry.
  const retail = { queryKey: retailKey, exact: true };
  return Promise.all([
    client.resetQueries({ queryKey: evidenceKey, exact: true }),
    client.getQueryData(retailKey) === undefined ? client.resetQueries(retail) : client.refetchQueries(retail),
  ]);
}

function SimulationOverview({ onNavigate }: Pick<Props, 'onNavigate'>) {
  const client = useQueryClient();
  const retail = useQuery({ ...shelfQuery, queryKey: retailKey,
    queryFn: ({ signal }) => get('/store/retail-context.json?mode=SIMULATION&layout=fixture', retailOverviewSchema, signal) });
  const checkout = useQuery({ queryKey: ['overview', 'checkout'],
    queryFn: ({ signal }) => get('/store/decision-context.json?mode=SIMULATION&kind=checkout&layout=fixture', decisionSchema, signal), retry: false });
  const staffing = useQuery({ queryKey: ['overview', 'staffing'],
    queryFn: ({ signal }) => get('/store/decision-context.json?mode=SIMULATION&kind=staffing&layout=fixture', staffingSchema, signal), retry: false });
  const evidence = useQuery({ ...shelfQuery, queryKey: evidenceKey, queryFn: ({ signal }) => loadShelfEvidence(signal) });

  // An idle query does not become paused on its own. Discard the comparison
  // on disconnect so that both reads must settle again after reconnect.
  useEffect(() => onlineManager.subscribe(online => {
    if (!online) void recheckShelf(client);
  }), [client]);
  const retryOverview = () => void recheckShelf(client);

  if (retail.isPaused) return <Loading label="Đang chờ kết nối để kiểm tra lại tổng quan mô phỏng…"/>;
  if (retail.isError) return <ErrorState error={retail.error} onRetry={retryOverview}/>;
  if (!retail.data) return <Loading label="Đang tải tổng quan cửa hàng mô phỏng…"/>;
  const { behavior, sales, inventory, scope: retailScope } = retail.data;
  const checkoutMatch = checkout.data && sameScope(retailScope, checkout.data.scope);
  const staffingMatch = staffing.data && sameScope(retailScope, staffing.data.scope);
  const queue = checkoutMatch ? checkout.data?.baseline : undefined;
  const profile = staffingMatch ? staffing.data?.source : undefined;
  const priority = profile?.priority[0];
  const topZone = profile?.topZone;
  const consistentWindow = retail.data.shelfWindowValid;
  const duplicateSku = new Set(inventory.rows.map(row => row.sku)).size !== inventory.rows.length;
  const consistentBalance = retail.data.balanceWindowValid && inventory.status === 'AVAILABLE' && inventory.throughSeconds === retailScope.end &&
    inventory.rows.length > 0 && !duplicateSku && inventory.rows.every(row => (row.status === 'STOCKOUT') === (row.onHandUnits === 0));
  const stockouts = consistentBalance ? inventory.rows.filter(item => item.status === 'STOCKOUT') : undefined;
  const state = evidence.isError ? undefined : evidence.data?.state;
  const schedule = evidence.data?.schedule;
  const decision = state?.decision;
  const stockout = stockouts?.find(item => item.sku === decision?.sku && item.onHandUnits === 0);
  const placements = retail.data.placements?.filter(row => row.sku === decision?.sku) ?? [];
  const placement = placements.length === 1 ? placements[0] : undefined;
  const shelf = consistentWindow && decision && placement && placement.zoneId === decision.zoneId &&
    placement.status === 'ACTIVE' && placement.provenance === 'synthetic' &&
    placement.placementRevision === retailScope.placementRevision && placement.layoutRevision === retailScope.layoutRevision &&
    placement.fromSeconds === retailScope.start && placement.toSeconds === retailScope.end &&
    decision.objectReference === 'shelf.' + placement.shelfId + '.stockStatus' ? placement : undefined;
  const aligned = state && sameScope(retailScope, state.scope) && retailScope.layoutVersion === state.scope.layoutVersion;
  const forecastMatch = state && decision?.state === 'CANDIDATE' && schedule && matchesShelfForecast(state, retail.data.catalog, schedule);
  const eligible = !decision || decision.state === 'HOLD_FOR_REVIEW' || (stockout && shelf && forecastMatch);
  const unavailableReason = evidence.error instanceof ShelfComparisonMismatch ? evidence.error.message
    : !aligned ? undefined
    : !consistentWindow ? 'Chưa xác nhận được cùng mặt bằng, nguồn và kỳ mô phỏng.'
    : duplicateSku ? 'Có nhiều số dư cho cùng một mã sản phẩm. Cần đối chiếu tồn cuối kỳ.'
    : !stockout ? 'Chưa xác nhận được sản phẩm đã hết hàng vào cuối kỳ.'
    : !shelf ? 'Chưa xác định được kệ của sản phẩm trong kỳ.'
    : !forecastMatch ? 'Dự báo hoặc lịch nhận hàng không khớp với kỳ mô phỏng.' : undefined;
  const period = `${retailScope.start}–${retailScope.end} giây · Mặt bằng mẫu`;

  return <div className="manager-overview">
    <Section title="Tình hình cửa hàng" description={period} className="manager-overview-summary"
      action={<Status tone="warning">Mô phỏng</Status>}>
      <div className="manager-overview-stats">
        <Stat label="Lượt vào" value={number(behavior.arrivals)} note="Lượt trong kỳ" icon={Users}/>
        <Stat label="Hiện diện trung bình" value={number(behavior.occupancy.mean)} note={`Quỹ đạo/mẫu · đỉnh ${number(behavior.occupancy.peak)}`} icon={Activity}/>
        <Stat label="Tổng tiền ghi trên POS" value={money(sales.grossRecordedMinor)} note={`${number(sales.transactions)} biên lai`} icon={ShoppingBag}/>
        <Stat label="SKU hết hàng" value={number(stockouts?.length)} note={!consistentBalance ? 'Tồn kho chưa khả dụng'
          : `Tồn tại giây ${number(inventory.throughSeconds)}`} icon={Package}/>
        <Stat label="Lượt chờ cuối kỳ" value={number(queue?.metrics.waitingAtHorizon)} note={queue ?
          `${queue.parameters.counters} quầy · ${queue.parameters.serviceSeconds} giây/lượt` :
          checkout.isPending ? 'Đang tải phương án gốc' : 'Phương án gốc chưa khả dụng'} icon={Activity}/>
      </div>
    </Section>

    {evidence.isPaused ? <Loading label="Đang chờ kết nối để kiểm tra lại bằng chứng trên kệ…"/> :
      <EvidenceStateSummary data={aligned && eligible ? state : undefined}
        loading={evidence.isPending || evidence.isFetching || retail.isFetching} unavailableReason={unavailableReason}
        product={shelf ? stockout?.name : undefined} shelf={shelf?.shelfName} onRetry={retryOverview}/>}

    <div className="manager-overview-grid">
      <Section title="Việc cần xem xét" description="Mở phương án với đúng sản phẩm hoặc phạm vi nguồn." className="manager-actions">
        <ul className="manager-rows">
          {queue && queue.metrics.waitingAtHorizon > 0 && <li><div><Status tone="warning">Quầy thanh toán</Status>
            <h3>{number(queue.metrics.waitingAtHorizon)} lượt còn chờ cuối kỳ</h3>
            <p>{number(queue.metrics.arrivalCount)} lượt đến quầy trong phương án gốc.</p></div>
            <Button onClick={() => onNavigate('what-if-checkout', { kind: 'zone', id: 'checkout', source: 'synthetic' })}>
              So sánh số quầy<ArrowRight aria-hidden size={15}/>
            </Button>
          </li>}
          {priority && <li><div><Status>Nhân sự</Status><h3>Khung cần quan sát</h3>
            <p>{number(priority.arrivals)} lượt vào trong khung {number(priority.startSeconds)}–{number(priority.endSeconds)} giây.</p></div>
            <Button onClick={() => onNavigate('what-if-staffing')}>Xem tải theo khung<ArrowRight aria-hidden size={15}/></Button>
          </li>}
        </ul>
        {!queue?.metrics.waitingAtHorizon && !priority && <p className="manager-message">
          {checkout.isPending || staffing.isPending ? 'Đang đối chiếu các chỉ số để tìm việc cần xem xét…'
            : inventory.status === 'UNAVAILABLE' || !checkoutMatch || !staffingMatch ? 'Chưa đủ dữ liệu để xác định các việc cần xem xét.'
            : 'Kỳ này chưa phát hiện vấn đề về hàng chờ.'}
        </p>}
        {checkout.isError || checkout.data && !checkoutMatch ? <div className="manager-inline-error" role="status">
          <p>Chưa có kết quả quầy cùng phạm vi.</p><Button onClick={() => void checkout.refetch()}>Tải lại số lượt chờ</Button>
        </div> : null}
      </Section>

      <Section title="Nhịp vào cửa hàng" description="Lượt đến theo từng khung thời gian.">
        {profile ? <ArrivalProfile bins={profile.bins} checkoutBins={profile.checkoutBins}/> :
          staffing.isPending ? <p className="manager-message" role="status">Đang tải nhịp lượt vào…</p> :
            <div className="manager-inline-error" role="status">
              <p>Chưa có số lượt vào theo khung cùng phạm vi.</p><Button onClick={() => void staffing.refetch()}>Tải lại nhịp lượt vào</Button>
            </div>}
        {topZone && <div className="manager-zone">
          <span>{topZone.label}</span><p>{number(topZone.dwellSeconds)} giây hiện diện cộng dồn theo quỹ đạo.</p>
          <Button variant="ghost" onClick={() => onNavigate('behavior', {
            kind: 'zone', id: topZone.id, source: 'synthetic',
          })}>Xem hiện diện tại vùng này<ArrowRight aria-hidden size={15}/></Button>
        </div>}
      </Section>
    </div>

    <nav aria-label="Mở dữ liệu chi tiết" className="manager-detail-links">
      <Button onClick={() => onNavigate('twin')}><Box size={16} aria-hidden/>Mở Digital Twin</Button>
      <Button onClick={() => onNavigate('retail')}><ShoppingBag size={16} aria-hidden/>Mở phân tích kinh doanh</Button>
      <Button onClick={() => onNavigate('inventory')}><Package size={16} aria-hidden/>Kiểm tra tồn kho</Button>
    </nav>
  </div>;
}

type Interval = z.infer<typeof interval>;
function ArrivalProfile({ bins, checkoutBins }: { bins: Interval[]; checkoutBins: Interval[] }) {
  const max = Math.max(1, ...bins.map(bin => bin.arrivals), ...checkoutBins.map(bin => bin.arrivals));
  return <figure className="manager-arrivals">
    <figcaption><span>Vào cửa hàng</span><span>Đến quầy</span></figcaption>
    <ol>
      {bins.map(bin => {
        const checkout = checkoutBins.find(row => row.startSeconds === bin.startSeconds && row.endSeconds === bin.endSeconds);
        return <li key={bin.startSeconds} aria-label={`${bin.startSeconds}–${bin.endSeconds} giây, ${bin.arrivals} lượt vào, ${checkout?.arrivals ?? 'chưa rõ'} lượt đến quầy`}>
          <span>{bin.startSeconds}–{bin.endSeconds} s</span>
          <div className="manager-arrival-bars" aria-hidden>
            <div><i style={{ width: `${bin.arrivals / max * 100}%` }}/><span>{bin.arrivals}</span></div>
            <div><i style={{ width: `${(checkout?.arrivals ?? 0) / max * 100}%` }}/><span>{number(checkout?.arrivals)}</span></div>
          </div>
        </li>;
      })}
    </ol>
  </figure>;
}

const researchCameras = ['HallSeg', 'HallWide'] as const;
function ResearchOverview({ onNavigate, onOpenResearch }: Omit<Props, 'mode'>) {
  const research = useQuery({ queryKey: ['overview', 'research-sources'], queryFn: ({ signal }) => api.research(signal), retry: false });
  return <div className="manager-overview">
    <Section title="CITIC Capture 3" description="Video offline và vị trí dự đoán tại sảnh HA."
      action={<Status>Nghiên cứu phi bán lẻ</Status>}>
      {research.isPending ? <p className="manager-message" role="status">Đang xác minh nguồn nghiên cứu…</p> :
        research.isError ? <div className="manager-inline-error" role="status">
          <p>Chưa tải được thông tin nguồn nghiên cứu.</p><Button onClick={() => void research.refetch()}>Tải lại nguồn</Button>
        </div> : research.data.citic?.status === 'AVAILABLE' ?
          <ul className="manager-rows">{researchCameras.map(camera => <CameraSummary key={camera} camera={camera}/>)}</ul> :
          <p className="manager-message" role="status">CITIC chưa có video và mặt bằng khả dụng ở lần chạy này.</p>}
      <div className="manager-detail-links manager-section-links">
        <Button variant="primary" onClick={() => onOpenResearch('citic', 'twin')}><Camera size={16} aria-hidden/>Mở Digital Twin CITIC</Button>
        <Button onClick={() => onOpenResearch('citic', 'behavior')}>Mở phân tích hiện diện</Button>
      </div>
      <p className="manager-message">Mỗi quỹ đạo chỉ thuộc một camera và phiên ghi. Điểm chiếu minh họa vị trí theo mặt bằng nguồn.</p>
    </Section>
    <Section title="Nguồn nghiên cứu khác">
      <ul className="manager-rows">
        <li><div><h3>Site03</h3><p>Video và kết quả nghiên cứu theo phạm vi riêng.</p></div>
          <Button onClick={() => onOpenResearch('site03', 'research')}>Xem Site03<ArrowRight size={15} aria-hidden/></Button></li>
        <li><div><h3>RetailAction</h3><p>Mẫu video dùng để rà soát dự đoán tương tác.</p></div>
          <Button onClick={() => onNavigate('retailaction')}>Xem tương tác<ArrowRight size={15} aria-hidden/></Button></li>
      </ul>
    </Section>
  </div>;
}

function CameraSummary({ camera }: { camera: (typeof researchCameras)[number] }) {
  const query = useQuery({ queryKey: ['overview', 'citic-behavior', camera],
    queryFn: ({ signal }) => get('/behavior/analytics.json?mode=RESEARCH&source=citic&camera=' + camera,
      researchSummarySchema.refine(data => data.scope.cameraId === camera), signal), retry: false });
  const info = query.data;
  return <li><div><h3>{camera}</h3>
    {info ? <p>{number(info.quality.processedFrames)}/{number(info.quality.expectedFrames)} khung xử lý ·
      {' '}{number(info.quality.mapped)}/{number(info.quality.observed)} quan sát có vị trí ·
      {' '}{number(info.quality.rejected)} phép chiếu bị loại</p> :
      <p role="status">{query.isPending ? 'Đang tải thống kê camera…' : 'Chưa có thống kê cho camera này.'}</p>}</div>
    {info && <Status>Đỉnh hiện diện {number(info.occupancy.peak)}</Status>}
    {query.isError && <Button onClick={() => void query.refetch()}>Tải lại {camera}</Button>}
  </li>;
}

function PilotOverview({ onNavigate }: Pick<Props, 'onNavigate'>) {
  const pilot = useQuery({ queryKey: ['sources', 'pilot'], queryFn: ({ signal }) => api.pilot(signal), retry: false });
  return <Section title="Chuẩn bị kết nối cửa hàng thật" description="Cần đối chiếu nguồn từ cùng cửa hàng trước khi tổng hợp chỉ số."
    className="manager-overview" action={<Status tone="warning">Chưa kết nối</Status>}>
    {pilot.isPending && <p className="manager-message" role="status">Đang tải yêu cầu kết nối…</p>}
    {pilot.isError && <div className="manager-inline-error" role="status">
      <p>Chưa tải được yêu cầu kết nối.</p><Button onClick={() => void pilot.refetch()}>Tải lại yêu cầu</Button>
    </div>}
    {pilot.data && <ul className="manager-rows">{pilot.data.items.map(item => <li key={item.id}>
      <div><h3>{item.label}</h3><p>{item.requirement}</p></div>
    </li>)}</ul>}
    <div className="manager-detail-links manager-section-links">
      <Button variant="primary" onClick={() => onNavigate('setup')}>Mở cấu hình cửa hàng<ArrowRight size={15} aria-hidden/></Button>
    </div>
  </Section>;
}

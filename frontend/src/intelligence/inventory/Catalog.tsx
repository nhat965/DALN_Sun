import { useId, useState } from 'react';
import { readMark, scopeKey, useMarks } from './inspectionNotes';
import { InspectionSheet } from './InspectionSheet';
import { WorkFollowUp } from './WorkReview';
import { ArrowRight, ArrowUpRight, Boxes, ChevronLeft, ChevronRight, CircleAlert, ClipboardList, PackageX, Search, SlidersHorizontal, ShieldQuestion, TriangleAlert } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../ui/primitives';
import { InventoryPlot } from './InventoryPlot';
import { QueueRotation } from './QueueRotation';
import { actionLabels, asDate, fmt, issueLabels, listing, priorities, qualityLabels, statusLabels, useInventory,
  type Listing, type Navigate, type Product, type Query, type Selection } from './contract';

export function StockLabel({ status, threshold }: { status: keyof typeof statusLabels; threshold: number | null }) {
  if (status === 'IN_STOCK' && threshold === null) return <Status tone="neutral">Còn hàng · Chưa có ngưỡng</Status>;
  const tone = status === 'IN_STOCK' ? 'success' : ['UNKNOWN_INVENTORY', 'STALE_INVENTORY'].includes(status) ? 'neutral' :
    ['NEGATIVE_INVENTORY', 'CONFLICTED_INVENTORY', 'OUT_OF_STOCK_OBSERVED'].includes(status) ? 'danger' : 'warning';
  return <Status tone={tone}>{statusLabels[status]}</Status>;
}

export const resetFilters = Object.fromEntries(['category', 'q', 'status', 'quality', 'order', 'risk', 'issue', 'page', 'action', 'allocation', 'flow', 'gap', 'lastSeen'].map(k => [k, undefined]));
const clear = Object.keys(resetFilters);
export function Filter({ label, value, values, onChange, empty }: {
  label: string; value?: string; values: Record<string, string>; onChange: (s: string) => void; empty?: string;
}) {
  return <label>{label}<select value={value ?? ''} onChange={e => onChange(e.target.value)}>
    {empty && <option value="">{empty}</option>}
    {Object.entries(values).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
  </select></label>;
}
function filtersOf(params: Query) {
  return Object.fromEntries(clear.map(k => [k, params[k]]));
}

function Filters({ params, navigate, data }: { params: Query; navigate: Navigate; data?: Listing }) {
  const [search, setSearch] = useState(params.q ?? '');
  const pick = (k: string) => (v: string) => navigate({ [k]: v, page: undefined });
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const applied = clear.filter(k => !['q','page'].includes(k) && params[k]).length;
  return <div className="iv-filter-box">
    <form onSubmit={e => { e.preventDefault(); pick('q')(search.trim()); }}>
      <label>Mã hàng<span className="iv-input"><input type="search" value={search} placeholder="Tìm SKU" maxLength={48}
        pattern="[A-Za-z0-9_\-]*" onChange={e => { setSearch(e.target.value); if (!e.target.value) pick('q')(''); }}/>
        <button type="submit" aria-label="Tìm sản phẩm"><Search size={17}/></button></span></label>
    </form>
    <button type="button" className="iv-link iv-expand" aria-controls={controlsId} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      <SlidersHorizontal size={16}/> {expanded ? 'Thu gọn' : 'Bộ lọc'}{applied > 0 && ' (' + applied + ')'}
    </button>
    <div className="iv-filters" id={controlsId} data-expanded={expanded}>
    <Filter label="Danh mục" value={params.category} empty="Tất cả nhóm" values={Object.fromEntries(
      (data?.categories ?? [params.category ?? '']).filter(Boolean).map(v => [v, v]))} onChange={pick('category')}/>
    <Filter label="Tình trạng" value={params.status} empty="Mọi trạng thái" values={statusLabels} onChange={pick('status')}/>
    <Filter label="Rủi ro" value={params.risk} empty="Tất cả" values={{ risk: 'Có nguy cơ', zero: 'Tồn bằng 0', unknown: 'Chưa có số', unassessed: 'Còn hàng, chưa có ngưỡng', review: 'Cần xem' }} onChange={pick('risk')}/>
    <Filter label="Dữ liệu" value={params.quality} empty="Mọi mức" values={qualityLabels} onChange={pick('quality')}/>
    <Filter label="Sắp xếp" value={params.order ?? 'priority'} values={{ priority: 'Ưu tiên trước', sku: 'Mã hàng', balance: 'Tồn tăng dần', sales: 'Bán giảm dần' }} onChange={pick('order')}/>
    {(params.tab === 'anomalies' || params.issue) && <Filter label="Bất thường" value={params.issue} empty="Tất cả"
      values={Object.fromEntries((data?.issues ?? [params.issue ?? '']).filter(Boolean).map(v => [v, issueLabels[v] ?? v]))} onChange={pick('issue')}/>}
    {params.tab === 'queue' && <>
      <Filter label="Việc cần làm" empty="Mọi đề xuất" value={params.action}
        values={Object.fromEntries((data?.workGroups.map(g => g.action) ?? [params.action ?? '']).filter(Boolean)
          .map(v => [v, actionLabels[v] ?? v]))} onChange={pick('action')}/>
      <Filter label="Trong lịch kiểm tra" empty="Mọi công việc" value={params.allocation}
        values={{ proposed: 'Trong hạn mức', deferred: 'Đến hạn, chưa có lượt', monitoring: 'Theo dõi định kỳ' }}
        onChange={pick('allocation')}/>
    </>}
    <Button onClick={() => { setSearch(''); navigate(resetFilters); }}>Xoá lọc</Button>
    </div>
  </div>;
}

function Overview({ data, navigate, dataset }: { data: Listing; navigate: Navigate; dataset: string }) {
  const { counts: c, trend } = data;
  if (dataset === 'bhagwati' || dataset === 'set-a') {
    const daily = dataset === 'bhagwati';
    return <section className="iv-panel">
      <div className="iv-bar"><h2>{daily ? 'Lượng bán và lịch giao' : 'Lượng bán và khả năng đáp ứng theo tuần'}</h2>
        <span className="iv-note">Chốt kỳ {asDate(data.date)}</span></div>
      <div className="iv-grid"><div>
        <div className="iv-pair"><span>Mã có số liệu bán</span><b>{fmt(c.recordedSales)} / {fmt(c.products)}</b></div>
        <div className="iv-pair"><span>Có phát sinh bán</span><b>{fmt(c.positiveSales)}</b></div>
        <div className="iv-pair"><span>Ghi nhận bán 0</span><b>{fmt(c.recordedSales-c.positiveSales)}</b></div>
        {!daily && <>
          <div className="iv-pair"><span>Có cờ khả dụng</span><b>{fmt(c.availabilityOnly)}</b></div>
          <button className="iv-link" onClick={() => navigate({ ...resetFilters, tab: 'products', risk: 'risk' }, true)}>
            Xem {fmt(c.risk)} mã có cờ thiếu hàng <ArrowRight size={16}/></button>
        </>}
      </div>
      <div>
        <h3>So sánh phương án bổ sung</h3>
        <p>{daily ? 'Chọn một mã có đủ 28 ngày bán để thử kích thước lô và ảnh hưởng của việc giao trễ.' :
          'Dùng sổ mô phỏng của cuộc thi VN2 để so sánh chính sách đặt hàng và chi phí theo tuần.'}</p>
        <button className="iv-link" onClick={() => navigate({ ...resetFilters, tab: 'simulation', sku: undefined, channel: undefined }, true)}>
          Chọn mã để mô phỏng <ArrowRight size={16}/></button>
        <p className="iv-note">Nguồn này không có sổ tồn liên tục. Số bán bằng 0 chưa đủ để kết luận hết hàng.</p>
      </div></div>
    </section>;
  }
  const stats = [
    { label: 'Sản phẩm', value: c.uniqueProducts, Icon: Boxes, filter: {} },
    { label: 'Tồn bằng 0', value: c.zero, Icon: PackageX, filter: { risk: 'zero' }, tone: 'critical' },
    { label: 'Nguy cơ thiếu', value: c.assessable || c.risk ? c.risk : null, Icon: TriangleAlert, filter: { risk: 'risk' }, tone: 'warning' },
    { label: 'Tồn âm', value: c.negative, Icon: CircleAlert, filter: { status: 'NEGATIVE_INVENTORY' }, tone: 'critical' },
    { label: 'Chưa có số tồn', value: c.missing, Icon: ShieldQuestion, filter: { risk: 'unknown' } },
    { label: 'Việc cần xem', value: c.work, Icon: ClipboardList, filter: { tab: 'queue' } },
  ];
  const top = data.workGroups.find(g => g.proposed);
  const unit = c.products === c.uniqueProducts ? 'mã' : 'cặp mã và kênh';
  return <>
    <section className="iv-stats" aria-label="Chỉ số cửa hàng">
      {stats.map(({ Icon, label, value, filter, tone }) => <button key={label} data-tone={value ? tone : undefined}
        onClick={() => navigate({ ...resetFilters, tab: 'products', ...filter }, true)}>
        <span><Icon size={17} aria-hidden/>{label}</span><b>{fmt(value)}</b><ArrowUpRight size={16} aria-hidden/>
      </button>)}
    </section>
    <div className="iv-duo">
      <section className="iv-panel"><h2>Độ phủ tồn kho</h2>
        <InventoryPlot days={trend.map(r => r.date)} label="Số mã hàng có số liệu và số mã có tồn bằng 0" unit={unit === 'mã' ? 'SKU' : unit}
          series={[{ name: 'Có dữ liệu', color: 'traffic', values: trend.map(r => r.observed) },
            { name: 'Tồn bằng 0', color: 'inventory', values: trend.map(r => r.zero), bar: true }]}/>
        {top && <div className="iv-suggest">
          <h3>Việc nên kiểm tra trước</h3>
          <button className="iv-link" onClick={() => navigate({ ...resetFilters, tab: 'queue', action: top.action,
            allocation: 'proposed' }, true)}>{actionLabels[top.action]} · {top.proposed} lượt <ArrowRight size={16}/></button>
          <p>{data.items[0]?.review?.recommendation}</p>
        </div>}
      </section>
      <section className="iv-panel iv-health">
        <h2>Chất lượng dữ liệu</h2>
        <strong>{fmt(c.observed / c.products * 100, 1)}%</strong>
        <p>{fmt(c.observed)} / {fmt(c.products)} {unit} có số tồn khi chốt kỳ.</p>
        {dataset === 'set-c' && <p className="iv-note">Set C ghi số tồn theo ngày. Cần xác minh cách tổng hợp và đơn vị trước khi dùng số này để lập kế hoạch.</p>}
        <progress value={c.observed} max={c.products} aria-label="Độ phủ tồn kho"/>
        <div className="iv-pair"><span>Đủ số liệu xét ngưỡng</span><b>{fmt(c.assessable)} {unit}</b></div>
        {c.unassessed > 0 && <button className="iv-link" onClick={() => navigate({ ...resetFilters, tab: 'products', risk: 'unassessed' }, true)}>
          {fmt(c.unassessed)} {unit} còn hàng nhưng chưa đủ số liệu xét ngưỡng <ArrowRight size={16}/></button>}
        <div className="iv-pair"><span>Dữ liệu cũ</span><b>{fmt(c.stale)} {unit}</b></div>
        <div className="iv-pair"><span>Cảnh báo mở</span><b>{fmt(c.alerts)}</b></div>
        <div className="iv-pair"><span>Đến kỳ kiểm tra</span><b>{fmt(c.due)} việc</b></div>
        <div className="iv-pair"><span>Lượt đề xuất</span><b>{data.proposed} / {data.budget}</b></div>
        {data.urgentAboveCapacity > 0 && <p className="iv-warning">{fmt(data.urgentAboveCapacity)} việc ưu tiên cao vượt hạn mức.</p>}
        <button className="iv-link" onClick={() => navigate({ tab: 'queue', ...resetFilters }, true)}>Xem thứ tự kiểm tra <ArrowRight size={16}/></button>
      </section>
    </div>
  </>;
}

function InventoryRows({ data, navigate, queue, anomalies, scope }: {
  data: Listing; navigate: Navigate; queue: boolean; anomalies: boolean; scope: Selection;
}) {
  const show = (r: Product) => navigate({ tab: 'product', sku: r.productId, channel: r.channelId, date: data.date,
    origin: queue ? 'queue' : anomalies ? 'anomalies' : undefined, review: undefined }, true);
  const note = (r: Product) => r.review && readMark(scope, { sku: r.productId, channel: r.channelId,
    action: r.review.action, reason: r.review.reasonCode });
  return <div className="iv-table">
    <div className="iv-row iv-th" aria-hidden="true"><span>Sản phẩm</span><span>Trạng thái</span><span>Tồn</span><span>Bán</span>
      <span>{anomalies ? 'Dấu hiệu' : 'Đề xuất kiểm tra'}</span><span>Ưu tiên</span><span/></div>
    {data.items.map(r => <button type="button" className="iv-row" key={r.productId + ':' + r.channelId} onClick={() => show(r)}>
      <span><b>{r.productId}</b><small>{r.categoryId}{r.channelId !== '-' && ' · ' + r.channelId}</small></span>
      <span><StockLabel status={r.inventoryStatus} threshold={r.threshold}/></span>
      <span><small>Tồn </small>{fmt(r.onHand)}</span><span><small>Bán </small>{fmt(r.sales)}</span>
      <span>{anomalies ? r.issues.map(i => issueLabels[i]).join(' · ') : r.review ? actionLabels[r.review.action] : 'Theo dõi'}
        {r.review && !r.review.due && <small>Hẹn xem {asDate(r.review.nextReview)}</small>}
        {queue && r.rank && <small>#{r.rank} · {r.rank <= data.budget ? 'Trong hạn mức' : 'Ngoài hạn mức'}</small>}</span>
      <span>{r.review ? priorities[r.review.priority] : '—'}
        {queue && note(r) && <small className="iv-mark">{note(r)}</small>}</span><ChevronRight aria-hidden size={17}/>
    </button>)}
  </div>;
}

function CoverageReview({ data, params, navigate }: { data: Listing; params: Query; navigate: Navigate }) {
  const gaps = data.salesGaps;
  if (!gaps) return null;
  const total = gaps['no-prior'] + gaps.interrupted;
  if (!total && !params.gap) return null;
  const items = [['interrupted', 'Gián đoạn'], ['no-prior', 'Chưa từng có số tồn']] as const;
  return <section className="iv-panel" aria-label="Bán hàng khi thiếu số tồn">
    <h3>{fmt(total)} mã và kênh có bán nhưng thiếu số tồn</h3>
    <p>Toàn cửa hàng ngày {asDate(data.date)}. Đối chiếu khoảng hiệu lực nếu từng có số tồn. Nếu chưa có số tồn trước đó, kiểm tra mã và kênh ở cả hai nguồn.</p>
    <div className="iv-actions">
      {items.map(([key, label]) => <Button key={key} aria-pressed={params.gap === key}
        variant={params.gap === key ? 'primary' : undefined} disabled={!gaps[key] && params.gap !== key}
        onClick={() => navigate({ ...resetFilters, tab: params.tab === 'queue' ? 'queue' : 'anomalies',
          gap: params.gap === key ? undefined : key }, true)}>
        {params.gap === key ? 'Bỏ lọc · ' : ''}{label} ({fmt(gaps[key])})</Button>)}
    </div>
  </section>;
}

function CloseReview({ data, params, navigate }: { data: Listing; params: Query; navigate: Navigate }) {
  const changes = data.noSaleChanges;
  if (!changes) return null;
  const total = changes.increases + changes.decreases;
  if (!total && !params.flow) return null;
  return <section className="iv-panel" aria-label="Biến động khi lượng bán bằng 0">
    <h3>{fmt(total)} mã thay đổi số tồn khi lượng bán bằng 0</h3>
    <p>Toàn cửa hàng ngày {asDate(data.date)} · {fmt(changes.increases)} mã tăng, {fmt(changes.decreases)} mã giảm.
      {' '}{fmt(changes.proposed)} việc trong hạn mức {data.budget} lượt.</p>
    <p>Kiểm tra cách chốt sổ và các dòng kho chưa có trong nguồn. Biến động này chưa chứng minh có sai lệch thực tế.</p>
    <button className="iv-link" onClick={() => navigate({ ...resetFilters, tab: params.tab === 'queue' ? 'queue' : 'anomalies',
      flow: params.flow ? undefined : 'changed-without-sales' }, true)}>
      {params.flow ? 'Bỏ lọc biến động' : 'Xem các mã cùng biến động'}<ArrowRight size={16}/></button>
  </section>;
}

function StaleReview({ data, params, navigate }: { data: Listing; params: Query; navigate: Navigate }) {
  const groups = data.staleGroups;
  if (!groups || (!groups.length && !params.lastSeen)) return null;
  const outside = groups.reduce((n, g) => n + (g.outsideWindow ? g.products : 0), 0);
  const select = (lastSeen?: string) => navigate({ ...resetFilters,
    tab: params.tab === 'queue' ? 'queue' : 'anomalies', lastSeen }, true);
  return <section className="iv-panel" aria-label="Đối chiếu ngày ngừng cập nhật">
    {params.lastSeen && <Button onClick={() => select()}>Bỏ lọc · Ghi lần cuối {asDate(params.lastSeen)}</Button>}
    <details>
      <summary>{fmt(data.counts.stale)} mã chậm cập nhật · Xem theo ngày ghi tồn gần nhất</summary>
      <p>{fmt(outside)} mã không có số dư trong 28 ngày gần nhất. Kiểm tra lịch xuất sổ, nhóm hàng còn kinh doanh và
        kết nối nguồn trước khi kiểm đếm từng mã. Cùng ngày ghi cuối chưa chứng minh cùng nguyên nhân.</p>
      <div className="iv-scroll" tabIndex={0} role="region" aria-label="Các nhóm cùng ngày ghi tồn">
        <table><thead><tr><th>Lần ghi cuối</th><th>Số ngày thiếu</th><th>Số mã</th><th>Đến hạn</th><th>Trong hạn mức</th></tr></thead>
          <tbody>{groups.map(g => <tr key={g.lastSeen}>
            <th><button className="iv-link" onClick={() => select(g.lastSeen)}>{asDate(g.lastSeen)}</button></th>
            <td>{fmt(g.ageDays)}</td><td>{fmt(g.products)}</td><td>{fmt(g.due)}</td><td>{fmt(g.proposed)}</td>
          </tr>)}</tbody></table>
      </div>
      <p className="iv-note">Chọn một ngày để xem các mã tương ứng. Giữ nguyên thứ tự và hạn mức {data.budget} lượt của cả cửa hàng.</p>
    </details>
  </section>;
}

export function Catalog({ scope, last, params, navigate }: { scope: Selection; last: string; params: Query; navigate: Navigate }) {
  const overview = params.tab === 'overview', queue = params.tab === 'queue', anomalies = params.tab === 'anomalies';
  const notes = useMarks(queue ? scope : undefined);
  const route = overview ? 'overview' : queue ? 'work-queue' : anomalies ? 'anomalies' : 'products';
  const q = useInventory(route, { ...scope, budget: params.budget, ...(!overview && filtersOf(params)) }, listing);
  const data = q.data;
  const salesOnly = scope.dataset === 'bhagwati';
  const pages = data ? Math.ceil(data.total / data.size) : 0;
  return <>
    {!overview && <Filters key={params.q} params={params} navigate={navigate} data={data}/>}
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> : !data ? <Loading label="Đang đối chiếu sổ kho…"/> : <>
      {overview && <Overview data={data} navigate={navigate} dataset={scope.dataset}/>}
      {(overview || anomalies || queue || params.gap) && <CoverageReview data={data} params={params} navigate={navigate}/>}
      {(overview || anomalies || queue || params.flow) && <CloseReview data={data} params={params} navigate={navigate}/>}
      {(overview || anomalies || queue || params.lastSeen) && <StaleReview data={data} params={params} navigate={navigate}/>}
      <section className="iv-panel iv-list">
        <div className="iv-bar"><div>
          <h2>{overview ? salesOnly ? 'Mã hàng theo ngày' : 'Ưu tiên kiểm tra' : queue ? 'Công việc đang mở' : anomalies ? 'Bất thường cần xác minh' : 'Danh sách sản phẩm'}</h2>
          <p>{asDate(data.date)} · {fmt(overview && !salesOnly ? data.counts.work : data.total)} {(overview && !salesOnly) || queue ? 'việc' : data.counts.products !== data.counts.uniqueProducts ? 'cặp mã và kênh' : 'mã hàng'} · {scope.dataset === 'set-c' ? 'Đơn vị theo từng cột nguồn' : 'Đơn vị bán theo nguồn'}</p>
        </div>
        {overview && <Button onClick={() => navigate({ tab: 'products', ...resetFilters }, true)}>Tất cả sản phẩm <ArrowRight size={16}/></Button>}
        {queue && <Filter label="Lượt kiểm tra" value={String(data.budget)} values={{ 5: '5 lượt', 10: '10 lượt', 20: '20 lượt' }}
          onChange={budget => navigate({ budget, page: undefined })}/>}</div>
        {queue && <>
          <p className="iv-note">Toàn cửa hàng · Đề xuất {data.proposed} việc, còn {data.deferred} việc đến hạn ngoài ngân sách.
            Có {data.counts.monitoring} việc đang theo dõi định kỳ. Chưa phân công.</p>
          {data.urgentAboveCapacity > 0 && <p className="iv-warning" role="status">
            Còn {fmt(data.urgentAboveCapacity)} việc ưu tiên cao vượt hạn mức của cửa hàng. Xem lại số lượt hoặc kiểm tra nguồn dữ liệu chung.
          </p>}
          <InspectionSheet key={scopeKey(scope)} entries={notes} scope={scope} navigate={navigate}/>
          <WorkFollowUp key={scopeKey(scope) + '/' + data.budget} scope={scope} last={last} budget={String(data.budget)}
            listing={data} notes={notes} navigate={(change, push) => navigate({ ...change, origin: 'queue' }, push)}/>
          {data.workGroups.length > 0 && <details className="iv-workgroups"><summary>Phân bổ theo loại việc của cả cửa hàng</summary>
            <div className="iv-scroll"><table>
              <thead><tr><th>Nhóm</th><th>Trong hạn mức</th><th>Chờ lượt</th><th>Theo dõi</th><th>Tổng</th></tr></thead>
              <tbody>{data.workGroups.map(g => <tr key={g.action}>
                <th><button className="iv-link" onClick={() => navigate({ ...resetFilters, action: g.action })}>{actionLabels[g.action]}</button></th>
                <td>{fmt(g.proposed)}</td><td>{fmt(g.deferred)}</td><td>{fmt(g.monitoring)}</td><td>{fmt(g.total)}</td>
              </tr>)}</tbody>
            </table></div>
            <p>Lọc danh sách giữ nguyên hạng và số lượt. Chọn một loại việc để xem tất cả mã hàng liên quan.</p>
          </details>}
          <details><summary>Cách xếp việc</summary>
            <p>Trong nhóm đến hạn, xem mâu thuẫn trước, sau đó theo mức ưu tiên, tỷ lệ bán vượt tồn trong lịch sử và mã hàng.
              Tỷ lệ này bằng tổng lượng vượt số tồn hiện tại chia tổng lượng bán trong các cửa sổ lịch sử đủ dữ liệu.
              {scope.dataset === 'set-c' && ' Tỷ lệ giả định một đơn vị bán ứng với một đơn vị tồn (1:1).'}</p>
            <p>Các mã có mức ưu tiên thấp, 7 kỳ liên tiếp không bán và không đổi số tồn được chia lịch 7 ngày hoặc 4 tuần.
              Nguồn chậm cập nhật được kiểm tra từ kỳ đầu và nhắc lại theo lịch. Các việc này vẫn mở.</p>
          </details>
          {['set-c', 'set-d'].includes(scope.dataset) && <QueueRotation scope={scope} listing={data}
            expanded={params.rotation === '1'} navigate={navigate}/>}
        </>}
        {anomalies && <p className="iv-note">Chọn sản phẩm để xem nguyên nhân có thể, nguồn dữ liệu và cách xác minh. Một mã có thể có nhiều dấu hiệu.</p>}
        {data.items.length && (!overview || salesOnly || data.counts.work) ?
          <InventoryRows data={overview && !salesOnly ? { ...data, items: data.items.filter(r => r.review) } : data} navigate={navigate} queue={queue} anomalies={anomalies} scope={scope}/> :
          <Empty title={overview ? 'Chưa có việc cần kiểm tra trong kỳ' : 'Không có kết quả phù hợp'} description="Ngày thiếu số liệu không đồng nghĩa với hết hàng."/>}
        {!overview && (pages > 1 || data.page > 1) && <div className="iv-pagination">
          <Button aria-label="Trang trước" disabled={data.page <= 1} onClick={() => navigate({ page: String(data.page - 1) })}><ChevronLeft size={18}/></Button>
          <span>Trang {data.page} / {pages}</span>
          <Button aria-label="Trang tiếp" disabled={data.page >= pages} onClick={() => navigate({ page: String(data.page + 1) })}><ChevronRight size={18}/></Button>
        </div>}
      </section>
    </>}
  </>;
}

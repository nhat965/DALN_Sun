import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ChevronLeft, ChevronRight, ClipboardCheck, History, Info, Link2, ListFilter } from 'lucide-react';
import type { Evidence } from '../types-ui';
import { Button, Loading } from '../ui/primitives';
import { ReplayBar } from './InventoryTimeline';
import { allocationCatalog, allocationHref, allocationResult, fetchAllocation, findings, policyIds, policyLabel,
  readAllocationPosition, type AllocationResult, type Case, type EpisodePosition, type EpisodeView, type Policy } from './allocationApi';
import { allocationRates } from './allocationRates';
import { AllocationComparison } from './AllocationComparison';
import { AllocationHours } from './AllocationHours';
import { AllocationStores } from './AllocationStores';
import { AllocationChanges } from './AllocationChanges';
import type { Change, ChangePage } from './allocationApi';
import { AllocationChecks } from './AllocationChecks';
import { AllocationEpisodes } from './AllocationEpisodes';
import { BudgetCard, DecisionLabel, ProductPanel, outcomeText, reasonText, slotLabel } from './AllocationCharts';
import { amount, dateLabel, pad, pct, quantity } from './format';
import './allocation.css';

const firstEpisodes: EpisodePosition = { filter: 'different', page: 0 };
const firstChanges: ChangePage = { kind: 'earlyGain', page: 0 };
type Panel = 'episodes' | 'checks' | 'changes';
type OpenEvidence = (value: Evidence) => void;
type Filters = { store: number; product: number | null; category: string; date: string; hour: number;
  policy: Policy; compare: Policy; review: boolean; page: number; filter: string; checksum?: string; model?: string };
const cache = { retry: false, staleTime: 60_000, gcTime: 90_000 } as const;
const entry = '?source=RESEARCH&allocation=v2#intelligence';
const allHours = Array.from({ length: 16 }, (_, i) => i + 6);
const cases = { saved: 'P2 bắt được', lost: 'P2 bỏ lỡ', near: 'Báo sát giờ' };
const size = 7;
const numberLabel = (value: number) => (value > 0 ? '+' : '') + amount(value);

function Unavailable({ retry, invalid }: { retry?: () => void; invalid?: boolean }) {
  return <section className="ri-sheet ri-unavailable" role="alert">
    <h2>{invalid ? 'Không xác minh được mốc phân bổ' : 'Chưa mở được chỉ mục phân bổ'}</h2>
    {invalid ? <p>Liên kết có thể khác phiên bản, cửa hàng hoặc ngày đã xử lý. <a href={entry}>Mở lại từ đầu</a></p> :
      <><p>Kiểm tra thư mục nghiên cứu v2 và phiên bản dữ liệu. Nếu chưa có chỉ mục, chạy các lệnh sau từ thư mục dự án.</p>
        <pre>{['npm run retail:allocation -- prepare', 'npm run retail:allocation -- forecast --fold 70 77',
          'npm run retail:allocation -- compare --group retrospective'].join('\n')}</pre></>}
    {retry && <Button variant="primary" onClick={retry}>Thử lại</Button>}
  </section>;
}

function Findings({ pin, choose, scope, prior, visit, visitHour, inspect, inspectMiss }: {
  prior: AllocationResult['prior'];
  inspectMiss: (filter: EpisodeView) => void;
  inspect: () => void;
  visitHour: (hour: number) => void;
  pin: string; choose: (v: Case) => void; scope: AllocationResult['scope']; visit: (store: number) => void;
}) {
  const [byStore, showStores] = useState(false);
  const params = pin + '&view=review&store=' + scope.store + '&date=' + scope.date + '&model=' + scope.modelVersion;
  const results = useQuery({ ...cache, queryKey: ['allocation', 'review', params],
    queryFn: ({ signal }) => fetchAllocation('allocation-findings', findings, params, signal) });
  const report = results.data;
  if (results.isError) return <Unavailable retry={() => results.refetch()}/>;
  if (!report) return <Loading label="Đang đọc kết quả đã khóa…"/>;
  const { storeReview: local, transfer } = report;
  const reachable = local.both + local.p2Only + local.p0Only + local.neither;
  const a = local.policies.find(x => x.policy === scope.policy);
  const b = local.policies.find(x => x.policy === scope.compare);
  if (!a || !b || local.store !== scope.store || report.date !== scope.date) return <Unavailable invalid/>;
  return <section className="ri-sheet al-findings" aria-label="Hậu kiểm các chính sách">
    <header className="ri-row"><h2>Đối chiếu cùng một danh mục</h2>
      <span>{report.group === 'retrospective' ? 'Hồi cứu' : 'Phát triển'} · {quantity(report.summary[0].days)} ngày-cửa hàng</span>
    </header>
    <div className="al-local">
      <div>
        <b>Cửa hàng {local.store} · {local.days} ngày · {local.products} SKU</b>
        <p>{b.policy} so với {a.policy} · Đúng sớm {numberLabel(b.early-a.early)} đợt · Báo sai {numberLabel(b.false-a.false)} lượt</p>
        <p>Trong các đợt có thể báo, {a.policy} bỏ sót {quantity(reachable - a.early - a.near)} đợt
          ({quantity(a.exhausted)} do hết lượt), {b.policy} bỏ sót {quantity(reachable - b.early - b.near)} đợt
          ({quantity(b.exhausted)} do hết lượt).</p>
        <button className="ri-link" type="button" onClick={inspect}>Xem các SKU làm thay đổi kết quả</button>
      </div>
      <div className="ri-scroll"><table><thead><tr>
        <th>Bên</th><th>Việc</th><th>Sớm</th><th>Sát</th><th>Sai</th></tr></thead>
        <tbody>{[a,b].map(x => <tr key={x.policy}><th scope="row">{x.policy}</th><td>{x.issued}</td>
          <td>{x.early}</td><td>{x.near}</td><td>{x.false}</td></tr>)}</tbody>
      </table></div>
    </div>
    <details className="al-by-store" id="al-hours-study">
      <summary>So sánh báo sớm và báo sai theo ô giờ</summary>
      <AllocationHours report={report} scope={scope} visitHour={visitHour}/>
    </details>
    <details className="al-by-store" onToggle={e => showStores(e.currentTarget.open)}>
      <summary>So sánh theo cửa hàng và quy mô danh mục</summary>
      {byStore && <AllocationStores scope={scope} pin={pin} visit={visit} key={[scope.policy,scope.compare].join('.')}/>}
    </details>
    <h3>Ba tình huống P0 và P2 trong tập nghiên cứu</h3>
    <div className="al-cases" id="al-cases">
      {report.examples.map(x => <button key={x.kind} onClick={() => choose(x)} type="button">
        <b>{cases[x.kind]}</b><span>CH {x.store} · SKU {x.product} · {pad(x.hour)}h → {pad(x.onset)}h</span>
      </button>)}
    </div>
    <details id="al-results-study">
      <summary>So sánh bốn chính sách trên các tuần đã chấm</summary>
      <AllocationComparison report={report} prior={prior} inspectMiss={inspectMiss} compare={scope.compare}/>
    </details>
    {transfer.status === 'AVAILABLE' ? <div className="al-transfer">
      <b>Kỳ kiểm tra riêng · FreshRetailNet-LT</b>
      <p>Tuần từ {dateLabel(transfer.start)} · {transfer.stores} cửa hàng · {quantity(transfer.days)} ngày-cửa hàng.
        Ngưỡng {pct(transfer.threshold)} tính trên tuần trước.</p>
      <p>Trong cả kỳ, P2 so với P0 có {numberLabel(transfer.delta.early.delta)} đợt đúng sớm và
        {' '}{numberLabel(transfer.delta.false.delta)} báo sai.</p>
      <p>{transfer.delta.early.ci95[0] <= 0 && transfer.delta.early.ci95[1] >= 0 &&
          'Khoảng tin cậy 95% của số báo sớm chứa 0. Chưa có đủ bằng chứng để thay P0.'}
        {' '}Chọn “LT · Kỳ mới” trong bảng trên để xem khoảng tin cậy của từng chính sách.</p>
    </div> : <p className="ri-caption">{transfer.status === 'NOT_RUN' ? 'Chưa chạy đối chiếu LT.' :
      'Chưa xác minh được kết quả LT.'}</p>}
  </section>;
}

function Ranking({ data, update, select, categories, locate }: {
  data: AllocationResult; update: (x: Partial<Filters>) => void; select: (sku: number, h: number) => void;
  categories: number[]; locate: (page: number, clear: boolean) => void;
}) {
  const { scope: s, ranking: r, originSummary: total } = data;
  const first = r.page*r.size;
  const hidden = r.filteredIndex === null;
  const selectedPage = Math.floor((r.filteredIndex ?? r.catalogIndex) / r.size);
  return <section className="ri-sheet al-ranking" aria-label="Danh mục tại ô đang xem">
    <header className="ri-row">
      <h2><ListFilter size={17}/>Danh mục ô {slotLabel(s.hour)}</h2>
      <span>{r.total}/{s.products} SKU · Biết tại {pad(s.hour+1)}h</span>
    </header>
    {total ? <details className="al-frame">
      <summary>{total.eligible} SKU đạt ngưỡng trong {total.scored} dự báo · Cả cửa hàng</summary>
      {total.choices.map((n, i) => <p key={i}>
        <b>{i ? s.compare : s.policy}</b> · Cấp {n.ISSUED} · Chặn trùng {n.COOLDOWN} · Giữ lượt {n.DEFERRED} · Hết lượt {n.EXHAUSTED}
      </p>)}
      <p>Đây là kết quả xét tại ô hiện tại. SKU chưa được chọn vẫn có thể được xét ở ô sau nếu còn kỳ dự báo.</p>
    </details> : <p className="ri-caption">Sau ô 18h chỉ còn quan sát mức bán và trạng thái có hàng.</p>}
    <div className="al-filters">
      <label>Nhóm hàng<select value={s.category ?? ''} onChange={e => update({ category: e.target.value })}>
        <option value="">Tất cả nhóm</option>{categories.map(c => <option key={c} value={c}>Nhóm {c}</option>)}
      </select></label>
      <label>Lọc quyết định<select value={s.filter} onChange={e => update({ filter: e.target.value })}>
        <option value="all">Tất cả SKU</option><option value="eligible">Đạt ngưỡng</option>
        <option value="issued">Được chọn</option><option value="skipped">Đạt ngưỡng nhưng chưa cấp</option>
        <option value="different">Hai bên khác nhau</option>
      </select></label>
    </div>
    <p className="ri-caption">Xếp hạng theo điểm trong ô. Mọi bộ lọc giữ nguyên ngân sách toàn cửa hàng.</p>
    {(hidden || selectedPage !== r.page) && <div className="al-locate">
      <span>SKU {s.product} {hidden ? 'không thuộc bộ lọc hiện tại.' : 'ở trang '+(selectedPage+1)+'.'}</span>
      <button className="ri-link" type="button" onClick={() => locate(selectedPage, hidden)}>
        {hidden ? 'Xóa lọc và tìm SKU' : 'Tới SKU'} {s.product}
      </button>
    </div>}
    {r.items.length > 0 ? <div className="ri-scroll"><table>
      <thead><tr><th>SKU</th><th>Điểm</th><th>{s.policy}</th><th>{s.compare}</th>{s.review && <th>Nếu báo</th>}</tr></thead>
      <tbody>{r.items.map(row => <tr key={row.product} data-selected={row.product === s.product}>
        <th scope="row"><button className="ri-link" type="button" onClick={() => select(row.product, s.hour)}
          aria-label={'Xem SKU '+row.product}>{row.product}</button></th>
        <td>{allocationRates(row, s.threshold).score}</td>
        {row.decisions.map((d, i) => <td key={i}><DecisionLabel item={d}/></td>)}
        {s.review && <td>{row.outcome ? outcomeText(row.outcome) : '—'}</td>}
      </tr>)}</tbody>
    </table></div> : <p className="al-empty">Không có SKU phù hợp ở ô giờ này.
      <Button variant="ghost" onClick={() => update({ category: '', filter: 'all' })}>Xóa bộ lọc</Button></p>}
    <div className="ri-row al-pages">
      <span>{r.total ? [first+1, Math.min(first+r.size, r.total)].join('–')+' / '+r.total : '0 SKU'}</span>
      <div className="ri-pager">
        <Button aria-label="Trang trước" disabled={!r.page} onClick={() => update({ page: r.page-1 })}><ChevronLeft size={16}/></Button>
        <Button aria-label="Trang sau" disabled={first+r.size >= r.total} onClick={() => update({ page: r.page+1 })}><ChevronRight size={16}/></Button>
      </div>
    </div>
  </section>;
}

type Initial = Exclude<ReturnType<typeof readAllocationPosition>, 'invalid'>;
function AllocationPage({ initial, onEvidence }: { initial: Initial; onEvidence: OpenEvidence }) {
  const [filters, set] = useState<Filters>({ store: 0, product: null, category: '', date: '', hour: 13, policy: 'P0',
    compare: 'P2', review: false, filter: 'all', page: 0, ...initial });
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [panel, setPanel] = useState<Panel>('episodes');
  const [position, move] = useState<ChangePage>(firstChanges);
  const [episodes, setEpisodes] = useState<EpisodePosition>(firstEpisodes);
  const daily = useRef<HTMLDivElement>(null);
  function openStudy(id: string) {
    play(false);
    const node = document.getElementById(id);
    if (!(node instanceof HTMLDetailsElement)) return;
    node.open = true;
    node.scrollIntoView({ block: 'start' });
    node.querySelector('summary')?.focus({ preventScroll: true });
  }
  function showDaily(panel: Panel) {
    setPanel(panel);
    daily.current?.scrollIntoView({ block: 'start' });
    daily.current?.focus({ preventScroll: true });
  }
  const [copied, setCopied] = useState('');
  const [origin, setOrigin] = useState<{ product: number; hour: number; page: number }>();
  const moved = useRef(false);
  const focus = useRef<'sku' | 'controls' | 'daily' | 'ranking' | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const [reserved, reserve] = useState(0);
  const { store, hour, policy, compare, review, page, filter, category, checksum } = filters;
  const catalog = useQuery({ ...cache, queryKey: ['allocation', 'stores', store],
    queryFn: ({ signal }) => fetchAllocation('allocation-catalog', allocationCatalog, 'store='+store, signal) });
  const info = catalog.data;
  const requested = filters.product ?? 'focus';
  const date = filters.date || info?.initialDate || '';
  const valid = Boolean(info && info.store === store && info.dates.includes(date) &&
    (requested === 'focus' || info.products.some(s => s.product === requested)));
  const pin = new URLSearchParams({ revision: info?.revision ?? '', protocol: info?.protocolSha256 ?? '',
    selector: info?.selectorSha256 ?? '' }).toString();
  const params = new URLSearchParams({ store: String(store), product: String(requested), date, hour: String(hour),
    policy, compare, view: review ? 'review' : 'replay', size: String(size), page: String(page), filter,
    ...(category && { category }), ...(checksum && { position: checksum }), ...(filters.model && { model: filters.model }) });
  const serialized = params.toString() + '&' + pin;
  const response = useQuery({ ...cache, queryKey: ['allocation', 'frame', info?.selectorSha256, serialized], enabled: valid,
    queryFn: async ({ signal }) => {
      const frame = await fetchAllocation('allocation', allocationResult, serialized, signal);
      const s = frame.scope;
      if (s.store !== store || !info?.products.some(x => x.product === s.product) ||
          (requested !== 'focus' && s.product !== requested) || s.hour !== hour || s.policy !== policy || s.compare !== compare ||
          s.date !== date || s.review !== review || frame.ranking.page !== page || s.filter !== filter ||
          String(s.category ?? '') !== category || frame.selectorSha256 !== info?.selectorSha256 ||
          checksum && checksum !== frame.positionChecksum) throw Error('REVISION_CHANGED');
      return frame;
    } });
  const data = response.data;
  const product = filters.product ?? data?.scope.product ?? null;
  const admissions = data?.allocations.flatMap(a => a.work.filter(w => w.hour === hour)) ?? [];
  function update(fields: Partial<Filters>, pause = true) {
    if (pause) play(false);
    if (fields.store !== undefined || fields.date || fields.policy || fields.compare || fields.review !== undefined)
      setEpisodes(firstEpisodes);
    if (fields.store !== undefined || fields.policy || fields.compare || fields.review !== undefined ||
        fields.date && !fields.model) {
      move(firstChanges);
      setPanel('episodes');
    }
    setOrigin(undefined);
    setCopied('');
    moved.current = true;
    // Once a store has loaded, hold the same SKU while playing or switching
    // modes. Only a store switch or an explicit request picks a new focus.
    set(last => ({ ...last, product: last.product ?? product, checksum: undefined, model: undefined, page: 0, ...fields }));
    // While a replay response is loading, reloading must not re-enter
    // the previous review with full-day outcomes.
    if (fields.review === false && location.search.includes('.review.')) history.replaceState(history.state, '', entry);
  }
  function select(sku: number, h: number) {
    focus.current = 'sku';
    update({ product: sku, hour: h, page: h === hour ? page : 0 });
  }
  function locate(page: number, clear: boolean) {
    focus.current = 'ranking';
    update(clear ? { page, category: '', filter: 'all' } : { page });
  }
  function visit(store: number) {
    focus.current = 'daily';
    update({ store, product: null, category: '', filter: 'all' });
    setPanel('changes');
  }
  function inspectChange(item: Change) {
    focus.current = 'sku';
    update({ product: item.product, date: item.date, hour: item.hour, model: item.modelVersion,
      category: '', filter: 'all' });
  }
  function choose(x: Case) {
    focus.current = 'controls';
    update({ store: x.store, product: x.product, date: x.date, hour: x.hour, policy: 'P0', compare: 'P2',
      category: '', filter: 'all', review: true });
  }
  useEffect(() => {
    if (!playing) return;
    if (hour === 21 || response.isError || catalog.isError) { play(false); return; }
    if (!data) return;
    const clock = window.setTimeout(() => update({ hour: hour+1 }, false), 1500 / speed);
    return () => window.clearTimeout(clock);
  }, [playing, hour, speed, response.isError, catalog.isError, data]);
  useLayoutEffect(() => {
    if (!data || !region.current) return;
    const node = region.current;
    const observer = new ResizeObserver(() => reserve(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [data]);
  useLayoutEffect(() => {
    if (!data || !focus.current) return;
    const item = focus.current === 'ranking'
      ? region.current?.querySelector<HTMLButtonElement>('.al-ranking tr[data-selected="true"] button')
      : focus.current === 'daily' ? daily.current : focus.current === 'sku' ? detail.current : controls.current;
    item?.scrollIntoView({ block: focus.current === 'ranking' ? 'center' : 'start' });
    item?.focus({ preventScroll: true });
    focus.current = null;
  }, [data, filters]);
  useLayoutEffect(() => {
    // Commit only resolved positions to the current history entry. No raw
    // observations or outcomes in storage or in the link. Browser reloads
    // recheck the position against the published server state.
    if (!moved.current || !data || response.isError || location.hash !== '#intelligence' ||
        !new URLSearchParams(location.search).has('allocation')) return;
    const address = allocationHref(data.scope, data.positionChecksum);
    if (location.search + location.hash !== address) history.replaceState(history.state, '', address);
  }, [data, response.isError]);
  async function copy() {
    play(false);
    if (!data) return;
    const link = new URL(allocationHref(data.scope, data.positionChecksum), location.href).href;
    try { await navigator.clipboard.writeText(link); setCopied('Đã sao chép'); }
    catch { setCopied(link); }
  }
  if (catalog.isError) return <Unavailable retry={() => catalog.refetch()}/>;
  if (!info) return <Loading label="Đang xác minh chỉ mục và danh mục cửa hàng…"/>;
  if (!valid) return <Unavailable invalid/>;
  const currentRisk = data && allocationRates(data.timeline[hour-6], data.scope.threshold);
  const categories = [...new Set(info.products.map(x => x.category))].sort((a, b) => a-b);
  const policyOptions = (other: Policy) => policyIds.map(id =>
    <option key={id} value={id} disabled={id === other}>{id} · {id === 'P0' ? 'Đầu ngày' : id === 'P2' ? 'Lịch sử' : policyLabel[id]}</option>);
  return <>
    <div className="ri-row ri-modes">
      <p>FreshRetailNet-50K · {info.stores.length} cửa hàng · {info.dates.length} ngày · PUBLIC RESEARCH DATA</p>
      <div className="ri-switch" role="group" aria-label="Chế độ thời gian">
        <button aria-label="Phát lại theo thời điểm đang chọn" aria-pressed={!review} onClick={() => update({ review: false })}><History size={15}/>Phát lại</button>
        <button aria-pressed={review} onClick={() => update({ review: true })}><ClipboardCheck size={15}/>Hậu kiểm</button>
      </div>
    </div>
    {review && <p className="ri-review-note" role="status"><Info size={16}/>Hậu kiểm dùng nhãn cả ngày để đối chiếu.
      Lựa chọn tại mỗi ô chỉ dựa vào dữ liệu đã biết lúc đó.</p>}
    <div className="ri-sheet ri-tools al-tools" tabIndex={-1} ref={controls}>
      <div className="ri-fields">
        <label>Cửa hàng<select value={store} onChange={e => update({ store: +e.target.value, product: null, category: '' })}>
          {info.stores.map(s => <option key={s} value={s}>Cửa hàng {s}</option>)}
        </select></label>
        <label>Ngày phát<select value={date} onChange={e => update({ date: e.target.value })}>
          {info.dates.map(d => <option key={d} value={d}>{dateLabel(d)}</option>)}
        </select></label>
        <label>Sản phẩm<select value={product ?? ''} onChange={e => update({ product: +e.target.value })}>
          {product === null && <option disabled value="">Đang chọn SKU…</option>}
          {info.products.map(x => <option value={x.product} key={x.product}>SKU {x.product}</option>)}
        </select></label>
        <label>Ô giờ<select value={hour} onChange={e => update({ hour: +e.target.value })}>
          {allHours.map(h => <option value={h} key={h}>{slotLabel(h)}</option>)}
        </select></label>
        <label>Chính sách A<select value={policy} onChange={e => update({ policy: e.target.value as Policy })}>
          {policyOptions(compare)}</select></label>
        <label>So sánh với B<select value={compare} onChange={e => update({ compare: e.target.value as Policy })}>
          {policyOptions(policy)}</select></label>
      </div>
      <div className="ri-transport">
        <ReplayBar hour={hour} playing={playing} speed={speed} atStart={hour === 6} atEnd={hour === 21}
          play={() => { if (hour === 21) update({ hour: 6 }, false); play(!playing); }}
          step={delta => update({ hour: hour+delta })} seek={h => update({ hour: h })} setSpeed={setSpeed}/>
        <div className="ri-inline">
          <Button onClick={() => update({ policy: compare, compare: policy })}><ArrowLeftRight size={14}/>Đổi bên</Button>
          <Button disabled={!data} onClick={copy}><Link2 size={15}/>{copied === 'Đã sao chép' ? copied : 'Sao chép mốc'}</Button>
        </div>
      </div>
      {copied.startsWith('http') && <a className="al-wrap" href={copied}>{copied}</a>}
    </div>
    {response.isError ? <Unavailable invalid={Boolean(checksum) || response.error.message === 'REVISION_CHANGED'}
      retry={() => response.refetch()}/> : !data ?
      <div style={{ minHeight: reserved }} aria-busy="true"><Loading label="Đang phát lại quyết định…"/></div> :
      <div className="ri-data" ref={region}>
      <div className="al-quick">
        <button className="al-jump" onClick={() => {
          detail.current?.scrollIntoView({ block: 'start' }); detail.current?.focus({ preventScroll: true });
        }}><b>SKU {product} · {slotLabel(hour)}</b>
          <span>{data.timeline[hour-6].score === null ? reasonText(data.timeline[hour-6].decisions[0]) :
            'Rủi ro '+currentRisk?.score+' · Ngưỡng '+currentRisk?.threshold}</span>
        </button>
        {data.allocations.map((a, i) => <div key={a.policy} className={'al-side-'+i}>
          <b className="al-code">{a.policy}</b>
          <div><DecisionLabel item={data.timeline[hour-6].decisions[i]}/>
            <span>{a.used}/10 lượt đã dùng</span></div>
        </div>)}
        {!review && <div className="al-review-links">
          <button className="ri-link" type="button" onClick={() => select(data.scope.product, hour)}>Xem căn cứ</button>
          {admissions.length > 0 && !admissions.some(w => w.product === product) &&
            <button className="ri-link" type="button" onClick={() => { focus.current = 'sku'; update({ product: null }); }}>
              Xem lượt vừa cấp
            </button>}
          <button className="ri-link" type="button" onClick={() => { focus.current = 'sku'; update({ review: true }); }}>
            Đối chiếu trong Hậu kiểm
          </button>
        </div>}
        {review && <div className="al-review-links">
          <button className="ri-link" onClick={() => showDaily('episodes')}>Đối chiếu từng đợt</button>
          <button className="ri-link" onClick={() => showDaily('checks')}>Kiểm tra báo sai</button>
          <button className="ri-link" onClick={() => showDaily('changes')}>Chênh lệch cả kỳ</button>
          <button className="ri-link" onClick={() => document.getElementById('al-cases')?.scrollIntoView({ block: 'center' })}>
            Xem tình huống</button>
          <button className="ri-link" onClick={() => openStudy('al-hours-study')}>So sánh theo giờ</button>
          <button className="ri-link" onClick={() => openStudy('al-results-study')}>Báo sớm và bỏ sót</button>
        </div>}
      </div>
      <div className="ri-row al-caption"><h2>10 lượt mỗi ngày · Dự báo 3 giờ</h2>
        <div className="al-legend"><span>Lượt mở lũy kế</span><span>Đã dùng</span><span>Ô đang xem</span></div>
      </div>
      <div className="al-compare">{data.allocations.map((a, i) => <BudgetCard key={a.policy} a={a} data={data}
        index={i} select={select} seek={h => update({ hour: h })}/>)}</div>
      <details className="al-history">
        <summary>Tuần trước · Trung bình {amount(data.prior.daySkus/7)} SKU đạt ngưỡng mỗi ngày</summary>
        <p>CH {store} · {dateLabel(data.prior.first)} – {dateLabel(data.prior.last)} · {quantity(data.prior.signals)} lần đạt ngưỡng
          {' '}{pct(data.scope.threshold)} theo ô giờ. Đếm mỗi SKU một lần trong ngày, cả tuần có {quantity(data.prior.daySkus)} cặp ngày và SKU.</p>
        <p>Giới hạn là 10 lượt kiểm tra mỗi ngày. Số SKU từng đạt ngưỡng giúp so sánh với giới hạn này.
          P2 phân bổ theo tổng điểm từng ô giờ. Một SKU có thể được xét lại sau khi hết thời gian chặn.</p>
      </details>
      <div className="al-analysis">
        <div tabIndex={-1} ref={detail}><ProductPanel data={data} select={select} pause={() => play(false)}
          inspect={(sku, h) => {
            select(sku, h);
            setOrigin({ product: data.scope.product, hour, page });
          }}
          back={origin && { ...origin, visit: () => { focus.current = 'sku'; update(origin); } }}
          toggleView={() => { focus.current = 'sku'; update({ review: !review }); }}
          returnToChanges={review && panel === 'changes' ? () => showDaily('changes') : undefined}
          evidence={value => { play(false); onEvidence(value); }}/></div>
        <Ranking data={data} update={update} select={select} locate={locate} categories={categories}/>
      </div>
      {review && <div id="al-daily" ref={daily} tabIndex={-1}>
        <div className="ri-switch" role="group" aria-label="Hậu kiểm tại cửa hàng">
          <button aria-pressed={panel === 'episodes'} onClick={() => setPanel('episodes')}>Đợt hết hàng</button>
          <button aria-pressed={panel === 'checks'} onClick={() => setPanel('checks')}>Lượt đã cấp</button>
          <button aria-pressed={panel === 'changes'} onClick={() => setPanel('changes')}>Cả kỳ</button>
        </div>
        {panel === 'changes' ? <AllocationChanges pin={pin} scope={data.scope} select={inspectChange} position={position} move={move}/> :
          panel === 'checks' ? <AllocationChecks data={data} select={select} key={[store,date,policy,compare].join(':')}/> :
          <AllocationEpisodes pin={pin} scope={data.scope} select={select} position={episodes} move={setEpisodes}/>}
      </div>}
      {review && <Findings prior={data.prior} inspectMiss={filter => {
        setEpisodes({ filter, page: 0 });
        showDaily('episodes');
      }} pin={pin} choose={choose} inspect={() => showDaily('changes')} scope={data.scope} visit={visit}
        visitHour={h => { focus.current = 'controls'; update({ hour: h, product: null, category: '', filter: 'all' }); }}/>}
      <details className="ri-sheet al-notes"><summary>Quy tắc phân bổ và giới hạn</summary>
        <p>Sau khi đổi mốc, tải lại trang sẽ mở đúng cửa hàng, SKU, ô giờ, chính sách và chế độ gần nhất đã được xác minh.
          Bộ lọc và tốc độ phát trở về mặc định. Sao chép mốc để mở lại trong phiên sau.</p>
        <p>Khi mở cửa hàng, màn hình ưu tiên SKU vừa được một bên cấp lượt, sau đó là SKU cả hai bên cùng chọn.
          Nếu có nhiều SKU, ưu tiên điểm cao hơn rồi mã nhỏ hơn. Khi không cấp lượt, màn hình chọn điểm cao nhất
          hoặc mã đầu danh mục nếu không có dự báo. Sau đó phát lại giữ nguyên SKU cho đến khi bạn đổi lựa chọn.</p>
        <p>P0 mở đủ 10 lượt đầu ngày. P1 mở dần theo 13 mốc. P2 dựa trên tổng điểm đạt ngưỡng từng giờ của tuần trước,
          cộng một cho mỗi giờ. P3 giữ lượt theo điểm cao nhất có thể gặp ở các giờ muộn hơn, ước tính từ 7 ngày đã qua.</p>
        <p>Chỉ SKU có hàng và đạt ngưỡng được xét, điểm bằng nhau ưu tiên mã nhỏ hơn. Chặn trùng sau khi cấp
          đến ô thứ ba hoặc sau khi hết rồi có lại. Lượt còn lại không chuyển qua ngày khác.</p>
        <p>Dữ liệu của <a href="https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K">Dingdong-Inc</a> ·
          CC BY 4.0 · Mức bán đã chuẩn hóa, không biểu thị số lượng tồn. Không phân công nhân viên thật.</p>
      </details>
    </div>}
    <footer className="al-boundary">HISTORICAL REPLAY · DIAGNOSTIC · RESEARCH ONLY · NOT VALIDATED FOR REAL-STORE OPERATIONS</footer>
  </>;
}

export default function AllocationWorkspace({ onEvidence }: { onEvidence: OpenEvidence }) {
  const [initial] = useState(() => readAllocationPosition(location.search));
  return <div className="ri al">{initial === 'invalid' ? <Unavailable invalid/> :
    <AllocationPage initial={initial} onEvidence={onEvidence}/>}</div>;
}

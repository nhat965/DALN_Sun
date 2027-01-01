import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange, ClipboardCheck, History, Info, Link2, RotateCcw } from 'lucide-react';
import type { Evidence } from '../types-ui';
import { Button, ErrorState, Loading } from '../ui/primitives';
import { catalog, getStudy, overview, parsePosition, positionHref, replay,
  type Horizon, type Overview, type Position, type Replay } from './api';
import { amount, dateLabel, horizonLabel, pad, pct, quantity } from './format';
import { InventoryTimeline, ReplayBar } from './InventoryTimeline';
import { Ranking, WorkQueue, detail } from './ResearchWork';
import { StudyReview } from './StudyReview';
import { StockoutReview } from './StockoutReview';
import './intelligence.css';

type OpenEvidence = (value: Evidence) => void;
const prefix = 'retail-intelligence';
const MorningReview = lazy(() => import('./MorningReview'));
const AllocationWorkspace = lazy(() => import('./AllocationWorkspace'));
const hours = Array.from({ length: 16 }, (_, i) => i + 6);
const horizons: Horizon[] = ['1', '3', '6', '16'];
const cache = { retry: false, staleTime: 60_000, gcTime: 90_000 } as const;
const nextDate = (date: string, direction: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + direction * 86400000).toISOString().slice(0, 10);

function MissingStudy({ retry, error }: { retry: () => void; error: Error }) {
  if (error.message !== 'PUBLIC_RETAIL_NOT_READY') {
    return <ErrorState error={new Error('Không kết nối được máy chủ hoặc phản hồi sai định dạng. Kiểm tra retail:dev và thử lại.')}
      onRetry={retry}/>;
  }
  return <section className="ri-sheet ri-unavailable" role="status">
    <h2>Chưa mở được dữ liệu FreshRetailNet-50K</h2>
    <p>Dữ liệu chưa được bật hoặc chưa qua kiểm tra. Nếu đã có kết quả, mở đường dẫn do
      <code> npm run retail:dev </code>in ra và kiểm tra phiên bản, checksum trước khi thử kết nối lại.</p>
    <details><summary>Thiết lập lần đầu khi chưa có dữ liệu</summary>
    <p>Sau khi cài môi trường theo hướng dẫn, chạy các lệnh sau trong thư mục dự án.</p>
    <pre>{['retail:data:prepare', 'retail:data:profile', 'retail:train', 'retail:evaluate', 'retail:policy', 'retail:explain',
      'frontend:build', 'retail:dev'].map(s => 'npm run ' + s).join('\n')}</pre>
    </details>
    <Button variant="primary" onClick={retry}>Thử kết nối lại</Button>
  </section>;
}

function InvalidPosition() {
  return <section className="ri-sheet ri-unavailable" role="alert">
    <h2>Không xác minh được mốc phát lại</h2>
    <p>Liên kết không hợp lệ hoặc dữ liệu, dự báo hay danh sách việc đã thay đổi.</p>
    <a className="ri-link" href="?source=RESEARCH#intelligence">Mở bảng nghiên cứu từ đầu</a>
  </section>;
}

export default function RetailIntelligence({ onEvidence }: { onEvidence: OpenEvidence }) {
  const params = new URLSearchParams(location.search);
  const allocation = params.has('allocation');
  const morning = !allocation && params.get('morning') === 'v3';
  return <>
    <nav className="ri-pages" aria-label="Rủi ro hết hàng">
      <a href="?source=RESEARCH#intelligence" aria-current={!allocation && !morning ? 'page' : undefined}>Diễn biến và dự báo</a>
      <a href="?source=RESEARCH&allocation=v2#intelligence" aria-current={allocation ? 'page' : undefined}>
        Phân bổ lượt kiểm tra
      </a>
      <a href="?source=RESEARCH&morning=v3#intelligence" aria-current={morning ? 'page' : undefined}>
        Đánh giá buổi sáng
      </a>
    </nav>
    {morning ? <Suspense fallback={<Loading label="Đang mở kết quả…"/>}><MorningReview/></Suspense>
      : allocation ? <Suspense fallback={<Loading label="Đang mở lịch phân bổ…"/>}><AllocationWorkspace onEvidence={onEvidence}/></Suspense>
      : <ForecastWorkspace onEvidence={onEvidence}/>}
  </>;
}

function ForecastWorkspace({ onEvidence }: { onEvidence: OpenEvidence }) {
  const index = useQuery({ queryKey: [prefix, 'overview'], queryFn: ({ signal }) => getStudy('overview', overview, '', signal),
    ...cache, staleTime: 0, gcTime: 0 });
  if (index.isError) return <div className="ri"><MissingStudy error={index.error} retry={() => index.refetch()}/></div>;
  if (!index.data) return <Loading label="Đang kiểm tra phiên bản dữ liệu và mô hình…"/>;
  const position = parsePosition(location.search, index.data);
  if (position === 'invalid') return <InvalidPosition/>;
  return <Workspace key={index.data.revision + index.data.modelVersion} study={index.data} position={position} onEvidence={onEvidence}
    refresh={() => index.refetch()}/>;
}

type Filters = { store: number; product: number | null; category: string; date: string; from: string; to: string;
  hour: number; horizon: Horizon; review: boolean; risk: string; kind: string; promotion: string;
  capacity: string; page: number; queuePage: number };

function Workspace({ study, position, onEvidence, refresh }: {
  study: Overview; position: Position | null; onEvidence: OpenEvidence; refresh: () => void;
}) {
  const [locked, setLocked] = useState(Boolean(position));
  const [filters, setFilters] = useState<Filters>({
    store: position?.store ?? study.stores[0], product: position?.product ?? 6, category: '',
    date: position?.date ?? study.evalStart, from: position?.date ?? study.evalStart, to: study.end,
    hour: position?.hour ?? 16, horizon: position?.horizon ?? '3', review: false, risk: 'all',
    kind: position && position.date < study.evalStart ? 'observed' : 'prediction', promotion: 'all',
    capacity: position?.capacity ?? '10',
    page: 0, queuePage: 0,
  });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [origin, setOrigin] = useState<Filters | null>(null);
  const [reviewList, setReviewList] = useState<Filters | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const episodes = useRef<HTMLDivElement>(null);
  const focusList = useRef(false);
  const { store, date, from, to, hour, horizon, category, review, kind, capacity, page, queuePage, risk, promotion } = filters;
  const pin = { revision: study.revision, model: study.modelVersion };
  const scope = new URLSearchParams({ ...pin, store: String(store) }).toString();
  const options = useQuery({ queryKey: [prefix, 'catalog', scope], ...cache, queryFn: async ({ signal }) => {
    const result = await getStudy('catalog', catalog, scope, signal, study);
    if (result.store !== store) throw Error('Cửa hàng không khớp.');
    return result;
  } });
  const products = options.data?.products ?? [];
  const categories = [...new Set(products.map(p => p.category))].sort((a, b) => a - b);
  const visible = products.filter(p => category === '' || String(p.category) === category);
  const product = visible.find(p => p.product === filters.product)?.product ?? (locked ? undefined : visible[0]?.product);
  const params = new URLSearchParams({ ...pin, store: String(store), product: String(product), from, date, hour: String(hour),
    horizon, view: review ? 'review' : 'replay', capacity, risk, kind, promotion, page: String(page),
    queuePage: String(queuePage), ...(category && { category }) }).toString();
  const response = useQuery({ queryKey: [prefix, 'replay', params], ...cache, enabled: product != null,
    queryFn: async ({ signal }) => {
      const result = await getStudy('replay', replay, params, signal, study);
      const s = result.scope;
      if (s.store !== store || s.product !== product || s.from !== from || s.date !== date ||
        s.hour !== hour || s.horizon !== +horizon || s.review !== review || result.ranking.page !== page ||
        result.queue.page !== queuePage || String(result.queue.capacity ?? 'threshold') !== capacity) {
        throw Error('Phạm vi phát lại không khớp.');
      }
      return result;
    },
  });
  const data = response.data;
  const atStart = date === from && hour === 6;
  const atEnd = date === to && hour === 21;
  function change(fields: Partial<Filters>, pause = true) {
    setLocked(false);
    if (pause) setPlaying(false);
    setOrigin(null);
    setReviewList(null);
    focusList.current = false;
    setFilters(prev => ({ ...prev, page: 0, queuePage: 0, ...fields }));
  }
  function follow(date: string, hour: number) {
    if (!review || !data?.followUp?.some(v => v.date === date && v.hour === hour)) return;
    change({ date, hour, to: date > to ? date : to });
    setOrigin(filters);
    setReviewList(reviewList);
  }
  function showEpisodes(scope: Partial<Filters>) {
    change(scope);
    focusList.current = true;
  }
  useEffect(() => {
    if (!focusList.current || !episodes.current || !data) return;
    episodes.current.scrollIntoView({ block: 'start' });
    episodes.current.focus({ preventScroll: true });
    focusList.current = false;
  }, [data, reviewList]);
  function showDate(value: string) {
    if (value < study.start || value > study.end) return;
    change({ date: value, from: value < from ? value : from, to: value > to ? value : to });
  }
  function move(delta: number, pause = true) {
    const slot = hour + delta;
    if (slot > 21 && date < to) change({ date: nextDate(date, 1), hour: 6 }, pause);
    else if (slot < 6 && date > from) change({ date: nextDate(date, -1), hour: 21 }, pause);
    else if (slot >= 6 && slot <= 21) change({ hour: slot }, pause);
    else setPlaying(false);
  }
  useEffect(() => {
    if (!playing) return;
    if (atEnd || response.isError || options.isError) { setPlaying(false); return; }
    if (!data) return;
    const timer = window.setTimeout(() => move(1, false), 1200 / speed);
    return () => window.clearTimeout(timer);
  }, [playing, atEnd, response.isError, options.isError, data, speed]);
  function play() {
    if (playing) { setPlaying(false); return; }
    if (atEnd) change({ date: from, hour: 6 }, false);
    setPlaying(true);
  }
  function open(value: Evidence) {
    setPlaying(false);
    onEvidence(value);
  }
  function jump(id: number, at?: number, targetDate?: string) {
    change({ product: id, ...(targetDate && { date: targetDate }),
      ...(at != null && { hour: at, category: '', horizon: '3', risk: 'all', promotion: 'all' }) });
    if (targetDate) setReviewList(filters);
    top.current?.scrollIntoView({ block: 'start' });
    top.current?.focus({ preventScroll: true });
  }
  const seek = (h: number) => change({ hour: h });
  const err = options.error || response.error;
  const changed = err?.message === 'REVISION_CHANGED';
  const errorMessage = changed ? 'Nguồn hoặc mô hình vừa thay đổi. Đồng bộ phiên bản trước khi phát lại.' :
    err?.message === 'PUBLIC_RETAIL_NOT_READY' ? 'Chỉ mục hoặc kết quả chưa sẵn sàng. Kiểm tra nguồn dữ liệu đã mở.' :
      'Chưa tải được đúng mốc đang chọn. Kiểm tra kết nối và thử lại.';
  if (locked && (options.data && product == null || data && data.positionChecksum !== position?.checksum)) {
    return <InvalidPosition/>;
  }
  if (locked && !data && !err) return <Loading label="Đang xác minh mốc phát lại…"/>;
  if (locked && err) return <ErrorState error={new Error(errorMessage)}
    onRetry={() => { if (changed) refresh(); else if (options.isError) options.refetch(); else response.refetch(); }}/>;
  return <div className="ri">
    <div className="ri-modes ri-row">
      <p>PUBLIC RESEARCH DATA <span>·</span> {quantity(study.stores.length)} cửa hàng · {quantity(study.products)} SKU
        <span> · {dateLabel(study.start)} – {dateLabel(study.end)}</span></p>
      <div className="ri-switch" role="group" aria-label="Chế độ thời gian">
        <button aria-pressed={!review} onClick={() => change({ review: false, promotion: 'all' })}><History size={15}/>Phát lại</button>
        <button aria-pressed={review} onClick={() => change({ review: true })}><ClipboardCheck size={15}/>Hậu kiểm</button>
      </div>
    </div>
    {review && <p className="ri-review-note" role="status"><Info size={15}/>Đang xem cả nhãn tương lai và khuyến mãi theo ngày để đối chiếu. Quyết định gốc được giữ nguyên.</p>}
    <div className="ri-sheet ri-tools" ref={top} tabIndex={-1}>
      <div className="ri-fields">
        <label>Cửa hàng<select value={store} onChange={e => change({ store: Number(e.target.value), product: null, category: '' })}>
          {study.stores.map(id => <option value={id} key={id}>Cửa hàng {id}</option>)}
        </select></label>
        <label>Nhóm hàng<select disabled={!products.length} value={category} onChange={e => change({ category: e.target.value, product: null })}>
          <option value="">Tất cả nhóm</option>
          {categories.map(id => <option value={id} key={id}>Nhóm {id}</option>)}
        </select></label>
        <label>Sản phẩm<select value={product ?? ''} disabled={!visible.length} onChange={e => change({ product: +e.target.value })}>
          {visible.map(p => <option value={p.product} key={p.product}>SKU {p.product}</option>)}
        </select></label>
        <label>Ngày phát<input type="date" min={study.start} max={study.end} value={date} onChange={e => showDate(e.target.value)}/></label>
        <label>Ô giờ<select value={hour} onChange={e => seek(+e.target.value)}>
          {hours.map(h => <option key={h} value={h}>{pad(h)}–{pad(h + 1)}h</option>)}
        </select></label>
        <label>Kỳ dự báo<select value={horizon} onChange={e => change({ horizon: e.target.value as Horizon })}>
          {horizons.map(h => <option key={h} value={h}>{horizonLabel(+h)}</option>)}
        </select></label>
      </div>
      <div className="ri-transport">
        <ReplayBar hour={hour} seek={seek} playing={playing} speed={speed} atStart={atStart} atEnd={atEnd}
          play={play} step={n => move(n)} setSpeed={setSpeed}/>
        <details className="ri-range"><summary><CalendarRange size={15}/>Khoảng ngày</summary>
          <div>
            <label>Từ ngày<input type="date" value={from} min={study.start} max={to} onChange={e => {
              const v = e.target.value;
              if (v >= study.start && v <= to) change({ from: v, date: v > date ? v : date });
            }}/></label>
            <label>Đến ngày<input type="date" value={to} min={from} max={study.end} onChange={e => {
              const v = e.target.value;
              if (v >= from && v <= study.end) change({ to: v, date: v < date ? v : date });
            }}/></label>
            <Button onClick={() => change({ from: study.start, to: study.end })}>Cả 97 ngày</Button>
          </div>
        </details>
      </div>
      {review && reviewList && <Button variant="ghost" onClick={() => showEpisodes(reviewList)}>
        <RotateCcw size={14}/>Về danh sách đợt hết hàng</Button>}
    </div>
    <div className="ri-data" aria-busy={options.isFetching || response.isFetching}>
      {err ? <ErrorState error={new Error(errorMessage)}
        onRetry={() => { if (changed) refresh(); if (options.isError) options.refetch(); else response.refetch(); }}/> :
        !data ? <Loading label="Đang dựng lại trạng thái theo giờ…"/> : <>
        <div className="ri-grid">
          <InventoryTimeline data={data} seek={seek} evidence={() => open(detail(data))} follow={follow}
            back={origin && review ? { date: origin.date, hour: origin.hour,
              go: () => { change(origin); setReviewList(reviewList); } } : null}/>
          <Ranking data={data} risk={risk} setRisk={risk => change({ risk })} kind={kind} setKind={kind => change({ kind, risk: 'all' })}
            promotion={promotion} setPromotion={promotion => change({ promotion })} page={page => change({ page, queuePage })}
            jump={jump}/>
        </div>
        <Current data={data} jump={showDate}/>
        {review && date >= study.evalStart && <div className="ri-episode-panel" ref={episodes} tabIndex={-1}>
          <StockoutReview key={params} study={study} data={data} inspect={(d, h) => jump(data.scope.product, h, d)}
            showWeek={() => showEpisodes({ from: study.evalStart, to: study.end, date: study.end, hour: 21 })}/>
        </div>}
        <WorkQueue data={data} page={queuePage => change({ page, queuePage })} jump={jump}
          capacity={capacity} setCapacity={capacity => change({ capacity })} evidence={open}/>
        {review && <StudyReview study={study} horizon={horizon} capacity={data.queue.capacity}/>}
      </>}
    </div>
    <footer className="ri-notes">
      <p><strong>HISTORICAL REPLAY · OBSERVED / PREDICTION · DIAGNOSTIC</strong> · NOT VALIDATED FOR REAL-STORE OPERATIONS</p>
      <p>Dùng ô giờ của bộ dữ liệu. Giả định có kết quả khi kết thúc mỗi ô. Số bán đã chuẩn hóa, không phải tiền hoặc số lượng tồn.
        Dự báo từ {dateLabel(study.evalStart)}. Chỉ hiển thị nhãn tương lai ở chế độ hậu kiểm.</p>
      <p><a href={study.source} rel="noreferrer" target="_blank">FreshRetailNet-50K</a> · Wang và cộng sự (2025), Dingdong-Inc ·{' '}
        <a href={study.licenseUrl} rel="noreferrer" target="_blank">CC BY 4.0</a> · Tách theo giờ và bổ sung điểm dự báo · Phiên bản {study.revision.slice(0, 12)}</p>
    </footer>
  </div>;
}

function Current({ data, jump }: { data: Replay; jump: (v: string) => void }) {
  const { scope, history, ranking, behavior, context } = data;
  return <section className="ri-sheet ri-current" aria-label="Bối cảnh cửa hàng">
    <div className="ri-row">
      <h2>Cửa hàng {scope.store} lúc kết thúc ô {pad(scope.hour)}h</h2>
      <a className="ri-link" href={positionHref(data)} target="_blank" rel="noopener noreferrer"
        title="Mở lại mốc trong thẻ mới, ẩn các nhãn tương lai. Sao chép địa chỉ liên kết để lưu.">
        <Link2 size={16}/>Liên kết phát lại</a>
    </div>
    <p><strong>{ranking.countOut}/{scope.products}</strong> SKU có nhãn hết hàng.{' '}
      {ranking.eligible > 0 ? <><strong>{ranking.countRisk}/{ranking.eligible}</strong> SKU có dự báo đạt ngưỡng.</> :
        'Chưa có dự báo hợp lệ ở kỳ này.'}
      {behavior.days > 0 ? <> SKU {scope.product} có nhãn hết hàng trong {pct(behavior.outRate)} số ô của {behavior.days} ngày trước.</>
        : ' Chưa có ngày trước để đối chiếu.'}
      {context && <> Hoạt động khuyến mãi theo ngày của SKU {scope.product} {context.activity ? 'có ghi nhận' : 'không ghi nhận'}.</>}
    </p>
    <details>
      <summary>Lịch sử SKU {scope.product} từ {dateLabel(scope.from)} đến mốc đang xem</summary>
      <div className="ri-scroll ri-days"><table>
        <thead><tr><th>Ngày</th><th>Ô đã biết</th><th>Mức bán</th><th>Ô hết hàng</th></tr></thead>
        <tbody>{history.map(d => <tr key={d.date}>
          <th><button onClick={() => jump(d.date)}>{dateLabel(d.date)}</button></th>
          <td>{d.hours}</td><td>{amount(d.sales)}</td><td>{d.out}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}

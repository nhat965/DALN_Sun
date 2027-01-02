import { lazy, Suspense, useEffect, useState } from 'react';
import { AlarmClock, Box, Boxes, ChartNoAxesCombined, CircleAlert, ClipboardList, FileClock, FolderOpen, Store, Truck } from 'lucide-react';
import { Button, ErrorState, Loading } from '../../ui/primitives';
import { Catalog, Filter, resetFilters } from './Catalog';
import { useIsMobile } from '../../hooks/use-mobile';
import { ClosingDate, validClosingDate } from './ClosingDate';
import { ProductHistory } from './ProductHistory';
import { Dataset, asDate, isWeekly, queryString, sourceNames, stores, useInventory, type Navigate, type Query } from './contract';
import './inventory.css';

const ShelfReview = lazy(() => import('./ShelfReview'));
const TwinWorkspace = lazy(() => import('./spatial/TwinWorkspace'));
const PilotCollection = lazy(() => import('./spatial/PilotCollection'));
const ShopMapReview = lazy(() => import('./spatial/ShopMapReview'));
const MotionReview = lazy(() => import('./spatial/MotionReview'));
const CaptureReview = lazy(() => import('./spatial/CaptureReview'));
const SpatialInventory = lazy(() => import('./SpatialInventory'));
const Exercise = lazy(() => import('./SpatialInventory').then(m => ({ default: m.Exercise })));
const ApparelReplay = lazy(() => import('./ApparelReplay'));
const PickupReplay = lazy(() => import('./PickupReplay'));
const IntradayReplay = lazy(() => import('./IntradayReplay'));
const CommercialReplay = lazy(() => import('./CommercialReplay'));
const PolicyAllocation = lazy(() => import('./PolicyAllocation'));
const Replenishment = lazy(() => import('./Replenishment').then(m => ({ default: m.Replenishment })));

const navigation = [
  ['overview', 'Tổng quan', ChartNoAxesCombined], ['products', 'Sản phẩm', Boxes],
  ['anomalies', 'Bất thường', CircleAlert], ['queue', 'Công việc', ClipboardList],
  ['policy', 'Phân bổ kiểm tra', AlarmClock], ['simulation', 'Mô phỏng nhập hàng', Truck], ['spatial', 'Bản sao số', Box], ['replay', 'Phát lại', FileClock],
] as const;
const cases = [
  { title: 'Tồn âm', dataset: 'set-d', store: 'STR-1006', sku: 'PROD-138995', date: '2026-03-21' },
  { title: 'Thiếu khoảng tồn', dataset: 'set-d', store: 'STR-1006', sku: 'PROD-100353', date: '2026-01-19' },
  { title: 'Luân phiên việc đồng hạng', dataset: 'set-d', store: 'STR-1006', date: '2026-03-21', tab: 'queue', rotation: '1', budget: '10' },
  { title: 'Kiểm tra gián đoạn', dataset: 'set-d', store: 'STR-1006', sku: 'PROD-100435', date: '2026-01-16', tab: 'replay' },
  { title: 'Tồn giảm chưa rõ', dataset: 'set-d', store: 'STR-1198', sku: 'PROD-159674', date: '2026-04-03' },
  { title: 'Điểm rủi ro Set D', dataset: 'set-d', store: 'STR-1222', sku: 'PROD-100805', date: '2026-04-02', tab: 'replay' },
  { title: 'Nguy cơ thiếu', dataset: 'set-c', store: 'STR-006', sku: 'PROD-0000202', date: '2025-02-04' },
  { title: 'Ngày chốt sổ', dataset: 'set-c', store: 'STR-006', sku: 'PROD-0000202', date: '2025-01-26' },
  { title: 'Sổ chậm cập nhật', dataset: 'set-c', store: 'STR-016', sku: 'PROD-0000310', date: '2026-04-20' },
  { title: 'Số dư biến động', dataset: 'set-c', store: 'STR-010', sku: 'PROD-0000148', date: '2025-07-26', tab: 'replay' },
  { title: 'Rủi ro theo tuần', dataset: 'set-a', store: '45', sku: '17', date: '2023-02-19', tab: 'replay' },
  { title: 'Chốt kỳ bằng 0', dataset: 'set-c', store: 'STR-001', sku: 'PROD-0000126', date: '2025-02-05' },
  { title: 'Sổ tuần thiếu tồn', dataset: 'test-shop', store: 'SHOP', sku: 'A159343', date: '2021-02-21', tab: 'replay' },
  { title: 'Bổ sung theo tuần', dataset: 'test-shop', store: 'SHOP', sku: 'A101554', date: '2022-03-06', tab: 'simulation' },
  { title: 'Dư sau khi bổ sung', dataset: 'test-shop', store: 'SHOP', sku: 'A100303', date: '2022-03-06', tab: 'simulation' },
  { title: 'Chia hàng khi có giới hạn', dataset: 'test-shop', store: 'SHOP', sku: 'A118582', date: '2022-03-06', tab: 'simulation', capacity: '1' },
  { title: 'VN2 · Cửa hàng 61', dataset: 'set-a', store: '61', sku: '23', date: '2024-04-14', tab: 'simulation' },
  { title: 'VN2 · Mức đáp ứng', dataset: 'set-a', store: '63', sku: '124', date: '2024-04-14', tab: 'simulation' },
  { title: 'VN2 · Cửa hàng 60', dataset: 'set-a', store: '60', sku: '126', date: '2024-04-14', tab: 'simulation' },
  { title: 'Lịch giao theo lô', dataset: 'bhagwati', store: 'BHAGWATI', sku: 'B01', date: '2022-10-31', tab: 'simulation' },
  { title: 'Thử nhập hàng', dataset: 'set-c', store: 'STR-026', sku: 'PROD-0000116', date: '2024-10-28', tab: 'simulation' },
  { title: 'Giao hàng trong tuần', dataset: 'set-c', store: 'STR-016', sku: 'PROD-0000307', date: '2025-07-07', tab: 'simulation' },
];
function readLink(): Query {
  const url = new URL(window.location.href);
  const entries = [...url.searchParams].filter(([name]) => name.startsWith('iv.'));
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return { tab: 'invalid' };
  return Object.fromEntries(entries.map(([k, v]) => [k.slice(3), v]));
}

const standalone = ['shelf', 'exercise', 'twin', 'shopmap', 'motion', 'capture', 'collect', 'policy', 'pickup', 'apparel', 'intraday', 'commercial'];
const flowDemo = { tab: 'commercial', cgWeek: '20', cgRegion: 'CA-MB', cgCommodity: 'WHEAT', cgCombined: '0' };
const intradayDemo = { tab: 'intraday', twDate: '2020-03-28', twSku: 'MASK-A', twStep: '41', twStore: 'TW-DB85B762D3F7DA' };
const tabs: string[] = [...standalone, 'product', ...navigation.map(([key]) => key)];

export default function InventoryTwin({ onTabChange }: { onTabChange: (tab: string) => void }) {
  const [params, setParams] = useState<Query>(readLink);
  const compact = useIsMobile();
  useEffect(() => {
    const restore = () => setParams(readLink());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const tab = params.tab ?? 'overview';
  const dataset = Dataset.safeParse(params.dataset ?? 'set-c').data;
  const q = useInventory('stores', { dataset }, stores, !!dataset && tabs.includes(tab) && !standalone.includes(tab));
  const data = q.data;
  const store = params.store ?? data?.stores.reduce((a, b) => a.products >= b.products ? a : b).store ?? '';
  const selected = data?.stores.find(r => r.store === store);
  const date = params.date ?? data?.last ?? '';
  useEffect(() => onTabChange(tab), [tab, onTabChange]);
  const isProduct = ['product', 'replay', 'simulation'].includes(tab);
  const navigate: Navigate = (change, push = false) => {
    const next = { ...params, ...change };
    if (next.tab !== 'twin') {
      for (const key of Object.keys(next)) if (key.startsWith('sp')) delete next[key];
    }
    if (change.date && change.date !== date) delete next.lastSeen;
    if (next.tab !== 'pickup') delete next.rcReview;
    if (next.tab !== 'motion') {delete next.clip;delete next.panels;}
    if (next.tab !== 'commercial') {
      for (const key of Object.keys(params)) if (key.startsWith('cg')) delete next[key];
    }
    if (next.tab !== 'intraday' || params.tab !== 'intraday') {
      for (const key of Object.keys(params)) if (key.startsWith('tw') && !change[key]) delete next[key];
    }
    if (next.tab !== params.tab) delete next.review;
    if (next.tab !== 'simulation' || next.dataset !== 'test-shop') delete next.capacity;
    const query = Object.fromEntries(Object.entries(next).map(([k, v]) => ['iv.' + k, v]));
    const url = '?source=RESEARCH&' + queryString(query) + '#inventory-twin';
    if (push) history.pushState(null, '', url);
    else history.replaceState(null, '', url);
    setParams(next);
    if (push) window.scrollTo({ top: 0 });
  };
  if (!dataset || !tabs.includes(tab)) return <div className="iv"><section className="iv-panel">
    <h2>Liên kết tồn kho không hợp lệ</h2>
    <p>Kiểm tra tên nguồn, màn hình và các tham số trùng lặp. Chọn nguồn để mở lại từ đầu.</p>
    <div className="iv-fields">
      <Filter label="Bộ dữ liệu" values={sourceNames} empty="Chọn bộ dữ liệu" onChange={dataset => {
        if (dataset) navigate({ ...Object.fromEntries(Object.keys(params).map(key => [key, undefined])), dataset, tab: 'overview' });
      }}/>
    </div>
  </section></div>;
  const scope = { dataset, store, date, revision: data?.revision, index: data?.index };
  const selection = { ...scope, sku: params.sku, channel: params.channel };
  const first = selected?.first ?? data?.first ?? '';
  const validDay = !!data && validClosingDate(date, first, data.last, isWeekly(dataset));
  const clear = { ...resetFilters, origin: undefined, sku: undefined, channel: undefined, date: undefined, review: undefined,
    rotation: undefined, capacity: undefined, tab: 'overview' };
  const reset = () => navigate({ ...clear, store: undefined });
  const selectTab = (name: string) => navigate({ ...resetFilters, tab: name, review: undefined, origin: undefined, rotation: undefined }, true);
  const nav = <nav className="iv-nav" aria-label="Quản lý tồn kho">
    <label className="iv-choose">Màn hình
      <select value={tab} onChange={e => selectTab(e.target.value)}>
        {tab === 'product' && <option value="product">Chi tiết sản phẩm</option>}
        {tab === 'shelf' && <option value="shelf">Ảnh kệ</option>}
        {tab === 'exercise' && <option value="exercise">Bản đồ tổng hợp</option>}
        {tab === 'twin' && <option value="twin">Bản sao số cửa hàng</option>}
        {tab === 'shopmap' && <option value="shopmap">ShopMap · Site03</option>}
        {tab === 'motion' && <option value="motion">ShopMap · Góc quay thực</option>}
        {tab === 'capture' && <option value="capture">ShopMap · Ảnh cục bộ</option>}
        {tab === 'collect' && <option value="collect">Chuẩn bị pilot</option>}
        {tab === 'apparel' && <option value="apparel">Mua bán theo cỡ</option>}
        {tab === 'pickup' && <option value="pickup">Nhận tại cửa hàng</option>}
        {tab === 'intraday' && <option value="intraday">Số dư theo phút</option>}
        {tab === 'commercial' && <option value="commercial">Đối chiếu nhập xuất</option>}
        {navigation.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    {navigation.map(([id, name, Icon]) => <button key={id} aria-current={tab === id || (id === 'spatial' && ['exercise', 'shelf', 'twin', 'shopmap', 'motion', 'capture', 'collect'].includes(tab)) || (id === 'products' && tab === 'product') ? 'page' : undefined}
      onClick={() => selectTab(id)}><Icon size={16} aria-hidden/>{name}</button>)}
  </nav>;
  if (tab === 'motion') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở các góc quay…"/>}><MotionReview params={params} navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'collect') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở biểu mẫu…"/>}><PilotCollection navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'capture') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở trình đọc ảnh…"/>}><CaptureReview navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'shopmap') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở ShopMap…"/>}><ShopMapReview navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'twin') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở bản sao số…"/>}><TwinWorkspace params={params} navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'shelf') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở ảnh kệ…"/>}><ShelfReview params={params} navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'commercial') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở đối chiếu nhập xuất…"/>}>
      <CommercialReplay params={params} navigate={navigate}/>
    </Suspense>
  </div>;
  if (tab === 'apparel') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở sổ mua bán…"/>}>
      <ApparelReplay params={params} navigate={navigate}/>
    </Suspense>
  </div>;
  if (tab === 'intraday') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở bản tin số dư…"/>}>
      <IntradayReplay params={params} navigate={navigate}/>
    </Suspense>
  </div>;
  if (tab === 'pickup') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở kênh nhận hàng…"/>}>
      <PickupReplay params={params} navigate={navigate}/>
    </Suspense>
  </div>;
  if (tab === 'exercise') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở cửa hàng tổng hợp…"/>}><Exercise navigate={navigate}/></Suspense>
  </div>;
  if (tab === 'policy') return <div className="iv">{nav}
    <Suspense fallback={<Loading label="Đang mở phân bổ…"/>}>
      <PolicyAllocation params={params} navigate={navigate}/>
    </Suspense>
  </div>;
  return <div className="iv">
    <div className="iv-context">
      <Filter label="Bộ dữ liệu" value={dataset} values={compact ?
        { 'set-c': 'Set C · Ngày', 'set-d': 'Set D · Khoảng', 'set-a': 'VN2 · Tuần', 'test-shop': 'SHOP · Tuần',
          bhagwati: 'Bhagwati', intraday: 'NHI · Phút', pickup: 'RestockCheck', apparel: 'Theo cỡ · NC', commercial: 'CGC · Nhập xuất' } :
        { ...sourceNames, intraday: 'NHI · Số dư theo phút', pickup: 'RestockCheck · Theo giây', apparel: 'Mua bán theo cỡ · Phi thương mại',
          commercial: 'CGC · Đối chiếu nhập xuất' }} onChange={dataset =>
        dataset === 'commercial' ? navigate(flowDemo, true) :
        dataset === 'intraday' ? navigate(intradayDemo, true) :
        dataset === 'apparel' ? navigate({ tab: 'apparel', apDate: undefined, apPage: undefined, apQ: undefined,
          apSku: undefined, apRule: undefined }, true) : dataset === 'pickup' ? navigate({ tab: 'pickup', rcAt: undefined, rcStep: undefined, rcReview: undefined,
          rcStore: undefined, rcSku: undefined }, true) : navigate({ ...clear, dataset, store: undefined })}/>
      {data && <>
        <Filter label="Cửa hàng" value={selected?.store} empty={!selected ? 'Chọn cửa hàng' : undefined}
          values={Object.fromEntries(data.stores.map(s => [s.store, s.store]))}
          onChange={store => { if (store) navigate({ ...clear, store, date }); }}/>
        <ClosingDate key={[dataset, store, date].join('/')} day={validDay ? date : ''} first={first}
          last={data.last} weekly={isWeekly(dataset)}
          select={date => navigate({ date, page: undefined, review: undefined })}/>
        <div className="iv-source"><Store size={16}/> {isWeekly(dataset) ? 'Tuần kết thúc Chủ nhật' : 'Dữ liệu theo ngày'}
          <small>{asDate(data.first)} – {asDate(data.last)}</small></div>
      </>}
      <details className="iv-examples" onKeyDown={e => {
        if (e.key === 'Escape') {
          e.currentTarget.open = false;
          e.currentTarget.querySelector('summary')?.focus();
        }
      }} onBlur={e => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
      }}><summary><FolderOpen size={16}/> Tình huống</summary>
        <div><p className="iv-note">Ví dụ chọn sau khi xem lịch sử. Không đại diện cho toàn bộ cửa hàng.</p>{cases.map(({ title, ...value }) => <button key={title} onClick={e => {
          e.currentTarget.closest('details')?.removeAttribute('open');
          navigate({ ...clear, ...value, tab: value.tab ?? 'product' }, true);
        }}>{title}<small>{value.store} · {asDate(value.date)}</small></button>)}
          <button onClick={() => navigate(intradayDemo, true)}>
            Số dư theo phút<small>NHI · 28/03/2020</small>
          </button>
          <button onClick={() => navigate(flowDemo, true)}>
            Đối chiếu nhập xuất<small>Ngũ cốc Canada · Hậu kiểm</small>
          </button>
          <button onClick={() => navigate({ tab: 'apparel', apSku: 'A-69734DB71B9115', apDate: '2026-08-18',
            apQ: undefined, apPage: undefined, apRule: undefined }, true)}>
            Mua bán theo cỡ<small>Áo khoác · Phi thương mại</small>
          </button>
          <button onClick={() => navigate({ tab: 'shelf', photo: 'tray-apple' }, true)}>
            Ảnh kệ công khai<small>AgriShelf · Chưa gắn vị trí</small>
          </button>
          <button onClick={() => navigate({ tab: 'pickup', rcStore: 'R032', rcSku: 'MK1E4LL/A',
            rcAt: '2026-11-17T13:45:22Z', rcStep: undefined, rcReview: undefined }, true)}>
            Nhận hàng theo giây<small>R032 · 17/11/2026</small>
          </button>
        </div></details>
    </div>
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> : !data ?
      <Loading label="Đang mở danh mục cửa hàng…"/> : !selected ?
        <ErrorState error={new Error('Cửa hàng chưa có trong nguồn đã chọn.')} onRetry={reset}/> : !validDay ?
        <section className="iv-panel">
          <h2>Ngày chốt chưa phù hợp với cửa hàng</h2>
          <p>Chọn {isWeekly(dataset) ? 'Chủ nhật' : 'ngày'} từ {asDate(first)} đến {asDate(data.last)}.
            Chưa có trạng thái nào được tải cho lựa chọn này.</p>
          <Button onClick={() => navigate({ ...clear, date: first })}>Xem kỳ đầu tiên</Button>
        </section> : <>
          {nav}
          {dataset === 'set-c' && tab !== 'overview' && <p className="iv-note">
            Set C giữ nguyên số tồn nguồn báo. Chênh lệch, ngưỡng và thứ tự kiểm tra dựa trên giả định 1:1 giữa tồn và bán. Cần xác minh đơn vị.</p>}
          {dataset === 'set-a' && <p className="iv-note">VN2 chỉ cung cấp lượng bán và cờ có hàng theo tuần. Tồn khởi tạo cuộc thi được tách riêng.</p>}
          {dataset === 'bhagwati' && <p className="iv-note">Nguồn chỉ có lượng bán. Lượng mỗi lô và chu kỳ không có ngày hiệu lực, chỉ dùng để thử lịch giao. Không ghi nhận số tồn hay lần giao thực tế.</p>}
          {dataset === 'test-shop' && <p className="iv-note">SHOP là mã cục bộ của một cửa hàng ẩn danh. Ngày đã dịch theo tuần.
            Số dư theo sổ có thể giữ nguyên từ tuần trước và chưa được kiểm đếm độc lập. Số 0 chỉ phản ánh sổ cuối tuần.</p>}
          {tab === 'spatial' ? <Suspense fallback={<Loading label="Đang mở vị trí…"/>}>
            <SpatialInventory selection={selection} navigate={navigate}/>
          </Suspense> : tab === 'simulation' && params.sku ? <Suspense fallback={<Loading label="Đang mở mô phỏng…"/>}>
            <Replenishment selection={selection} navigate={navigate} capacity={params.capacity === '1'}/>
          </Suspense> : isProduct && params.sku ?
            <ProductHistory key={[dataset, store, params.sku, params.channel].join('/')} selection={selection} params={{ ...params, tab }} last={data.last} navigate={navigate}/> :
            <>
              {isProduct && <p className="iv-note">Chọn sản phẩm để {tab === 'simulation' ? 'mô phỏng nhập hàng' : 'bắt đầu phát lại'}.</p>}
              <Catalog key={dataset + '/' + store + '/' + tab} scope={scope} last={data.last} params={{ ...params, tab: isProduct ? 'products' : tab }}
                navigate={(change, push) => navigate(isProduct && change.sku ? { ...change, tab } : change, push)}/>
            </>}
          <footer>Chỉ dùng cho nghiên cứu · {dataset === 'bhagwati' ? 'Puneet (2025), Zenodo · 10.5281/zenodo.15206458' :
            (dataset === 'set-a' ? 'Nicolas Vandeput, SupChains · ' : dataset === 'test-shop' ? '' : 'Jimmy Smith · ') + 'LemeBase'} · CC BY 4.0.
            Dấu gạch ngang biểu thị thiếu số liệu. Tồn cửa hàng chưa xác định được số hàng trên kệ.</footer>
          <div className="iv-end"><Button variant="ghost" onClick={reset}>Đặt lại lựa chọn</Button></div>
        </>}
  </div>;
}

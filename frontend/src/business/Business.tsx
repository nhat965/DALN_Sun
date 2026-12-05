import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FileCheck2, Package } from 'lucide-react';
import { api, sameStoreScope } from '../api';
import type { StoreCommand, StoreContext } from '../types';
import type { Evidence, Selection, WorkspaceProps } from '../types-ui';
import { PlanView } from '../scene/PlanView';
import { Button, Empty, Section, Stat, Status } from '../ui/primitives';
import { Chart } from '../ui/Chart';
import { JourneyFlow, ZoneRanking, ProductComposition } from './VisualAnalytics';
import { PlaybackBar } from '../playback/PlaybackBar';
import { visualPalette } from '../visual/palette';
import './business.css';

type BinWindow = 'all' | 'first' | 'last';
type Props = WorkspaceProps & { route: string; binWindow?: BinWindow; onWindowChange?: (value: BinWindow) => void };
type SimProps = Props & { context: StoreContext; command: StoreCommand };

const number = (value: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value);
const money = (value: number, currency: string) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency }).format(value);
const percent = (value: number) => new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 }).format(value);
const scopedEvidence = (context: StoreContext, title: string, summary: string, raw: unknown): Evidence =>
  ({ title, summary, source: 'Hồ sơ cửa hàng mô phỏng', classification: 'synthetic', scope: context.scope, raw });

function StatRow({ children }: { children: ReactNode }) {
  return <div className="business-stats">{children}</div>;
}
function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <Button variant="secondary" onClick={onClick}>{children} <ArrowRight aria-hidden="true" size={16}/></Button>;
}
function selectedId(selection: Selection, kind: NonNullable<Selection>['kind']) {
  return selection?.source !== 'real' && selection?.kind === kind ? selection.id : undefined;
}
function select(id: string, kind: 'sku' | 'zone'): Selection {
  return { id, kind, source: 'synthetic' };
}

const reviewStockLimit = 2;

function windowBounds(scope: StoreContext['scope'], window: BinWindow) {
  const { startSeconds, endSeconds } = scope;
  const midpoint = (startSeconds + endSeconds) / 2;
  return {
    start: window === 'last' ? midpoint : startSeconds,
    end: window === 'first' ? midpoint : endSeconds,
  };
}
function windowLabel(scope: StoreContext['scope'], window: BinWindow = 'all') {
  const { start, end } = windowBounds(scope, window);
  return number(start) + '–' + number(end) + ' giây';
}
function windowBins(command: StoreCommand, window: BinWindow) {
  const { start, end } = windowBounds(command.scope, window);
  return command.trends.bins.filter(bin => start <= bin.startSeconds && bin.endSeconds <= end);
}
function WindowPicker({ scope, value, onChange }: {
  scope: StoreContext['scope']; value: BinWindow; onChange?: (value: BinWindow) => void;
}) {
  if (!onChange) return null;
  return <label className="business-control">Khoảng thời gian
    <select value={value} onChange={event => onChange(event.currentTarget.value as BinWindow)}>
      <option value="all">Toàn kỳ · {windowLabel(scope)}</option>
      <option value="first">Nửa đầu · {windowLabel(scope, 'first')}</option>
      <option value="last">Nửa sau · {windowLabel(scope, 'last')}</option>
    </select>
  </label>;
}

function Customers({ command, context, geometry, spatial, selected, onSelect, onNavigate, onEvidence,playback,
  binWindow = 'all', onWindowChange }: SimProps) {
  const zoneId = selectedId(selected, 'zone');
  const zone = command.zones.find(row => row.zoneId === zoneId);
  const bins = windowBins(command, binWindow);
  const selectedWindow = windowLabel(command.scope, binWindow);
  const fullWindow = windowLabel(command.scope);
  const ranked = [...command.zones].sort((left, right) => right.visits - left.visits);
  const paths = spatial && sameStoreScope(context.scope, spatial.scope) ? spatial.paths : undefined;
  return <>
    <StatRow>
      <Stat label="Lượt vào mô phỏng" value={number(bins.reduce((sum, bin) => sum + bin.arrivals, 0))} note={selectedWindow}/>
      <Stat label="Lượt đến quầy" value={number(bins.reduce((sum, bin) => sum + bin.checkoutArrivals, 0))} note={selectedWindow}/>
      <Stat label="Khu vực có lượt ghé" value={number(ranked.filter(row => row.visits > 0).length)} note={'Toàn kỳ · ' + fullWindow}/>
    </StatRow>
    <div className="business-split">
      <Section title="Khách đến theo thời gian" description={'Lượt mô phỏng · ' + selectedWindow}
        action={<WindowPicker scope={context.scope} value={binWindow} onChange={onWindowChange}/>}>
        <Chart labels={bins.map(bin => number(bin.startSeconds) + '–' + number(bin.endSeconds) + ' s')} series={[
          { name: 'Lượt vào', data: bins.map(bin => bin.arrivals), color: visualPalette.traffic },
          { name: 'Lượt đến quầy', data: bins.map(bin => bin.checkoutArrivals), color: visualPalette.operations },
        ]} peak type="line" unit="lượt"/>
      </Section>
      <Section title={zone?.label ?? 'Hành trình trên mặt bằng'} description={zone ? 'Số liệu vùng toàn kỳ · ' + fullWindow : 'Chọn một khu vực để xem khách ghé và thời gian dừng.'}>
        {paths && <PlanView context={context} geometry={geometry} paths={paths} activeZoneId={zoneId}
          onSelect={onSelect} selected={selected} compact/>}
        {zone && <dl className="business-facts">
          <div><dt>Lượt ghé</dt><dd>{number(zone.visits)}</dd></div>
          <div><dt>Hành trình đã ghé</dt><dd>{number(zone.visitors)}</dd></div>
          <div><dt>Tổng thời gian dừng</dt><dd>{number(zone.stationaryDwellSeconds)} giây</dd></div>
        </dl>}
        <LinkButton onClick={() => onNavigate('twin')}>Xem đường đi trên mặt bằng</LinkButton>
      </Section>
    </div>
    <Section title="Hành trình qua các bước ghé vùng" description="Luồng từ waypoint mô phỏng thay đổi theo đồng hồ chung. Chọn một nút để mở khu vực.">
      {playback&&<PlaybackBar controller={playback} label="Đồng hồ hành trình" stamp={number(playback.time)+' s'}/>}
      <JourneyFlow context={context} spatial={spatial} time={playback?.time??context.scope.endSeconds} onSelect={onSelect}/>
    </Section>
    <Section title="So sánh mức ghé và thời gian dừng" description={'Hai đơn vị có thang riêng · toàn kỳ ' + fullWindow}>
      <ZoneRanking command={command} onSelect={onSelect}/>
    </Section>
    <Section title="Khách ghé theo khu vực" description={'Toàn kỳ ' + fullWindow + '. Lượt ghé tính cả các lần quay lại.'}>
      <div className="business-zone-list">
        {ranked.map(row => <button key={row.zoneId} type="button" className="business-zone" aria-pressed={zoneId === row.zoneId}
          onClick={() => onSelect(zoneId === row.zoneId ? null : select(row.zoneId, 'zone'))}>
          <span>{row.label}</span><span><strong>{number(row.visits)}</strong> lượt</span>
          <span>{number(row.stationaryDwellSeconds)} giây dừng</span>
        </button>)}
      </div>
      {zone && <Button variant="ghost" onClick={() => onEvidence({
        ...scopedEvidence(context, zone.label, command.definitions.stationaryDwellSeconds, zone),
        facts: [{ label: 'Lượt ghé', value: number(zone.visits) },
          { label: 'Thời gian dừng', value: number(zone.stationaryDwellSeconds) + ' giây' }],
      })}>Xem định nghĩa và nguồn</Button>}
    </Section>
  </>;
}

function Sales({ command, context, selected, onSelect, onNavigate, onEvidence, binWindow = 'all', onWindowChange }: SimProps) {
  const sku = selectedId(selected, 'sku');
  const zone = selectedId(selected, 'zone');
  const bins = windowBins(command, binWindow);
  const selectedWindow = windowLabel(command.scope, binWindow);
  const fullWindow = windowLabel(command.scope);
  const revenue = bins.reduce((sum, bin) => sum + bin.revenueMinor, 0);
  const transactions = bins.reduce((sum, bin) => sum + bin.transactions, 0);
  const ranked = [...command.products].sort((a, b) => b.revenueMinor - a.revenueMinor);
  const rows = ranked.filter(row => (!sku || row.sku === sku) && (!zone || row.zoneId === zone));
  return <>
    <StatRow>
      <Stat label="Doanh thu" value={money(revenue, command.currency)} note={selectedWindow}/>
      <Stat label="Giao dịch" value={number(transactions)} note={selectedWindow}/>
      <Stat label="Sản phẩm đã bán" value={number(command.kpis.unitsSold)} note={'Toàn kỳ · ' + fullWindow}/>
    </StatRow>
    <div className="business-split">
      <Section title="Doanh thu theo thời gian" description={'Sổ biên lai mô phỏng · ' + selectedWindow}
        action={<WindowPicker scope={context.scope} value={binWindow} onChange={onWindowChange}/>}>
        <Chart labels={bins.map(bin => bin.startSeconds + '–' + bin.endSeconds + ' s')} series={[{ name: 'Doanh thu', data: bins.map(bin => bin.revenueMinor), color: visualPalette.sales }]} unit={command.currency} type="line"/>
        <Chart labels={bins.map(bin => bin.startSeconds + '–' + bin.endSeconds + ' s')} series={[{name:'Giao dịch',data:bins.map(bin=>bin.transactions),color:visualPalette.traffic}]} unit="giao dịch" height={160} zoom={false}/>
      </Section>
      <Section title="Doanh thu theo sản phẩm" description={'Số liệu sản phẩm toàn kỳ · ' + fullWindow}>
        {rows.length === 0 && <Empty title="Vùng này chưa có sản phẩm" description="Xóa lựa chọn để xem các SKU của cửa hàng." action={<Button onClick={() => onSelect(null)}>Xóa lựa chọn</Button>}/>}
        <ul className="business-list">
          {rows.map(product => <li key={product.sku} className="business-sales-row">
            <div><strong>{product.name}</strong><small>{product.sku} · {number(product.unitsSold)} đơn vị đã bán</small></div>
            <strong>{money(product.revenueMinor, command.currency)}</strong>
            <Button variant="ghost" onClick={() => { onSelect(select(product.sku, 'sku')); onNavigate('inventory'); }}>Xem tồn</Button>
          </li>)}
        </ul>
        {(sku || zone) && rows.length > 0 && <Button variant="ghost" onClick={() => onSelect(null)}>Xem tất cả sản phẩm</Button>}
      </Section>
    </div>
    <Section title="Sản phẩm và cơ cấu doanh thu" description={'SKU cùng nguồn sổ bán · toàn kỳ '+fullWindow}><ProductComposition command={command} context={context} onSelect={onSelect}/></Section>
    {onEvidence && <Button variant="ghost" onClick={() => onEvidence(scopedEvidence(context, 'Sổ biên lai mô phỏng', command.definitions.sales, command.kpis))}>Xem nguồn doanh thu</Button>}
  </>;
}

function Stock({ context, command, selected, onSelect, onNavigate, onEvidence }: SimProps) {
  const [sort, setSort] = useState('stock');
  const sku = selectedId(selected, 'sku');
  const [expandedSku, setExpandedSku] = useState(sku);
  useEffect(() => { setExpandedSku(sku); }, [sku]);
  const zone = selectedId(selected, 'zone');
  const rows = [...command.products].filter(row => !zone || row.zoneId === zone).sort((a, b) =>
    sort === 'stock' ? a.endingStock - b.endingStock : b.unitsSold - a.unitsSold);
  const zero = command.products.filter(row => row.endingStock === 0).length;
  const labels = new Map(command.zones.map(row => [row.zoneId, row.label]));
  return <>
  <div className="business-split business-inventory">
    <Section title="Tồn kho theo sản phẩm" description="Sắp xếp theo số còn lại hoặc lượng đã bán trong cửa sổ mô phỏng."
      action={<label className="business-control">Sắp xếp<select value={sort} onChange={event => setSort(event.currentTarget.value)}>
        <option value="stock">Tồn thấp trước</option><option value="sold">Bán nhiều trước</option>
      </select></label>}>
      {rows.length === 0 && <Empty title="Vùng này chưa có sản phẩm" description="Xóa vùng đã chọn để xem tất cả SKU." action={<Button onClick={() => onSelect(null)}>Xóa lựa chọn</Button>}/>}
      <ul className="business-list business-stock-list">
        {rows.map(product => {
          const depleted = product.endingStock === 0;
          const low = product.endingStock > 0 && product.endingStock <= reviewStockLimit;
          return <li key={product.sku} className={sku === product.sku ? 'business-stock-row is-selected' : 'business-stock-row'}>
          <span className="business-sku-icon"><Package size={21} aria-hidden="true"/></span>
          <div className="business-product-name">
            <strong>{product.name}</strong><small>{product.sku} · {labels.get(product.zoneId) ?? product.zoneId}</small>
          </div>
          <div className="business-stock-quantity"><strong>{number(product.endingStock)}</strong><small>đơn vị còn</small></div>
          <Status tone={depleted ? 'danger' : low ? 'warning' : 'neutral'}>
            {depleted ? 'Hết hàng' : low ? 'Còn ít (≤2)' : 'Còn hàng'}
          </Status>
          <div className="business-stock-actions">
            <Button variant="secondary" onClick={() => { onSelect(select(product.sku, 'sku')); onNavigate('what-if-inventory'); }}>
              Thử lịch nhập <ArrowRight aria-hidden="true" size={15}/>
            </Button>
          </div>
          <details className="business-stock-details" open={expandedSku === product.sku}>
            <summary onClick={event => {
              event.preventDefault();
              const opening = expandedSku !== product.sku;
              setExpandedSku(opening ? product.sku : undefined);
              onSelect(opening ? select(product.sku, 'sku') : null);
            }}>Chi tiết sản phẩm</summary>
            <dl className="business-facts">
              <div><dt>Đã bán</dt><dd>{number(product.unitsSold)} đơn vị</dd></div>
              <div><dt>Doanh thu</dt><dd>{money(product.revenueMinor, command.currency)}</dd></div>
            </dl>
            <div className="business-actions">
              <Button variant="ghost" onClick={() => onEvidence({
                ...scopedEvidence(context, product.name, command.definitions.endingStock, product),
                facts: [{ label: 'SKU', value: product.sku }, { label: 'Tồn cuối', value: number(product.endingStock) + ' đơn vị' }],
              })}>Xem bằng chứng</Button>
            </div>
          </details>
          </li>;
        })}
      </ul>
    </Section>
    <Section title="Tình trạng cuối cửa sổ" description="Số tồn cuối lấy từ sổ kiểm kê mô phỏng.">
      <div className="business-inventory-summary">
        <Stat label="Sản phẩm hết hàng" value={number(zero)} note={number(command.products.length) + ' SKU trong cửa hàng'}/>
        <p className="business-note">Nhãn “Còn ít” đánh dấu SKU còn 1–{reviewStockLimit} đơn vị để dễ rà soát. Quyết định nhập hàng cần đối chiếu sổ tồn và lịch giao.</p>
        <LinkButton onClick={() => onNavigate('what-if-inventory')}>Mở phương án nhập hàng</LinkButton>
      </div>
    </Section>
  </div>
  <StockHistory context={context} products={command.products} selectedSku={sku}
    onSelect={next => onSelect(select(next, 'sku'))} onEvidence={onEvidence}/>
  </>;
}

function StockHistory({ context, products, selectedSku, onSelect, onEvidence }: {
  context: StoreContext; products: StoreCommand['products']; selectedSku?: string;
  onSelect: (sku: string) => void; onEvidence: Props['onEvidence'];
}) {
  const product = products.find(row => row.sku === selectedSku) ?? products[0];
  const snapshot = useQuery({
    queryKey: ['business', 'inventory-history', context.scope, product?.sku],
    queryFn: ({ signal }) => api.scenario({ kind: 'inventory', sku: product?.sku, delayDays: 0 }, signal),
    enabled: Boolean(product),
  });
  if (!product) return null;
  const report = snapshot.data;
  const matches = report && report.sku === product.sku && report.zoneId === product.zoneId && sameStoreScope(context.scope, report.scope);
  const forecast = matches && report.status === 'AVAILABLE' ? report : undefined;
  return <Section title="Lịch sử bán và lịch nhận theo SKU" description="Nhật ký bán theo ngày mô phỏng, tách khỏi cửa sổ quan sát 4 phút."
    action={<label className="business-control">Sản phẩm theo dõi
      <select value={product.sku} onChange={event => onSelect(event.currentTarget.value)}>
        {products.map(row => <option key={row.sku} value={row.sku}>{row.name} · {row.sku}</option>)}
      </select>
    </label>}>
    {snapshot.isPending && <p role="status">Đang tải lịch sử theo SKU…</p>}
    {snapshot.isError && <Empty title="Chưa tải được lịch sử theo SKU"
      action={<Button onClick={() => snapshot.refetch()}>Thử lại</Button>}/>}
    {report && !matches && <Empty title="Lịch sử chưa khớp nguồn cửa hàng" description="Kiểm tra SKU, vị trí hàng và phạm vi dữ liệu."/>}
    {matches && report.status === 'UNAVAILABLE' && <Empty title="Chưa đủ dữ liệu ước tính" description={report.reason}/>}
    {forecast && <div className="business-stock-history">
      <div>
        <h3>Số đơn vị đã bán theo ngày</h3>
        <Chart type="bar" unit="đơn vị" labels={forecast.evidence.history.map(row => row.date)}
          series={[{ name: 'Đã bán', data: forecast.evidence.history.map(row => row.soldUnits), color: visualPalette.inventory }]}/>
      </div>
      <div>
        <h3>Giả định và chuyến đang về</h3>
        <dl className="business-facts">
          <div><dt>Lượng bán bình quân 3 ngày gần nhất</dt><dd>{number(forecast.forecast.dailyUnits)} đơn vị/ngày</dd></div>
          <div><dt>Lịch nhận đã khai báo</dt><dd>{forecast.evidence.shipment.etaDate} · {number(forecast.evidence.shipment.units)} đơn vị</dd></div>
        </dl>
        <p className="business-note">Lượng bán mô phỏng làm cơ sở giả định nhu cầu trong kịch bản nhập hàng.</p>
        <details>
          <summary>Kiểm tra sai số dự báo theo ngày</summary>
          <dl className="business-facts">
            <div><dt>Số ngày được kiểm tra</dt><dd>{number(forecast.forecast.backtest.evaluatedDays)}</dd></div>
            <div><dt>Sai lệch tuyệt đối trung bình (MAE)</dt><dd>{forecast.forecast.backtest.maeUnits === null ? 'Chưa tính' : number(forecast.forecast.backtest.maeUnits) + ' đơn vị'}</dd></div>
            <div><dt>Sai số theo tổng lượng bán (WAPE)</dt><dd>{forecast.forecast.backtest.wape === null ? 'Chưa tính' : percent(forecast.forecast.backtest.wape)}</dd></div>
          </dl>
          <p className="business-note">Mỗi lần kiểm tra dự báo một ngày bằng dữ liệu trước ngày đó.</p>
        </details>
        <Button variant="ghost" onClick={() => onEvidence({
          ...scopedEvidence(context, 'Lịch sử bán · ' + product.name, 'Sổ bán theo ngày và lịch nhận trong mô hình nhập hàng.', forecast),
          facts: [{ label: 'SKU', value: product.sku }, { label: 'Ngày có dữ liệu đủ điều kiện', value: number(forecast.forecast.eligibleHistoryDays) },
            { label: 'Ngày nhận dự kiến', value: forecast.evidence.shipment.etaDate }],
        })}>Xem nguồn lịch sử</Button>
      </div>
    </div>}
  </Section>;
}

function Operations({ command, context, onNavigate, onEvidence }: SimProps) {
  const checkout = useQuery({ queryKey: ['business', 'checkout'], queryFn: ({ signal }) => api.checkout(undefined, signal) });
  const evidence = checkout.data && sameStoreScope(context.scope, checkout.data.scope) ? checkout.data : undefined;
  const total = command.kpis.checkoutArrivals;
  return <>
    <StatRow>
      <Stat label="Lượt đến điểm bàn giao" value={number(total)} note="Nguồn hành trình mô phỏng"/>
      <Stat label="Hoàn tất trong kịch bản một quầy" value={evidence ? number(evidence.baseline.metrics.completedCount) : '—'}
        note={evidence ? number(evidence.assumptions.serviceSeconds) + ' giây phục vụ mỗi lượt' : 'Đối chứng quầy mô phỏng'}/>
      <Stat label="Còn chờ ở cuối cửa sổ" value={evidence ? number(evidence.baseline.metrics.waitingAtHorizon) : '—'} note="Đối chứng một quầy"/>
    </StatRow>
    <Section title="Lượt đến quầy theo thời gian" description="Lượt bàn giao được ghi khi hành trình đến quầy.">
      {checkout.isError && <p role="alert">Chưa tải được đối chứng quầy. <Button variant="ghost" onClick={() => checkout.refetch()}>Thử lại</Button></p>}
      <Chart type="bar" labels={command.trends.bins.map(bin => bin.startSeconds + '–' + bin.endSeconds + ' s')}
        series={[{ name: 'Lượt đến quầy', data: command.trends.bins.map(bin => bin.checkoutArrivals), color: visualPalette.operations }]} unit="lượt"/>
      <div className="business-actions">
        <LinkButton onClick={() => onNavigate('what-if-checkout')}>So sánh số quầy mở</LinkButton>
        {evidence && <Button variant="ghost" onClick={() => onEvidence({
          ...scopedEvidence(context, 'Đối chứng hàng đợi', 'Mô phỏng thứ tự đến trước phục vụ trước trên cùng nguồn lượt đến.', evidence),
          facts: [{ label: 'Thời gian phục vụ giả định', value: number(evidence.assumptions.serviceSeconds) + ' giây/lượt' },
            { label: 'Lượt đến', value: number(evidence.arrivals.total) },
            { label: 'Còn chờ ở đối chứng', value: number(evidence.baseline.metrics.waitingAtHorizon) }],
        })}>Xem giả định quầy</Button>}
      </div>
    </Section>
  </>;
}

function Recommendations({ context, onEvidence, onNavigate, onSelect }: SimProps) {
  const lowestStock = [...context.metrics.skuRows].sort((a, b) => a.endingStock - b.endingStock)[0];
  const checkoutZone = context.layout.zones.find(zone => zone.kind === 'checkout');
  const actions: Record<string, { description: string; label: string; route: string; selection: Selection }> = {
    'review-stock': {
      description: 'Đối chiếu số đếm thực tế, xác nhận lịch giao và so sánh lịch nhận hàng.',
      label: 'Thử lịch nhận', route: 'what-if-inventory', selection: lowestStock ? select(lowestStock.sku, 'sku') : null,
    },
    'review-zone': {
      description: 'So sánh lượt tiếp xúc, thời gian dừng và quãng đường trước khi cân nhắc đổi vị trí.',
      label: 'Thử vị trí', route: 'what-if-layout', selection: select(context.layout.promotion.zoneId, 'zone'),
    },
    'review-checkout': {
      description: 'So sánh số quầy trên cùng lượt đến và giả định phục vụ.',
      label: 'Thử số quầy', route: 'what-if-checkout', selection: checkoutZone ? select(checkoutZone.id, 'zone') : null,
    },
  };
  return <Section title="Đề xuất cần kiểm tra" description="Các đề xuất dựa trên dữ liệu mô phỏng và cần người quản lý kiểm chứng.">
    <div className="business-recommendations">
      {context.recommendations.map(item => {
        const action = actions[item.id];
        const description = action?.description ?? item.action;
        return <article className="business-recommendation" key={item.id}>
        <h3>{item.title}</h3>
        <p className="business-evidence-line">{item.evidence}</p>
        <dl className="business-facts">
          <div><dt>Việc nên xem xét</dt><dd>{description}</dd></div>
          <div><dt>Điều cần cân nhắc</dt><dd>{item.tradeOff}</dd></div>
          <div><dt>Cách kiểm chứng</dt><dd>{item.verification}</dd></div>
        </dl>
        <div className="business-actions">
          <Button variant="secondary" onClick={() => onEvidence({
            ...scopedEvidence(context, item.title, item.evidence, item),
            facts: [{ label: 'Việc nên xem xét', value: description }, { label: 'Điều cần cân nhắc', value: item.tradeOff },
              { label: 'Cách kiểm chứng', value: item.verification }],
          })}>Mở bằng chứng</Button>
          {action?.selection && <LinkButton onClick={() => { onSelect(action.selection); onNavigate(action.route); }}>{action.label}</LinkButton>}
        </div>
        </article>;
      })}
    </div>
  </Section>;
}

type RegistrationResult = {
  status: 'CONFIGURED' | 'INVALID';
  issues: string[];
  readiness?: { status: string; gaps: string[] };
};
const validatorUrl = '/store/store_camera_registration.mjs';
const registrationLabels: Record<string, string> = {
  CONFIG_SCHEMA_VERSION: 'Dùng phiên bản 1 của cấu hình đăng ký camera.',
  CONFIG_SCOPE: 'Kiểm tra mã tổ chức, cửa hàng, tầng, phiên bản, hệ tọa độ và đồng hồ của hồ sơ.',
  FLOOR_GEOMETRY: 'Kiểm tra polygon mặt bằng và đơn vị mét.',
  ZONE_GEOMETRY: 'Kiểm tra mã và ranh giới của các vùng. Tất cả vùng phải nằm trong mặt bằng.',
  CAMERA_REGISTRY: 'Hồ sơ cần từ 1 đến 32 camera có mã riêng.',
};

function Setup() {
  const pilot = useQuery({ queryKey: ['sources', 'pilot'], queryFn: ({ signal }) => api.pilot(signal) });
  const [manifest, setManifest] = useState('');
  const [result, setResult] = useState<RegistrationResult>();
  const [validationError, setValidationError] = useState('');
  const [checking, setChecking] = useState(false);
  async function validate() {
    setResult(undefined);
    setValidationError('');
    let config: unknown;
    try {
      config = JSON.parse(manifest);
    } catch {
      setValidationError('JSON chưa hợp lệ. Kiểm tra cú pháp và thử lại.');
      return;
    }
    setChecking(true);
    try {
      const { validateStoreCameraConfig } = await import(/* @vite-ignore */ validatorUrl) as {
        validateStoreCameraConfig: (input: unknown) => RegistrationResult;
      };
      setResult(validateStoreCameraConfig(config));
    } catch {
      setValidationError('Chưa kiểm tra được cấu hình. Tải lại trang rồi thử lại.');
    } finally {
      setChecking(false);
    }
  }
  return <div className="business-split business-setup">
    <Section title="Hồ sơ triển khai cửa hàng" description="Chuẩn bị dữ liệu đúng cửa hàng, đúng mặt bằng và đúng kỳ trước khi đưa vào sử dụng.">
      <div className="business-section-body">
      {pilot.isPending && <p role="status">Đang tải yêu cầu triển khai…</p>}
      {pilot.isError && <Empty title="Chưa tải được yêu cầu triển khai" action={<Button onClick={() => pilot.refetch()}>Thử lại</Button>}/>}
      {pilot.data && <>
        <Status tone="warning">Chưa kết nối cửa hàng</Status>
        <ol className="business-checklist">{pilot.data.items.map(item => <li key={item.id}><strong>{item.label}</strong><p>{item.requirement}</p></li>)}</ol>
      </>}
      </div>
    </Section>
    <Section title="Kiểm tra cấu hình camera" description="Dùng cấu hình JSON đăng ký camera và mặt bằng. SmartStore kiểm tra metadata ngay trên trình duyệt.">
      <div className="business-section-body">
      <form onSubmit={event => { event.preventDefault(); void validate(); }} className="business-form">
        <label htmlFor="camera-manifest">Cấu hình camera JSON</label>
        <textarea id="camera-manifest" value={manifest} onChange={event => { setManifest(event.currentTarget.value); setResult(undefined); setValidationError(''); }}
          spellCheck={false} maxLength={262144} rows={8} disabled={checking} placeholder='{ "schemaVersion": 1, "scope": { ... } }'/>
        <Button variant="primary" type="submit" disabled={checking || !manifest.trim()}><FileCheck2 aria-hidden="true" size={16}/> {checking ? 'Đang kiểm tra…' : 'Kiểm tra cấu hình'}</Button>
      </form>
      {validationError && <p role="alert" className="business-error">{validationError}</p>}
      {result && <div className="business-validation" role="status">
        <Status tone={result.status === 'INVALID' || result.readiness?.status === 'BLOCKED' ? 'warning' : 'neutral'}>
          {result.status === 'INVALID' ? 'Cấu hình chưa hợp lệ' : result.readiness?.status === 'BLOCKED' ? 'Hồ sơ triển khai còn thiếu' :
            result.readiness?.status === 'SIMULATION_ONLY' ? 'Cấu hình mô phỏng hợp lệ' : 'Cần thẩm định bằng chứng'}
        </Status>
        {result.issues.length > 0 && <ul>{result.issues.map(issue => <li key={issue}>{registrationLabels[issue] ??
          (/^CAMERA_\d+_SOURCE_OR_CALIBRATION$/u.test(issue) ? 'Kiểm tra tệp nguồn và hiệu chuẩn của camera tương ứng.' : issue)}</li>)}</ul>}
        {(result.issues.length > 0 || result.readiness?.gaps.length) ? <details>
          <summary>Xem mã lỗi và hồ sơ thiếu</summary>
          <ul>{[...result.issues, ...(result.readiness?.gaps ?? [])].map(issue => <li key={issue}><code>{issue}</code></li>)}</ul>
        </details> : null}
        <p className="business-note">Cần kiểm chứng độ chính xác và đồng bộ vật lý tại cửa hàng trước khi ghi nhận kết quả thực tế.</p>
      </div>}
      </div>
    </Section>
  </div>;
}

function Research({ onEvidence, onNavigate, onResearchDatasetChange }: Pick<Props, 'onEvidence' | 'onNavigate' | 'onResearchDatasetChange'>) {
  const research = useQuery({ queryKey: ['sources', 'research'], queryFn: ({ signal }) => api.research(signal) });
  if (research.isPending) return <p role="status">Đang tải nguồn nghiên cứu…</p>;
  if (research.isError) return <Empty title="Chưa tải được nguồn nghiên cứu" action={<Button onClick={() => research.refetch()}>Thử lại</Button>}/>;
  const { site03, scene041, citic } = research.data;
  return <div className="business-split business-research">
    <Section title={site03.label} description="Nguồn video thực đã xử lý riêng tư, dùng để đọc bằng chứng nghiên cứu theo camera."
      action={<Status tone={site03.status === 'AVAILABLE' ? 'success' : 'neutral'}>{site03.status === 'AVAILABLE' ? 'Có bằng chứng' : 'Chưa có dữ liệu'}</Status>}>
      <dl className="business-facts">
        <div><dt>Nguồn</dt><dd>Perceive · Site03 · phiên 007</dd></div>
        <div><dt>Mặt bằng cùng địa điểm</dt><dd>Không có CAD Site03</dd></div>
        <div><dt>Đồng bộ vật lý</dt><dd>Chưa xác minh</dd></div>
      </dl>
      {site03.status === 'AVAILABLE' && <div className="business-actions">
        <a className="business-link" href={site03.replayUrl}>Mở bản phát lại <ArrowRight size={16} aria-hidden="true"/></a>
        <a className="business-link" href={site03.dashboardUrl}>Xem bảng nghiên cứu <ArrowRight size={16} aria-hidden="true"/></a>
      </div>}
    </Section>
    <Section title="CITIC · Capture 3" description="Bản ghi thực tại sảnh HA của trung tâm nghiên cứu, cùng mặt bằng do nhà phát hành cung cấp."
      action={<Status tone={citic?.status==='AVAILABLE'?'success':'neutral'}>{citic?.status==='AVAILABLE'?'Có bằng chứng':'Chưa có dữ liệu'}</Status>}>
      <dl className="business-facts">
        <div><dt>Phạm vi</dt><dd>Nghiên cứu phi bán lẻ</dd></div>
        <div><dt>Camera</dt><dd>HallSeg, HallWide</dd></div>
        <div><dt>Đồng bộ vật lý</dt><dd>Chưa xác minh</dd></div>
        <div><dt>Giấy phép</dt><dd>CC BY-NC-SA 4.0</dd></div>
      </dl>
      <Button onClick={()=>{onResearchDatasetChange?.('citic');onNavigate('twin');}}>Mở mặt bằng CITIC <ArrowRight size={16}/></Button>
    </Section>
    <Section title={scene041.label} description="Tập cảnh tổng hợp của NVIDIA PhysicalAI SmartSpaces dùng đánh giá phát hiện trên ảnh."
      action={<Status tone={scene041.status === 'AVAILABLE' ? 'success' : 'neutral'}>{scene041.status === 'AVAILABLE' ? 'Có kết quả đã lưu' : 'Chưa có kết quả'}</Status>}>
      {scene041.status === 'AVAILABLE' && <>
        <dl className="business-facts">
          <div><dt>AP50</dt><dd>{percent(scene041.metrics.ap50)}</dd></div>
          <div><dt>AP50–95</dt><dd>{percent(scene041.metrics.ap50_95)}</dd></div>
          <div><dt>Khung có nhãn / Tổng khung</dt><dd>{number(scene041.metrics.annotatedFrames)} / {number(scene041.metrics.totalFrames)}</dd></div>
        </dl>
        {onEvidence && <Button variant="secondary" onClick={() => onEvidence({ title: scene041.label, source: 'NVIDIA PhysicalAI SmartSpaces',
          classification: 'synthetic', summary: 'Đánh giá bbox trên ảnh, theo chính sách cắt bbox ở biên ảnh (B_IMAGE_CLIPPED).',
          facts: [{ label: 'Precision', value: percent(scene041.metrics.precision) }, { label: 'Recall', value: percent(scene041.metrics.recall) },
            { label: 'F1', value: percent(scene041.metrics.f1) }], raw: scene041 })}>Mở chi tiết đánh giá</Button>}
      </>}
    </Section>
  </div>;
}

function Quality({ mode, context, onNavigate, onEvidence, onResearchDatasetChange }: Pick<Props, 'mode' | 'context' | 'onNavigate' | 'onEvidence' | 'onResearchDatasetChange'>) {
  if (mode === 'RESEARCH') return <Research onEvidence={onEvidence} onNavigate={onNavigate} onResearchDatasetChange={onResearchDatasetChange}/>;
  if (mode === 'RETAIL_PILOT') return <Setup/>;
  if (!context) return <Empty title="Chưa tải được chất lượng dữ liệu" description="Mở lại tổng quan để kiểm tra nguồn cửa hàng." action={<Button onClick={() => onNavigate('overview')}>Về tổng quan</Button>}/>;
  return <div className="business-split">
    <Section title="Phạm vi sử dụng dữ liệu" description="Dữ liệu phục vụ xem và thử phương án trong cửa hàng mô phỏng.">
      <dl className="business-facts">
        <div><dt>Cửa hàng thật</dt><dd><Status tone="warning">Chưa kết nối</Status></dd></div>
        <div><dt>Đồng bộ vật lý</dt><dd><Status tone="neutral">Chưa xác minh</Status></dd></div>
        <div><dt>Chỉ số kinh doanh thực tế</dt><dd><Status tone="neutral">Chưa đánh giá</Status></dd></div>
      </dl>
      <LinkButton onClick={() => onNavigate('setup')}>Xem yêu cầu triển khai</LinkButton>
    </Section>
    <Section title="Nguồn và giới hạn" description="Kiểm tra nguồn để hiểu mỗi chỉ số phản ánh điều gì.">
      <ul className="business-source-list">{context.sources.map(source => <li key={source.label}><strong>{source.label}</strong><p>{source.description}</p></li>)}</ul>
      <details className="business-quality-limits"><summary>Giới hạn đo lường</summary><ul>{context.limitedBy.map(limit => <li key={limit}>{limit}</li>)}</ul></details>
    </Section>
  </div>;
}

export function BusinessWorkspace(props: Props) {
  const { route, mode, context, command, onEvidence, onNavigate } = props;
  let content: ReactNode;
  if (route === 'setup') content = <Setup/>;
  else if (route === 'research') content = <Research {...props}/>;
  else if (route === 'quality') content = <Quality mode={mode} context={context} onNavigate={onNavigate} onEvidence={onEvidence} onResearchDatasetChange={props.onResearchDatasetChange}/>;
  else if (mode === 'RESEARCH') content = <Research {...props}/>;
  else if (mode === 'RETAIL_PILOT') content = <Setup/>;
  else if (!context || !command || !sameStoreScope(context.scope, command.scope)) {
    content = <Empty title="Chưa có dữ liệu nghiệp vụ cùng cửa hàng" description="Kiểm tra lại trạng thái của nguồn dữ liệu đang chọn."
      action={<Button onClick={() => onNavigate('overview')}>Về tổng quan</Button>}/>;
  } else {
    const sim = { ...props, context, command };
    if (route === 'customers') content = <Customers {...sim}/>;
    else if (route === 'sales') content = <Sales {...sim}/>;
    else if (route === 'inventory') content = <Stock {...sim}/>;
    else if (route === 'operations') content = <Operations {...sim}/>;
    else if (route === 'recommendations') content = <Recommendations {...sim}/>;
  }
  return <div className="business-workspace">{content}</div>;
}

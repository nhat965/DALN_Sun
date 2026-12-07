import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SourceMode } from '../types-ui';
import { Button, Empty, ErrorState, Loading, Section, Status, money, number } from '../ui/primitives';
import { BehaviorMap, type BehaviorMapProps } from './BehaviorMap';
import type { AnalyticsContext } from '../workspaceContext';
import './retail-workspace.css';

type RetailSelection = AnalyticsContext;

type Score = { mae: number | null; wape: number | null; bias: number | null; n: number };
type Forecast = {
  status: string;
  reason?: string;
  cutoff?: { date: string; timeZone: string };
  historyPeriod?: { start: string | null; end: string | null };
  horizonDays?: number;
  predictedDailyUnits?: number | null;
  forecastTotalUnits?: number | null;
  evaluation?: { movingAverage: Score; lastValue: Score };
  replenishment?: {
    onHandUnits: number; scheduledInbound: { etaDate: string; units: number };
    shortfallUnits: number | null; eligibleInboundUnits: number; shortfallBeforeEtaUnits: number | null;
    assumptions: { leadTimeDays: number };
  };
};
type Sku = {
  sku: string; name: string; units: number; revenueMinor: number;
  placement: { zoneId: string | null; shelfIds: string[]; status: string; shelfAttribution: string };
  shelves: { id: string; name: string }[];
  inventory: { onHandUnits: number; openingUnits: number; receivedUnits: number; soldUnits: number; status: string } | null;
  forecast: Forecast;
};
type Zone = { id: string; label: string; validSamples: number; dwellSeconds: number; skus: string[];
  associatedSkuSalesMinor: number | null };
type RetailReport = {
  schemaVersion: number; mode: string; status: 'AVAILABLE'; provenance: 'synthetic';
  layout: RetailSelection['layout'];
  scope: { storeId: string; floorId: string; start: number; end: number; clockId: string; fixtureRevision: string;
    placementRevision: string; coverage: string; layoutRevision: number };
  behaviorScope: { layoutRevision: number };
  compatibility: { status: 'AVAILABLE' | 'INCOMPATIBLE'; mismatches: string[] };
  behavior: { map: BehaviorMapProps['map']; heatmap: BehaviorMapProps['heatmap']; arrivals: number;
    dwellSeconds: number; occupancy: { mean: number | null; peak: number | null }; zones: Zone[] };
  sales: { transactions: number; lineCount: number; units: number; grossRecordedMinor: number; avgRecordedTicketMinor: number | null };
  inventory: { status: string; throughSeconds: number | null; reason?: string };
  catalog: Sku[];
};

const date = (value: string | null) => value === null ? 'chưa có dữ liệu' : value.split('-').reverse().join('/');
const scoreNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });
const scoreValue = (value: number | null) => value === null ? '—' : scoreNumber.format(value);

async function loadReport(selection: Pick<RetailSelection, 'start' | 'end' | 'layout' | 'revision'>, signal: AbortSignal): Promise<RetailReport> {
  const { start, end, layout, revision } = selection;
  const filters = new URLSearchParams({ mode: 'SIMULATION', start: String(start), end: String(end), layout });
  if (layout === 'saved' && revision !== undefined) filters.set('revision', String(revision));
  const response = await fetch('/store/retail-context.json?' + filters, { signal });
  const report = await response.json();
  if (!response.ok || report.status !== 'AVAILABLE') throw new Error(report.message || 'Chưa có dữ liệu nghiệp vụ đủ điều kiện.');
  if (report.schemaVersion !== 1 || report.mode !== 'SIMULATION' || report.provenance !== 'synthetic' ||
      report.scope?.start !== start || report.scope?.end !== end || report.layout !== layout ||
      (revision !== undefined && report.behaviorScope?.layoutRevision !== revision)) {
    throw new Error('Phản hồi ngoài phạm vi đã chọn.');
  }
  return report;
}

type Props = {
  mode: SourceMode;
  selection: RetailSelection;
  onChange: (value: RetailSelection) => void;
  onNavigate: (route: string) => void;
  onOpenInventory: (sku: string) => void;
  onOpenReplenishment: (sku: string) => void;
};

export function RetailWorkspace({ mode, ...props }: Props) {
  if (mode === 'RESEARCH') return <Empty title="Nguồn nghiên cứu chưa có dữ liệu bán hàng cùng địa điểm"
    description="Phân tích hiện diện và bằng chứng camera của CITIC vẫn khả dụng trong phạm vi nghiên cứu."
    action={<Button onClick={() => props.onNavigate('behavior')}>Mở phân tích hiện diện</Button>}/>;
  if (mode === 'RETAIL_PILOT') return <Empty title="Cửa hàng pilot chưa kết nối"
    description="Cần mặt bằng, POS và sổ tồn cùng cửa hàng trước khi tổng hợp."
    action={<Button onClick={() => props.onNavigate('setup')}>Xem yêu cầu kết nối</Button>}/>;
  return <SimulationRetail {...props}/>;
}

function SimulationRetail({ selection, onChange, onNavigate, onOpenInventory, onOpenReplenishment }: Omit<Props, 'mode'>) {
  const [start, setStart] = useState(String(selection.start));
  const [end, setEnd] = useState(String(selection.end));
  const { layout, zone, sku, revision } = selection;
  const window = { start: selection.start, end: selection.end, layout, revision };
  const query = useQuery({
    queryKey: ['retail-context', window],
    queryFn: ({ signal }) => loadReport(window, signal),
    retry: false,
    refetchOnMount: 'always',
  });
  const report = layout === 'saved' && query.isFetching ? undefined : query.data;
  useEffect(() => {
    if (layout === 'saved' && revision === undefined && report && !query.isError) {
      onChange({ ...selection, revision: report.behaviorScope.layoutRevision });
    }
  }, [layout, revision, report, query.isError, onChange, selection]);
  const validWindow = /^\d+$/.test(start) && /^\d+$/.test(end) && Number(start) < Number(end) && Number(end) <= 240;
  const selectedZone = report?.behavior.zones.find(item => item.id === zone);
  const selectedSku = report?.catalog.find(item => item.sku === sku);
  const active = selectedSku ?? report?.catalog.find(item => selectedZone?.skus.includes(item.sku)) ?? (selectedZone ? undefined : report?.catalog[0]);
  const selectZone = (id: string) => onChange({ ...selection, zone: id, sku: '' });

  return <div className="retail-workspace">
    <Section title="Cửa hàng mô phỏng" description="Giây mô phỏng · gồm mốc bắt đầu và dừng trước mốc kết thúc."
      action={<Status tone="warning">Dữ liệu mô phỏng</Status>}>
      <form className="behavior-filters retail-filters" onSubmit={event => {
        event.preventDefault();
        if (validWindow) onChange({ ...selection, start: Number(start), end: Number(end) });
      }}>
        <label>Bố trí phân tích<select aria-label="Bố trí phân tích" value={layout} onChange={event => onChange({ ...selection,
          layout: event.currentTarget.value as RetailSelection['layout'], revision: undefined, zone: '', sku: '' })}>
          <option value="fixture">Mặt bằng mẫu</option><option value="saved">Bản cấu hình mới nhất</option>
        </select></label>
        <label>Bắt đầu (s)<input type="number" min={0} max={239} value={start} onChange={event => setStart(event.currentTarget.value)}/></label>
        <label>Đến trước (s)<input type="number" min={1} max={240} value={end} onChange={event => setEnd(event.currentTarget.value)}/></label>
        <Button type="submit" variant="primary" disabled={!validWindow}>Áp dụng cửa sổ</Button>
        {layout === 'saved' && <Button type="button" onClick={() => {
          if (revision === undefined) void query.refetch();
          else onChange({ ...selection, revision: undefined });
        }}>Tải lại bố trí</Button>}
      </form>
      {!validWindow && <p className="retail-alert" role="status">Nhập hai mốc nguyên từ 0 đến 240. Mốc kết thúc phải lớn hơn mốc bắt đầu.</p>}
      {query.isError && <ErrorState error={query.error} onRetry={() => void query.refetch()}/>}
    </Section>
    {!report && !query.isError && <Loading label="Đang tổng hợp dữ liệu bán hàng và hiện diện…"/>}
    {report && !query.isError && <>
      {((zone && !selectedZone) || (sku && !selectedSku)) && <p className="retail-alert" role="status">
        Khu vực hoặc SKU trong liên kết không có ở phạm vi này. <Button variant="ghost" onClick={() => selectZone('')}>Xóa lựa chọn</Button>
      </p>}
      <Section title="Bán hàng và hiện diện" description={`[${report.scope.start}, ${report.scope.end}) giây · bao phủ toàn bộ cửa sổ đã chọn`}
        action={<Status>Bố trí {report.behaviorScope.layoutRevision}</Status>}>
        {report.compatibility.status === 'INCOMPATIBLE' && <p className="retail-alert" role="status">
          Bố trí {report.behaviorScope.layoutRevision} chưa có vị trí SKU được xác nhận.
          Chỉ số POS và tồn kho thuộc mặt bằng mẫu, bản {report.scope.layoutRevision}.
        </p>}
        <dl className="retail-summary" data-retail-window={report.scope.start + ',' + report.scope.end}>
          <Value label="Tổng tiền ghi trên POS" value={money(report.sales.grossRecordedMinor)}/>
          <Value label="Biên lai" value={number(report.sales.transactions)}/>
          <Value label="Sản phẩm đã bán" value={number(report.sales.units)}/>
          <Value label="Giá trị bình quân biên lai" value={money(report.sales.avgRecordedTicketMinor)}/>
          <Value label="Lượt vào mô phỏng" value={number(report.behavior.arrivals)}/>
          <Value label="Hiện diện trung bình" value={number(report.behavior.occupancy.mean) + ' quỹ đạo/mẫu'}/>
        </dl>
        {report.sales.transactions === 0 && <p>Không có biên lai trong cửa sổ này.</p>}
        <details className="retail-source"><summary>Phạm vi và nguồn chỉ số</summary>
          <p>{report.scope.storeId} / {report.scope.floorId} · {report.scope.clockId} · {report.scope.fixtureRevision}.</p>
          <p>Sổ POS và sổ tồn R12 · vị trí SKU {report.scope.placementRevision} · hành vi SS-04.
            Sổ POS thiếu thông tin về thuế, chiết khấu, hoàn tiền và phân loại sản phẩm.</p>
        </details>
      </Section>
      <Section title="Khu vực và sản phẩm" description="Chọn khu vực trên mặt bằng hoặc dùng danh sách.">
        <div className="retail-inspector">
          <div className="retail-floor">
            <BehaviorMap map={report.behavior.map} heatmap={report.behavior.heatmap} showHeat selectedZone={selectedZone?.id ?? ''} onZone={selectZone}/>
            <small>Màu đậm thể hiện nhiều quỹ đạo·giây quan sát hơn.</small>
          </div>
          <div className="retail-inspector-detail">
            <label>Khu vực<select aria-label="Khu vực" value={selectedZone?.id ?? ''} onChange={event => selectZone(event.currentTarget.value)}>
              <option value="">Toàn cửa hàng</option>
              {report.behavior.zones.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
            </select></label>
            {selectedZone && <dl className="retail-pairs" data-retail-zone={selectedZone.id}>
              <Value label="Thời gian hiện diện quan sát" value={number(selectedZone.dwellSeconds) + ' quỹ đạo·giây'}/>
              <Value label="Tổng tiền POS của SKU đặt tại vùng" value={selectedZone.associatedSkuSalesMinor === null
                ? 'Chưa đủ dữ liệu' : money(selectedZone.associatedSkuSalesMinor)}/>
            </dl>}
            {selectedZone && selectedZone.skus.length === 0 && <p>Chưa có SKU đủ điều kiện gắn với khu vực này.</p>}
            {selectedZone && selectedZone.skus.length > 0 && <p>Vị trí SKU lấy từ mặt bằng mẫu. Sổ POS ghi nhận khoản bán ở cấp cửa hàng.</p>}
            <Button onClick={() => onNavigate('behavior')}>Mở phân tích hiện diện</Button>
          </div>
        </div>
        <div className="retail-catalog" aria-label="Sản phẩm trong sổ POS">
          {report.catalog.map(product => <button type="button" key={product.sku} aria-pressed={active?.sku === product.sku}
            onClick={() => onChange({ ...selection, sku: product.sku })}>
            <span><strong>{product.name}</strong><small>{product.sku}{selectedZone?.skus.includes(product.sku) ? ' · Đặt tại vùng này' : ''}</small></span>
            <span>{money(product.revenueMinor)}<small>{product.units} sản phẩm</small></span>
          </button>)}
        </div>
      </Section>
      {active && <SkuDetail product={active} inventory={report.inventory} onOpenInventory={onOpenInventory}
        onOpenReplenishment={onOpenReplenishment}/>}
    </>}
  </div>;
}

function Value({ label, value }: { label: string; value: string }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

function SkuDetail({ product, inventory, onOpenInventory, onOpenReplenishment }: {
  product: Sku;
  inventory: RetailReport['inventory'];
  onOpenInventory: (sku: string) => void;
  onOpenReplenishment: (sku: string) => void;
}) {
  const { placement, forecast, inventory: stock } = product;
  const { cutoff, historyPeriod, evaluation, replenishment } = forecast;
  const stockLabel = stock?.status === 'STOCKOUT' ? 'Hết hàng' : stock?.status === 'LOW_STOCK' ? 'Tồn thấp' : 'Còn hàng';
  return <Section title={product.name + ' · ' + product.sku} className="retail-sku-detail"
    action={<div className="button-row">
      <Button onClick={() => onOpenInventory(product.sku)}>Mở chi tiết tồn kho</Button>
      {forecast.status === 'AVAILABLE' && <Button variant="primary" onClick={() => onOpenReplenishment(product.sku)}>Thử phương án nhập hàng</Button>}
    </div>}>
    <dl className="retail-pairs" data-retail-sku={product.sku}>
      <Value label="Bán trong cửa sổ đã chọn" value={number(product.units) + ' sản phẩm · ' + money(product.revenueMinor)}/>
      <Value label="Kệ trên mặt bằng mẫu" value={placement.shelfAttribution === 'AVAILABLE' ? (product.shelves[0]?.name ?? placement.shelfIds[0])
        : placement.shelfAttribution === 'AMBIGUOUS' ? 'Có nhiều kệ' : 'Chưa xác nhận'}/>
      {stock && <Value label={`Tồn tại giây ${inventory.throughSeconds}`} value={number(stock.onHandUnits) + ' sản phẩm · ' + stockLabel}/>}
    </dl>
    {stock ? <p>Đầu kỳ {stock.openingUnits} + nhập {stock.receivedUnits} − bán {stock.soldUnits} trong toàn bộ kỳ POS.</p>
      : <p>{inventory.reason || 'Chưa có số dư tồn kho đủ điều kiện.'}</p>}
    <div className="retail-forecast">
      <h3>Dự báo lượng bán</h3>
      {cutoff && historyPeriod && replenishment ? <>
        <p>Bán theo ngày từ {date(historyPeriod.start)} đến {date(historyPeriod.end)} · mốc dự báo {date(cutoff.date)} · {cutoff.timeZone}.
          Dùng số lượng đã bán mô phỏng làm đại diện cho nhu cầu. Kỳ này dùng lịch ngày riêng.</p>
        {forecast.reason && <p role="status">{forecast.reason}</p>}
        <dl className="retail-pairs">
          <Value label={`Trung bình trượt 3 ngày · dự báo ${forecast.horizonDays} ngày`}
            value={forecast.predictedDailyUnits == null ? 'Chưa đủ dữ liệu'
              : `${forecast.predictedDailyUnits} sản phẩm/ngày · ${forecast.forecastTotalUnits} sản phẩm toàn kỳ`}/>
          <Value label="Chuyến hàng theo lịch" value={`${replenishment.scheduledInbound.units} sản phẩm · ${date(replenishment.scheduledInbound.etaDate)}`}/>
          <Value label={`Thiếu ròng trong kỳ ${replenishment.assumptions.leadTimeDays} ngày`}
            value={replenishment.shortfallUnits === null ? 'Chưa đủ dữ liệu'
              : `${replenishment.shortfallUnits} sản phẩm · đã tính ${replenishment.eligibleInboundUnits} sản phẩm nhập đủ điều kiện`}/>
          <Value label="Thiếu trước khi chuyến hàng đến"
            value={replenishment.shortfallBeforeEtaUnits === null ? 'Chưa đủ dữ liệu' : `${replenishment.shortfallBeforeEtaUnits} sản phẩm trong kỳ`}/>
        </dl>
        {evaluation && <details className="retail-source"><summary>Đối chiếu dự báo trên lịch sử mô phỏng</summary>
          <p>{evaluation.movingAverage.n} ngày kiểm định chung, theo thứ tự thời gian.
            MAE và độ lệch tính theo sản phẩm/ngày. WAPE hiển thị theo phần trăm.</p>
          <div className="data-scroll"><table><thead><tr><th>Phương pháp</th><th>MAE</th><th>WAPE</th><th>Độ lệch</th></tr></thead>
            <tbody>{([['Trung bình 3 ngày', evaluation.movingAverage], ['Giá trị ngày trước', evaluation.lastValue]] as const)
              .map(([method, score]) => <tr key={method}><th scope="row">{method}</th><td>{scoreValue(score.mae)}</td>
                <td>{score.wape === null ? '—' : scoreValue(score.wape * 100) + '%'}</td><td>{scoreValue(score.bias)}</td></tr>)}</tbody>
          </table></div>
        </details>}
      </> : <p>{forecast.reason || 'Chưa có lịch bán và lịch nhập đủ điều kiện.'}</p>}
    </div>
  </Section>;
}

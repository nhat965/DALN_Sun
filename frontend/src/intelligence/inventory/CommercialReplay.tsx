import { useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Scale, Wheat } from 'lucide-react';
import { Button, Empty, ErrorState, Loading, Status } from '../../ui/primitives';
import { Filter } from './Catalog';
import { InventoryPlot } from './InventoryPlot';
import { actionLabels, asDate, fmt, type Navigate, type Query } from './contract';
import { commercialRequest, useCommercial, type FlowCatalog, type FlowDetail } from './commercialContract';
import './commercial.css';

const comparisons = {
  HOLD_FOR_REVIEW: 'Chờ xác minh kỳ', NO_OPENING: 'Thiếu tồn đầu vụ', OPENING_UNVERIFIED: 'Tồn đầu chưa xác minh',
  INSUFFICIENT: 'Chưa đủ dữ liệu', EXACT: 'Khớp số công bố', WITHIN_ROUNDING: 'Trong biên làm tròn',
  OUTSIDE_ROUNDING: 'Vượt biên làm tròn',
};
const measures = { InventorySnapshot: 'Tồn cuối', StockReceipt: 'Nhập', Dispatch: 'Xuất' };
const labels: Record<string, string> = {
  AMBER_DURUM: 'Lúa mì cứng', BARLEY: 'Đại mạch', BEANS: 'Đậu hạt', CANARYSEED: 'Hạt hoàng yến',
  CANOLA: 'Cải dầu', CHICK_PEAS: 'Đậu gà', CORN: 'Ngô', FLAXSEED: 'Hạt lanh', LENTILS: 'Đậu lăng',
  MUSTARD_SEED: 'Hạt mù tạt', OATS: 'Yến mạch', PEAS: 'Đậu Hà Lan', RYE: 'Lúa mạch đen',
  SOYBEANS: 'Đậu tương', WHEAT: 'Lúa mì',
};
const signed = (x: number | null) => (x !== null && x > 0 ? '+' : '') + fmt(x);
const weeks = Object.fromEntries(Array.from({ length: 52 }, (_, i) => [i+1, 'Tuần ' + (i+1)]));
const regions = { 'CA-AB': 'Alberta', 'CA-BC': 'British Columbia', 'CA-MB': 'Manitoba', 'CA-SK': 'Saskatchewan' };
const start = { cgRegion: 'CA-MB', cgWeek: '20', cgCommodity: 'WHEAT', cgCombined: '0' };
type Props = { params: Query; navigate: Navigate };
type Report = FlowDetail['data'];

function Evidence({ report }: { report: FlowDetail }) {
  const { state: s, observations, decision, alert, workItem } = report.data;
  const note = s.deferral ?? s.period.deferral ?? s.openingPeriod?.deferral;
  return <section className="iv-panel iv-flows-evidence">
    <details>
      <summary>Đối chiếu dòng gốc và ô trong bảng tuần</summary>
      <p>Hai bản công bố cùng nguồn. Bảng tuần chỉ dùng để kiểm tra, mỗi khối lượng được tính một lần.
        Các số ở kỳ chờ xác minh được giữ nguyên bên dưới và loại khỏi phép đối chiếu.</p>
      {note && <p>Ghi chú hoãn cập nhật · {note.file} · {note.cell} · <code>{note.sha256}</code></p>}
      {observations.map(r => <details key={r.observationId}>
        <summary>Tuần {r.period.week} · {measures[r.kind]} · {fmt(r.quantity)} tấn
          {r.valueStatus !== 'OBSERVED' && ' · Chưa xác minh'}</summary>
        <p>Tệp năm · {r.sourceRecordReference} · {asDate(r.period.csvDay)} · {fmt(r.quantity)} tấn</p>
        <p>Bảng tuần · {r.corroboration.file} · {r.corroboration.cell} · {asDate(r.period.day)} · {fmt(r.corroboration.quantity)} tấn</p>
        <p>Mã tệp năm <code>{r.lineage.fileSha256}</code></p>
        <p>Mã tệp tuần <code>{r.corroboration.sha256}</code></p>
        <p>Mã quan sát <code>{r.checksum}</code></p>
      </details>)}
      <p>Trạng thái <code>{s.checksum}</code></p><p>Chỉ mục <code>{report.index}</code></p>
      <p>Giao thức <code>{s.protocol}</code></p><p>Lịch <code>{s.calendarSha256}</code></p>
      {decision && alert && workItem && <>
        <p>Quyết định <code>{decision.decisionId}</code></p>
        <p>Cảnh báo <code>{alert.alertId}</code></p><p>Công việc <code>{workItem.workItemId}</code></p>
      </>}
    </details>
    <footer>{report.citation} Nghiên cứu phi thương mại. Không phân phối lại tệp bảng tuần.
      <div className="iv-key"><a href={report.source} target="_blank" rel="noreferrer">Nguồn CSV</a>
        <a href={report.licenseUrl} target="_blank" rel="noreferrer">Giấy phép</a>
        <a href={report.archive} target="_blank" rel="noreferrer">Lịch công bố</a>
        <a href={report.termsUrl} target="_blank" rel="noreferrer">Điều kiện sử dụng</a>
      </div>
    </footer>
  </section>;
}

function Comparison({ data }: { data: Report }) {
  const { scenario, state: s } = data;
  if (!scenario) return null;
  return <details className="iv-panel iv-flow-mask">
    <summary>Thử bỏ một nguồn nhập hoặc xuất</summary>
    <div className="iv-bar"><h3>Phần dư thay đổi thế nào?</h3><Status tone="warning">Chỉ mô phỏng</Status></div>
    <p>Giữ nguyên hai số chốt. Biến động tồn là {signed(scenario.deltaOnly)} tấn. Dòng bị bỏ sẽ chuyển sang chưa biết.</p>
    <div className="iv-scroll" tabIndex={0} role="region" aria-label="Thử thiếu nguồn nhập xuất">
      <table><thead><tr><th>Nguồn còn lại</th><th>Luồng ròng (tấn)</th><th>Phần dư (tấn)</th></tr></thead>
        <tbody>{([['Cả hai', s.ledger], ['Chỉ có xuất', scenario.withoutReceipt], ['Chỉ có nhập', scenario.withoutDispatch]] as const)
          .map(([name, row]) => <tr key={name}><th>{name}</th><td>{signed(row.knownNetFlow)}</td>
            <td>{signed(row.unexplainedNetFlow)}</td></tr>)}</tbody></table>
    </div>
    <p>Không thay đổi sổ gốc hoặc tạo đơn. Thử nghiệm dùng đúng khối lượng đã công bố, không lấy mẫu.</p>
    <details><summary>Mã kiểm chứng mô phỏng</summary><p>Quan sát <code>{scenario.observedSnapshotChecksum}</code></p>
      <p>Đầu vào <code>{scenario.inputChecksum}</code></p><p>Kết quả <code>{scenario.outputChecksum}</code></p></details>
  </details>;
}

function Balance({ data, region }: { data: Report; region: string }) {
  const { state: s, decision: job, history, commodity } = data;
  const { ledger: l, period: p } = s;
  return <>
    <div className="iv-flow-mass" aria-label="Khối lượng tính bằng tấn">
      {([['Tồn đầu', l.previousOnHand], ['Nhập', s.knownReceipts], ['Xuất', s.knownDispatch],
        ['Tồn cuối', s.onHand], ['Chưa giải thích', l.unexplainedNetFlow]] as const).map(([label, amount], i) =>
        <div key={label} data-issue={i === 4 && !!job}>
          <span>{label} (tấn)</span><strong>{i === 4 ? signed(amount) : fmt(amount)}</strong>
        </div>)}
    </div>
    <div className="iv-duo">
      <section className="iv-panel">
        <div className="iv-bar"><h2><Wheat size={18}/>{labels[commodity]} · {region}</h2>
          <Status tone={job ? 'warning' : 'neutral'}>{comparisons[s.comparison]}</Status>
        </div>
        <p>Khối lượng theo kỳ công bố. Dấu gạch ngang và khoảng trống trên biểu đồ là số liệu chưa đủ điều kiện.</p>
        <InventoryPlot days={history.map(r => r.day)} unit="Tấn" label={'Nhập, xuất và tồn cuối theo kỳ của ' + labels[commodity]}
          series={[{ name: 'Nhập', color: 'sales', values: history.map(r => r.receipts), bar: true },
            { name: 'Xuất', color: 'inventory', values: history.map(r => r.dispatch), bar: true },
            { name: 'Tồn cuối', color: 'traffic', values: history.map(r => r.closing) }]}/>
        {s.combined && <p>Điểm cuối gộp 11 ngày từ 21/07 đến 31/07. Các cột trước đó tổng hợp theo tuần.</p>}
      </section>
      <section className="iv-panel iv-flow-action" aria-live="polite">
        <h2><Scale size={18}/>{job ? actionLabels[job.action] : 'Đọc kết quả'}</h2>
        {p.csvDay !== p.day && <p className="iv-warning">Tệp năm ghi {asDate(p.csvDay)}, lịch tuần ghi {asDate(p.day)}.</p>}
        {job ? <><p>{job.explanation}</p><p><b>{job.recommendation}</b></p>
          <p>Công việc đang mở · Chưa phân công</p></> :
          <p>{s.comparison === 'NO_OPENING' ? 'Thiếu số chốt trước kỳ đầu. Chưa tính được biến động tồn.' :
            'Không có chênh lệch vượt biên giả định. Sổ vẫn có thể thiếu các luồng khác.'}</p>}
        <div className="iv-pair"><span>Biến động tồn</span><b>{signed(l.observedDelta)} tấn</b></div>
        <div className="iv-pair"><span>Nhập trừ xuất</span><b>{signed(l.knownNetFlow)} tấn</b></div>
        <div className="iv-pair"><span>Phần dư</span><b>{signed(l.unexplainedNetFlow)} tấn</b></div>
        <p>Phần dư bằng biến động tồn trừ luồng ròng. Nếu cả bốn số đều được làm tròn tới {fmt(s.stepTonnes)} tấn gần nhất,
          biên là ±{fmt(s.roundingBound)} tấn. Chưa có chứng từ về luồng khác và điều chỉnh.</p>
        {s.onHand === 0 && <p>Số 0 theo độ phân giải công bố chưa xác nhận kho trống.</p>}
      </section>
    </div>
    <Comparison data={data}/>
  </>;
}

function GroupList({ data, chosen, navigate, onlyReview, filter }: {
  data: FlowCatalog['data']; chosen: string; navigate: Navigate; onlyReview: boolean; filter: (v: boolean) => void
}) {
  const count = data.items.filter(r => r.action).length;
  const items = onlyReview ? data.items.filter(r => r.action) : data.items;
  return <section className="iv-panel">
    <div className="iv-bar"><h2>Các nhóm hàng cùng kỳ</h2>
      <label className="iv-check"><input type="checkbox" checked={onlyReview} onChange={e => filter(e.target.checked)}/>
        Chỉ xem nhóm cần kiểm tra ({count}/{data.items.length})</label></div>
    <p>Chọn tên nhóm để đổi sổ. Tất cả số lượng tính bằng tấn.</p>
    {items.length ? <div className="iv-scroll" tabIndex={0} role="region" aria-label="Nhóm hàng cùng kỳ">
      <table><thead><tr><th>Nhóm hàng</th><th>Nhập</th><th>Xuất</th><th>Tồn cuối</th><th>Phần dư</th><th>Đối chiếu</th></tr></thead>
        <tbody>{items.map(r => <tr key={r.commodity} data-focus={r.commodity === chosen}>
          <th><button className="iv-link" aria-pressed={r.commodity === chosen} onClick={() => {
            navigate({ cgCommodity: r.commodity });
            document.getElementById('iv-flow-heading')?.focus();
          }}>{labels[r.commodity] ?? r.name}</button></th>
          <td>{fmt(r.receipts)}</td><td>{fmt(r.dispatch)}</td><td>{fmt(r.closing)}</td><td>{signed(r.residual)}</td>
          <td>{comparisons[r.comparison]}</td>
        </tr>)}</tbody></table>
    </div> : <Empty title="Chưa có nhóm cần kiểm tra trong kỳ này" action={<Button onClick={() => filter(false)}>Xem tất cả</Button>}/>}
  </section>;
}

function Review({ navigate, input }: Pick<Props, 'navigate'> & { input: ReturnType<typeof commercialRequest.parse> }) {
  const { region, commodity, week, combined } = input;
  const { list, item, detail, mismatch } = useCommercial(input);
  const [onlyReview, filter] = useState(false);
  const data = list.data?.data;
  const move = (cgWeek: string) => navigate({ cgWeek, cgCombined: '0' });
  const reset = () => { filter(false); navigate(start); };
  return <>
    <section className="iv-panel iv-flow-controls">
      <div className="iv-fields">
        <Filter label="Tỉnh" values={data?.regions ?? regions} value={region} onChange={cgRegion => navigate({ cgRegion })}/>
        <Filter label="Nhóm hàng" values={data ? Object.fromEntries(data.items.map(r => [r.commodity, labels[r.commodity] ?? r.name])) : labels}
          value={commodity} onChange={cgCommodity => navigate({ cgCommodity })}/>
        <Filter label="Tuần công bố" values={weeks} value={week} onChange={move}/>
      </div>
      <div className="iv-replay">
        <Button disabled={week === '1'} onClick={() => move(String(Number(week)-1))} aria-label="Tuần trước"><ChevronLeft size={17}/></Button>
        <input aria-label="Tua theo tuần công bố" type="range" min={1} max={52} value={week}
          aria-valuetext={'Tuần ' + week} onChange={e => move(e.target.value)}/>
        <Button disabled={week === '52'} onClick={() => move(String(Number(week)+1))} aria-label="Tuần sau"><ChevronRight size={17}/></Button>
        {data && !list.isError && <span>{asDate(data.period.start)} – {asDate(data.period.stop)} · {data.period.days} ngày</span>}
      </div>
      <div className="iv-key">
        <button className="iv-link" onClick={reset}>Mở ví dụ tuần 20</button>
        <button className="iv-link" onClick={() => move('48')}>Lệch ngày chốt</button>
        <button className="iv-link" onClick={() => move('51')}>Hoãn cập nhật</button>
        <button className="iv-link" onClick={() => move('52')}>Khoảng chồng lấn</button>
      </div>
      {week === '52' && <label className="iv-check"><input type="checkbox" checked={combined === '1'}
        onChange={e => navigate({ cgCombined: e.target.checked ? '1' : '0' })}/>
        Xem riêng kỳ gộp 11 ngày, lấy số chốt tuần 50 làm đầu kỳ</label>}
      {combined === '1' && <p>Đối chiếu bổ sung theo ghi chú hoãn cập nhật tuần 51. Không chia số liệu gộp ra từng tuần.</p>}
    </section>
    {list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()}/> :
    !data ? <Loading label="Đang đọc kỳ công bố…"/> :
    !item ? <Empty title="Nhóm hàng chưa có trong danh mục" action={<Button onClick={reset}>Mở ví dụ ban đầu</Button>}/> :
    detail.isError || mismatch ? <ErrorState error={detail.error ?? new Error('Sổ chi tiết không khớp danh mục cùng kỳ.')} onRetry={() => {
      void list.refetch().then(fresh => { if (fresh.data?.index === list.data?.index) void detail.refetch(); });
    }}/> : !detail.data ? <Loading label="Đang dựng lại sổ nhập xuất…"/> :
    <><p className="iv-note">Đã xác minh bản cuối vụ ngày {asDate(data.knownAt)} · Chỉ nghiên cứu phi thương mại.</p>
      <Balance data={detail.data.data} region={data.regions[data.region]}/>
      <GroupList data={data} chosen={commodity} navigate={navigate} onlyReview={onlyReview} filter={filter}/>
      <Evidence report={detail.data}/></>}
  </>;
}

export default function CommercialReplay({ params, navigate }: Props) {
  // Never automatically arm post-review from a URL, old tab or cached request.
  const [active, setActive] = useState(false);
  const requested = commercialRequest.safeParse({ region: params.cgRegion ?? start.cgRegion,
    commodity: params.cgCommodity ?? start.cgCommodity, week: params.cgWeek ?? start.cgWeek,
    combined: params.cgCombined ?? '0' });
  return <>
    <div className="iv-bar">
      <button className="iv-link" onClick={() => navigate({ tab: 'overview' }, true)}><ArrowLeft size={17}/>Tổng quan cửa hàng</button>
      {active && <Button onClick={() => setActive(false)}>Đóng hậu kiểm</Button>}
    </div>
    <section className="iv-panel iv-flow-intro">
      <div className="iv-bar"><h2 id="iv-flow-heading" tabIndex={-1}>Đối chiếu nhập xuất</h2>
        <Status tone="warning">{active ? 'Hậu kiểm · Cuối vụ' : 'Chỉ dùng cho hậu kiểm'}</Status></div>
      <p>Kho ngũ cốc theo tỉnh tại Canada · Niên vụ 2024–2025. Dữ liệu tổng hợp từ Canadian Grain Commission
        dùng để kiểm tra số dư và luồng hàng, không đại diện cho cửa hàng hay doanh số bán lẻ.</p>
      {!active && <p>Chưa biết tại ngày chốt từng tuần người quản lý có thể thấy những số nào trong bản cuối vụ.
        Chỉ dùng cho nghiên cứu phi thương mại.</p>}
      {!active && requested.success && <Button variant="primary" onClick={() => setActive(true)}>Mở hậu kiểm nhập xuất <ArrowRight size={17}/></Button>}
    </section>
    {!requested.success || !Object.hasOwn(labels, requested.data.commodity) ?
      <Empty title="Tỉnh, nhóm hàng hoặc tuần chưa hợp lệ" action={<Button onClick={() => navigate(start)}>Đặt lại lựa chọn</Button>}/> :
      active && <Review input={requested.data} navigate={navigate}/>}
  </>;
}

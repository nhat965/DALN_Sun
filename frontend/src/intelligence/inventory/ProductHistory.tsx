import { Inspection } from './Inspection';
import { SalesAlignment } from './SalesAlignment';
import { ForecastPanel } from './ForecastPanel';
import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarClock, CircleCheck, ClipboardList, FileSearch, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { InventoryPlot } from './InventoryPlot';
import { Filter, StockLabel } from './Catalog';
import { actionLabels, asDate, detail, fmt, isWeekly, issueLabels, offset, priorities, qualityLabels, statusLabels, span, useInventory,
  type Detail, type Navigate, type Query, type Selection } from './contract';

const flows: Record<string, string> = {
  Sales: 'Bán', ReturnToStock: 'Hoàn nhập kho', TransferIn: 'Chuyển vào', TransferOut: 'Chuyển đi',
  StockAdjustment: 'Điều chỉnh', StockReceipt: 'Nhận hàng', WriteOff: 'Ghi giảm', Waste: 'Huỷ',
};
function HistoryControls({ first, date, last, cadence, navigate, review, ready }: {
  first: string; date: string; last: string; cadence: number; navigate: Navigate; review: boolean; ready: boolean;
}) {
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState('1');
  const at = span(first, date) / cadence;
  const total = span(first, last) / cadence;
  const go = (day: string) => navigate({ date: day, review: undefined });
  useEffect(() => {
    if (!playing || !ready) return;
    if (date === last) { play(false); return; }
    const timer = window.setTimeout(() => go(offset(date, cadence)), 1200 / Number(speed));
    return () => window.clearTimeout(timer);
  }, [date, last, cadence, speed, playing, ready]);
  return <section className="iv-panel">
    <div className="iv-bar">
      <div><h2><CalendarClock size={19}/> Phát lại theo {cadence === 1 ? 'ngày' : 'tuần'}</h2>
        <p>{asDate(first)} – {asDate(last)} · Mốc {asDate(date)}</p></div>
      <label className="iv-check"><input type="checkbox" checked={review} onChange={e => {
        play(false); navigate({ review: e.target.checked ? '1' : undefined });
      }}/> Hậu kiểm kết quả tương lai</label>
    </div>
    <div className="iv-replay">
      <Button aria-label="Lùi một kỳ" disabled={date <= first} onClick={() => { play(false); go(offset(date, -cadence)); }}><SkipBack size={16}/></Button>
      <Button variant="primary" disabled={!total} aria-label={playing ? 'Tạm dừng' : 'Phát lại'} onClick={() => {
        if (!playing && date === last) go(first);
        if (review && date !== last) go(date);
        play(!playing);
      }}>{playing ? <Pause size={16}/> : <Play size={16}/>}</Button>
      <Button aria-label="Tiến một kỳ" disabled={date >= last} onClick={() => { play(false); go(offset(date, cadence)); }}><SkipForward size={16}/></Button>
      <input type="range" aria-label="Đến kỳ" aria-valuetext={asDate(date)} min={0} max={total} value={at}
        onChange={e => { play(false); go(offset(first, Number(e.target.value) * cadence)); }}/>
      <Filter label="Tốc độ" value={speed} values={{ '0.5': '0,5×', '1': '1×', '2': '2×', '4': '4×' }} onChange={setSpeed}/>
    </div>
    <p className="iv-note">{review ? 'Hậu kiểm đang bật. Kết quả sau mốc được tách khỏi dự báo và quyết định.' :
      'Chỉ dùng dữ liệu đến kỳ đã chọn. Thời điểm có dữ liệu được giả định là khi chốt kỳ.'}</p>
  </section>;
}

function ReviewOutcome({ data }: { data: Detail }) {
  const review = data.review;
  if (!review || data.mode !== 'POST_REVIEW') return null;
  return <section className="iv-panel iv-warning"><h2>Hậu kiểm · Sau {asDate(data.asOf)}</h2>
    <p>Dự báo bán {review.horizon} kỳ tới <b>{fmt(data.state.forecast.salesEstimate)}</b> · Đã bán quan sát được <b>{review.complete ? fmt(review.realizedSales) : 'Thiếu kỳ'}</b></p>
    {review.auditFlag !== null && <p>Cờ kiểm tra của nguồn tại mốc đã chọn <b>{review.auditFlag ? 'Có' : 'Không'}</b>. Chưa xác định lúc cờ được công bố.</p>}
    <p>{review.outcomes.map(r => asDate(r.day) + ' bán ' + fmt(r.sales) + ', tồn ' + fmt(r.stock)).join(' · ') || 'Nguồn chưa có kỳ tiếp theo.'}</p>
  </section>;
}
function Analysis({ data, navigate, selection, params }: {
  data: Detail; navigate: Navigate; selection: Selection; params: Query;
}) {
  const { state: s, history, decision, workItem } = data;
  const { ledger: l, forecast: f } = s;
  const unit = s.timePrecision === 'WEEK' ? 'tuần' : 'ngày';
  const end = s.businessDate;
  const labels: [string, number | null][] = [['Tồn ghi nhận', s.onHand], ['Bán trong kỳ', s.knownSales],
    ['Hàng trả', s.knownReturns], ['Thay đổi tồn', l.observedDelta], ['Chưa giải thích', l.unexplainedNetFlow]];
  return <>
    <ReviewOutcome data={data}/>
    <div className="iv-detail-stats">{labels.map(([label, n]) => <div key={label}><span>{label}</span><b>{fmt(n)}</b></div>)}</div>
    <div className="iv-duo">
      <section className="iv-panel"><h2>Số tồn và lượng bán theo {unit}</h2>
        <InventoryPlot separate days={history.map(r => r.day)} unit="Đơn vị bán" label="Lịch sử tồn kho, số lượng bán và các kỳ thiếu dữ liệu"
          series={[{ name: 'Tồn', color: 'traffic', values: history.map(r => r.stock) },
            { name: 'Bán', color: 'inventory', values: history.map(r => r.sales) }]}/>
        <p className="iv-note">Mỗi biểu đồ có thang riêng. Khoảng ngắt là kỳ thiếu dữ liệu. Lượng bán khi hết hàng có thể thấp hơn nhu cầu.</p>
      </section>
      <section className="iv-panel iv-recommend"><h2><ClipboardList size={19}/> Việc cần kiểm tra</h2>
        {decision ? <>
          <div><Status tone={decision.priority === 'HIGH' ? 'danger' : 'warning'}>Ưu tiên {priorities[decision.priority].toLowerCase()}</Status>
            <strong>{actionLabels[decision.action]}</strong></div>
          <p>{decision.recommendation}</p>
          <p>{issueLabels[decision.reasonCode] || (s.inventoryStatus === 'LOW_STOCK_CANDIDATE' ?
            'Số tồn không vượt ngưỡng theo lịch sử bán.' : 'Cần xác nhận số lượng hàng thực tế.')}</p>
          {!decision.due && <p>Đang theo dõi định kỳ · Hẹn xem {asDate(decision.nextReview)}</p>}
          {f.shortfallShare !== null && <p>Phần bán vượt số tồn hiện tại trong các cửa sổ lịch sử · {fmt(100 * f.shortfallShare, 1)}%</p>}
          <p className="iv-note">Đang mở · Chưa phân công. Thiếu xác minh tại cửa hàng và dữ liệu nhập hàng.</p>
          <details><summary>Cách kiểm tra khác</summary>{decision.alternatives.map(a => <p key={a}>{a}</p>)}</details>
        </> : <p><CircleCheck size={16}/> Chưa có đề xuất kiểm tra tại mốc này.</p>}
        <div className="iv-actions">
          {s.datasetId === 'bhagwati' && <Button variant="primary"
            onClick={() => navigate({ tab: 'simulation', review: undefined }, true)}>Thử lịch giao theo lô</Button>}
          {s.datasetId === 'set-a' && <Button variant="primary"
            onClick={() => navigate({ tab: 'simulation', review: undefined }, true)}>Thử nhập theo tuần</Button>}
          {s.timePrecision === 'DAY' && s.onHand !== null && s.onHand >= 0 && s.sourceQuality === 'OBSERVED' && <Button variant="primary"
            onClick={() => navigate({ tab: 'simulation', review: undefined }, true)}>Mô phỏng nhập hàng</Button>}
          <Button onClick={() => navigate({ tab: 'replay', review: undefined }, true)}>Xem lại diễn biến</Button>
        </div>
      </section>
    </div>
    {decision && workItem && params.tab === 'product' && <Inspection key={s.checksum} state={s} decision={decision}
      workItem={workItem} selection={selection} budget={params.budget ?? '10'} navigate={navigate}/>}
    <div className="iv-grid">
      <section className="iv-panel"><h2>Đối chiếu số dư</h2>
        <div className="iv-pair"><span>Tồn kỳ trước</span><b>{fmt(l.previousOnHand)}</b></div>
        <div className="iv-pair"><span>Dòng ròng đã biết</span><b>{fmt(l.knownNetFlow)}</b></div>
        <div className="iv-pair"><span>Phần chưa giải thích</span><b>{fmt(l.unexplainedNetFlow)}</b></div>
        {l.partialAmounts && <p className="iv-warning">Mới xác minh được một phần giao dịch.
          {Object.entries(l.partialAmounts).map(([kind, amount]) => ' ' + flows[kind] + ' ' + fmt(amount) + ' đơn vị.')}
          {' '}Chưa có tổng đầy đủ để dự báo.</p>}
        <p>{l.unexplainedNetFlow === null ? 'Thiếu số dư liền kỳ hoặc dòng đã xác minh để tính chênh lệch.' :
          'Phần còn lại bằng thay đổi tồn trừ dòng ròng đã biết. Cần chứng từ để xác định nguyên nhân.'}</p>
        <SalesAlignment data={data}/>
        <details><summary>Những dòng còn thiếu</summary><p>{l.missingFlows.map(k => flows[k]).join(', ') || 'Đủ các thành phần.'}</p>
          <p>Hàng khách trả chỉ cộng lại khi xác nhận đã nhập kho.</p></details>
      </section>
      <section className="iv-panel"><h2>Dự báo bán quan sát được</h2>
        <div className="iv-pair"><span>Bán trung bình / {unit} có ghi nhận</span><b>{fmt(f.velocity)}</b></div>
        <div className="iv-pair"><span>Ước tính {f.policy.horizon} {unit} tới</span><b>{fmt(f.salesEstimate)}</b></div>
        {s.sourceQuality !== 'SALES_ONLY' && <div className="iv-pair"><span>Ngưỡng cần kiểm tra</span><b>{fmt(f.threshold)}</b></div>}
        <p>{f.observations}/{f.periods} kỳ có số liệu bán. {s.sourceQuality === 'SALES_ONLY' ? 'Chưa có dữ liệu đo thiếu hàng.' : f.censoredPeriods + ' kỳ có dấu hiệu thiếu hàng.'}</p>
        {f.observations < f.periods && <p>Bình quân chỉ tính các kỳ có số liệu. Chưa biết mức bán ở các kỳ thiếu.</p>}
        <p>{f.status === 'UNAVAILABLE' ? 'Chưa đủ lịch sử liên tục để dự báo.' :
          'Dùng mức bán trung bình và phân vị ' + fmt(f.policy.serviceLevel * 100) + '% của ' + f.blocks + ' cửa sổ đủ dữ liệu.'}</p>
        <p className="iv-note">Chưa có xác suất hết hàng đã hiệu chỉnh. Thời gian giao thực chưa được cung cấp.</p>
      </section>
    </div>
    <ForecastPanel data={data}/>
    {data.anomalies.length > 0 && <section className="iv-panel">
      <h2>Bất thường tại {asDate(end)}</h2>
      {data.anomalies.map(a => <div className="iv-anomaly" key={a.anomalyId}>
        <b>{issueLabels[a.anomalyType]} · {priorities[a.severity]}</b>
        <p>{a.group === 'DATA' ? 'Chất lượng dữ liệu' : a.group === 'RECONCILIATION' ? 'Đối chiếu biến động' : 'Kiểm tra tại cửa hàng'} · Đang mở</p><p>{a.possibleExplanations.join(' ')}</p><p>{a.recommendedVerification}</p>
      </div>)}</section>}
    <section className="iv-panel">
      <h2>Lịch sử kiểm tra</h2>
      <div className="iv-scroll"><table>
        <thead><tr><th>Ngày</th><th>Tồn</th><th>Bán</th><th>Chưa rõ dòng</th><th>Dấu hiệu</th><th>Đề xuất</th></tr></thead>
        <tbody>{[...history].reverse().map(r => <tr key={r.day}>
          <td><button className="iv-link" onClick={() => navigate({ date: r.day, review: undefined })}>{asDate(r.day)}</button></td>
          <td>{fmt(r.stock)}</td><td>{fmt(r.sales)}</td><td>{fmt(r.residual)}</td>
          <td>{r.issues.map(i => issueLabels[i]).join(', ') || statusLabels[r.status]}</td>
          <td>{r.action ? actionLabels[r.action] : '—'}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
    <details className="iv-panel"><summary><FileSearch size={17}/> Bằng chứng và nguồn gốc</summary>
      <p>{qualityLabels[s.sourceQuality]} · Mốc tồn gần nhất {s.lastObservation ? asDate(s.lastObservation) : 'chưa có'} ·
        {s.timePrecision === 'DAY' ? ' Theo ngày' : ' Theo tuần'} · Chưa rõ múi giờ.</p>
      <p>Cửa sổ từ {asDate(s.windowStart)} đến {asDate(end)}. Mẫu có hiệu lực theo ngày, không chứng nhận giờ bán hay số tồn tại kệ.</p>
      <p>Phiên bản nguồn <code>{s.sourceRevision}</code></p>
      <p>Trạng thái <code>{s.checksum}</code></p><p>Dự báo <code>{f.modelVersion}</code></p>
      {decision && <p>Nhóm kiểm tra <code>{decision.caseReference}</code></p>}
      {workItem && <p>Mã việc <code>{workItem.workItemId}</code></p>}
      {data.observations.map(r => <div className="iv-anomaly" key={r.checksum}>
        <b>{r.kind} · {fmt(r.quantity)}</b><p>{r.sourceRecordReference} · Hiệu lực từ {asDate(r.effectiveFrom)} · Có khi chốt {asDate(r.availableAt)}</p>
        <p>SHA-256 tệp <code>{r.lineage.fileSha256}</code></p>
      </div>)}
      {!data.observations.length && <p>Không có quan sát trong kỳ.</p>}
    </details>
  </>;
}
export function ProductHistory({ selection, params, last, navigate }: {
  selection: Selection; params: Query; last: string; navigate: Navigate;
}) {
  const replay = params.tab === 'replay';
  const review = replay && params.review === '1';
  const [first, setFirst] = useState('');
  const cadence = isWeekly(selection.dataset) ? 7 : 1;
  const q = useInventory('replay', { ...selection, ...(review && { review: '1' }) }, detail);
  const data = q.data;
  useEffect(() => { if (data) setFirst(data.first); }, [data]);
  return <>
    <div className="iv-bar"><div>
      <button className="iv-link" onClick={() => navigate({ tab: params.origin === 'queue' ? 'queue' :
        params.origin === 'anomalies' ? 'anomalies' : 'products', origin: undefined, review: undefined }, true)}>
        <ArrowLeft size={15}/> {params.origin === 'queue' ? 'Công việc đang mở' :
          params.origin === 'anomalies' ? 'Bất thường' : 'Sản phẩm'}
      </button>
      <h2>{selection.sku} {data && <StockLabel status={data.state.inventoryStatus}/>}</h2>
      {data && <p>{data.state.categoryId} · {selection.store}{data.state.channelId !== '-' && ' · Kênh ' + data.state.channelId} · {asDate(selection.date)} · {qualityLabels[data.state.sourceQuality]}</p>}
    </div></div>
    {replay && first && <HistoryControls first={first} date={selection.date} last={last} cadence={cadence} navigate={navigate}
      review={review} ready={Boolean(data)}/>}
    {q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()}/> :
      data ? <Analysis data={data} navigate={navigate} selection={selection} params={params}/> : <Loading label="Đang dựng trạng thái theo ngày…"/>}
  </>;
}

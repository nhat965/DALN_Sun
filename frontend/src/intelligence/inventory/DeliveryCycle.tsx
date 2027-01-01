import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { PackageOpen, Play, RotateCcw } from 'lucide-react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { asDate, fetchInventory, fmt, offset, useInventory, type Selection } from './contract';
import { InventoryPlot } from './InventoryPlot';

const count = z.number().int().nonnegative();
const fraction = z.number().min(0).max(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const profile = z.object({
  status: z.literal('SIMULATION_ONLY'), version: z.literal('inventory.supply-cycle.1'),
  snapshot: digest, observedInitial: z.null(), origin: z.iso.date(), sku: z.string(),
  reportedBatch: count.positive(), reportedIntervalDays: count.positive().max(28),
  reportedAt: z.null(), supplierLeadTime: z.null(), firstReceipt: z.null(), sourceRevision: z.literal('zenodo-15206458'),
  reference: z.string(), fileSha256: digest, historyDays: z.literal(28), horizon: z.literal(28),
  historyReady: z.boolean(), reviewWindowAvailable: z.boolean(),
});
const results = z.object({
  status: z.literal('SIMULATION_ONLY'), realOrders: z.literal(false), mode: z.enum(['AS_OF','POST_REVIEW']),
  start: z.iso.date(), observedSnapshotChecksum: digest, sourceIndex: digest, planChecksum: digest, profile,
  inputChecksum: digest, outputChecksum: digest, deterministic: z.literal(true), initialBasis: z.literal('USER_ASSUMPTION'),
  demandBasis: z.enum(['REPEATED_SALES_HISTORY','SUBSEQUENT_OBSERVED_SALES']),
  configuration: z.object({ firstDelivery: count.positive(), initial: count, horizon: z.literal(28), period: count.positive() }),
  comparisons: z.array(z.object({
    id: z.enum(['A','B','C']), batch: count, delay: count, firstOffset: count.nullable(), scheduledLots: count,
    stockoutDays: count, demandUnits: count, fulfilledUnits: count, lostDemandUnits: count,
    dayService: fraction, fillRate: fraction.nullable(), averageInventory: z.number().nonnegative(),
    endingStock: count, receivedUnits: count, endingPendingUnits: count,
    events: z.array(z.object({ date: z.iso.date(), received: count, demand: count, lost: count, closing: count })).length(28),
  })).length(3), assumptions: z.array(z.string()),
}).refine(r => r.comparisons.every((s,i) => s.id === ['A','B','C'][i] &&
  s.events.every((e,j) => e.date === offset(r.start,j+1) && e.demand === r.comparisons[0].events[j].demand) &&
  s.batch*s.scheduledLots === s.receivedUnits+s.endingPendingUnits && s.fulfilledUnits+s.lostDemandUnits === s.demandUnits &&
  s.endingStock+s.fulfilledUnits === s.receivedUnits+r.configuration.initial));
type Result = z.infer<typeof results>;
type Profile = z.infer<typeof profile>;

const colors = ['traffic','inventory','sales'] as const;
const labels = ['Lô theo nguồn','Trễ hai ngày','Lô theo mức bán'];
function CycleReport({ report, back }: { report: Result; back: () => void }) {
  const review = report.mode === 'POST_REVIEW';
  const { comparisons: plans, configuration: c } = report;
  const measure = (label: string, render: (p: Result['comparisons'][number]) => string) =>
    <tr><th scope="row">{label}</th>{plans.map(p => <td key={p.id}>{render(p)}</td>)}</tr>;
  return <section className="iv-panel" aria-label="So sánh lịch giao">
    <div className="iv-bar"><h2>{review ? 'Hậu kiểm lịch giao' : 'Tồn cuối ngày theo lịch giao'}</h2>
      {review && <Button onClick={back}>Ẩn kết quả tương lai</Button>}</div>
    <p className={review ? 'iv-warning' : 'iv-note'}>{review ?
      'Hậu kiểm dùng lượng bán thực trong 28 ngày sau mốc làm giả định, giữ nguyên kế hoạch đã chốt.' :
      'Lặp lại đúng thứ tự bán 28 ngày trước và tại mốc đã chọn. Chưa dùng số liệu của các ngày tiếp theo.'}
      {' '}Toàn bộ số tồn, lô giao và phần thiếu dưới đây đều là mô phỏng.</p>
    <InventoryPlot label="Tồn kho giả định theo lịch giao" days={plans[0].events.map(r => r.date)} unit="Đơn vị bán"
      series={plans.map((s,i) => ({ name: s.id + ' · ' + labels[i], color: colors[i], values: s.events.map(e => e.closing), dashed: i === 1 }))}/>
    <div className="iv-scroll"><table>
      <thead><tr><th>Chỉ số · Tồn đầu giả định {c.initial}</th>{plans.map((p,i) => <th key={p.id}>{p.id} · {labels[i]}</th>)}</tr></thead>
      <tbody>
        {measure('Mỗi lô', p => fmt(p.batch))}
        {measure('Lần giao đầu', p => p.firstOffset ? asDate(offset(report.start,p.firstOffset)) : 'Không giao')}
        {measure('Nhận trong 28 ngày', p => fmt(p.receivedUnits))}
        {measure('Còn chờ giao', p => fmt(p.endingPendingUnits))}
        {measure('Ngày thiếu', p => fmt(p.stockoutDays))}
        {measure('Tỷ lệ ngày đủ', p => fmt(p.dayService*100,1)+'%')}
        {measure('Lượng chưa đáp ứng', p => fmt(p.lostDemandUnits))}
        {measure('Tỷ lệ lượng đáp ứng', p => p.fillRate === null ? '—' : fmt(100*p.fillRate,1)+'%')}
        {measure('Tồn cuối ngày trung bình', p => fmt(p.averageInventory))}
        {measure('Còn lại cuối kỳ', p => fmt(p.endingStock))}
      </tbody>
    </table></div>
    <details><summary>Giả định và bằng chứng để phát lại</summary>
      {report.assumptions.map(a => <p key={a}>{a}</p>)}
      <p>Phiên bản {report.profile.version} · Phép tính xác định, không lấy mẫu ngẫu nhiên.</p>
      <p>Trạng thái <code>{report.observedSnapshotChecksum}</code></p>
      <p>Kế hoạch trước hậu kiểm <code>{report.planChecksum}</code></p>
      <p>Đầu vào <code>{report.inputChecksum}</code></p><p>Đầu ra <code>{report.outputChecksum}</code></p>
    </details>
  </section>;
}

function Schedule({ source, selection }: { source: Profile; selection: Selection }) {
  const [initial, setInitial] = useState('');
  const [first, setFirst] = useState('1');
  const [before, setBefore] = useState<Result>();
  const [after, setAfter] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function clear() {
    request.current?.abort();
    setBusy(false); setBefore(undefined); setAfter(undefined); setError('');
  }
  async function run(review: boolean) {
    if (review && (!before || !source.reviewWindowAvailable)) return;
    if (!review) clear();
    const active = new AbortController();
    request.current = active;
    setBusy(true); setError('');
    try {
      const params = { mode: 'CYCLE', snapshot: source.snapshot, review, initial: Number(initial), firstDelivery: Number(first) };
      const r = await fetchInventory('simulation',selection,results,active.signal,params);
      if (active.signal.aborted) return;
      if (r.profile.snapshot !== source.snapshot || r.observedSnapshotChecksum !== source.snapshot ||
        r.sourceIndex !== selection.index || r.profile.sku !== source.sku || r.configuration.period !== source.reportedIntervalDays ||
        r.configuration.initial !== params.initial || r.configuration.firstDelivery !== params.firstDelivery ||
        r.mode !== (review ? 'POST_REVIEW' : 'AS_OF') ||
        r.demandBasis !== (review ? 'SUBSEQUENT_OBSERVED_SALES' : 'REPEATED_SALES_HISTORY') ||
        (review && r.planChecksum !== before?.planChecksum)) throw Error('Kế hoạch hoặc nguồn đã thay đổi. Hãy chạy lại.');
      if (review) setAfter(r); else setBefore(r);
    } catch (e) {
      if (!active.signal.aborted) setError(e instanceof Error ? e.message : 'Không thể thử lịch giao.');
    } finally { if (!active.signal.aborted) setBusy(false); }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void run(false); };
  return <>
    <section className="iv-panel">
      <div className="iv-bar"><h2><PackageOpen size={19}/> {source.sku} · Lịch giao theo lô</h2>
        <Status tone="warning">Chỉ mô phỏng</Status></div>
      <p>Thông số trong tệp là <b>{source.reportedBatch} đơn vị mỗi lô, cách nhau {source.reportedIntervalDays} ngày</b>.
        Chưa biết ngày giao, thời gian từ đặt đến nhận hoặc số tồn ban đầu.</p>
      <details><summary>Nguồn của thông số</summary>
        <p>Puneet · Zenodo 15206458 · Cột lượng mỗi đợt và số ngày trong trang “Opening Stock”.
          Không có số dư đầu tháng hoặc mốc công bố trong kỳ nghiên cứu.</p>
        <p>{source.reference} · <code>{source.fileSha256}</code></p>
      </details>
      {!source.historyReady ? <p role="status">Cần đủ 28 ngày bán. Chọn ngày chốt kỳ muộn hơn.</p> :
        <form className="iv-plan" onSubmit={submit}>
          <p>A dùng thông số trong tệp. B lùi tất cả lần nhận hai ngày. C giữ lịch A và chọn lượng theo phân vị 90%
            của tổng bán trong từng cửa sổ {source.reportedIntervalDays} ngày từ {asDate(offset(source.origin,-27))} đến {asDate(source.origin)}.</p>
          <div className="iv-fields">
            <label>Tồn đầu giả định<input type="number" required min={0} max={10000} placeholder="Nhập số đơn vị"
              value={initial} onChange={e => { clear(); setInitial(e.target.value); }}/></label>
            <label>Lô đầu sau (ngày)<input type="number" required min={1} max={source.reportedIntervalDays}
              value={first} onChange={e => { clear(); setFirst(e.target.value); }}/></label>
          </div>
          <p className="iv-note">Thử mọi vị trí của ngày giao đầu tiên trong một chu kỳ, từ 1 đến {source.reportedIntervalDays} ngày sau mốc chốt.
            Không tạo đơn hàng hay cập nhật sổ kho.</p>
          <div className="iv-actions">
            <Button type="submit" variant="primary" disabled={busy}><Play size={16}/>{busy ? 'Đang tính…' : 'So sánh lịch giao'}</Button>
            <Button type="button" onClick={() => { clear(); setInitial(''); setFirst('1'); }}><RotateCcw size={16}/> Khôi phục</Button>
            {before && !after && source.reviewWindowAvailable && <Button type="button" disabled={busy}
              onClick={() => void run(true)}>Hậu kiểm 28 ngày tiếp theo</Button>}
          </div>
          {before && !source.reviewWindowAvailable && <p>Chưa có đủ 28 ngày sau mốc để hậu kiểm.</p>}
          {error && <p role="alert">{error}</p>}
        </form>}
    </section>
    {before && <CycleReport report={after ?? before} back={() => setAfter(undefined)}/>}
  </>;
}

export default function DeliveryCycle({ selection }: { selection: Selection }) {
  const q = useInventory('delivery-profile',selection,profile);
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()}/>;
  if (!q.data) return <Loading label="Đang đọc thông số lô…"/>;
  if (q.data.origin !== selection.date || q.data.sku !== selection.sku || q.data.sourceRevision !== selection.revision)
    return <ErrorState error={Error('Nguồn không khớp.')} onRetry={() => void q.refetch()}/>;
  return <Schedule key={q.data.snapshot} selection={selection} source={q.data}/>;
}

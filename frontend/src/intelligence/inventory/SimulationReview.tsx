import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { ErrorState, Loading } from '../../ui/primitives';
import { asDate, fmt, offset, type Navigate } from './contract';
import { InventoryPlot } from './InventoryPlot';
import { policies } from './planReplay';
import type { PlanSelection } from './Replenishment';
import { readSimulationReview, type PlanReview } from './simulationReviewContract';

const reason = { OBSERVED: 'Có số bán', RETURN: 'Hàng trả', MIXED: 'Chưa tách trả',
  MISSING: 'Thiếu số bán', UNVERIFIED: 'Cần đối chiếu', CONFLICT: 'Mâu thuẫn' };

function Results({ data, selection, navigate }: { data: PlanReview; selection: PlanSelection; navigate: Navigate }) {
  const [chosen, setChosen] = useState('0');
  const { coverage:c, observed, comparison, date, through } = data;
  const selected = selection.run.scenarios[Number(chosen)];
  const trial = comparison?.trials[Number(chosen)];
  const labels = selection.run.scenarios.map(({ id, title, policy:p }, i) =>
    'ABC'[i] + ' · ' + (id === 'S0' || id === 'B' || id === 'C' ?
      policies[p.policy] + (p.policy === 'none' ? '' : ' · ' + p.leadTime + ' ngày') : title));
  return <div className="iv-sim-review">
    <p className="iv-warning" role="status"><b>Hậu kiểm · Sau ngày {asDate(date)}</b>
      {observed.length > 0 && <> đến {asDate(through)}</>}. Giữ lịch giao đã tính{data.samples > 1 && <> của mẫu đầu trong {data.samples} mẫu</>}.
      Không tạo đơn thật.</p>
    {!comparison ? <>
      <h3>Chưa đủ số bán để thử lại lịch giao</h3>
      <p>Đủ điều kiện {c.reported}/{c.expected} ngày. {c.missing > 0 && <>Thiếu số bán {c.missing} ngày. </>}
        {c.returns > 0 && <>{c.returns} ngày có hàng trả hoặc chưa tách giao dịch. </>}
        {c.other > 0 && <>{c.other} ngày có dữ liệu cần kiểm tra. </>}
        {c.beyondEnd > 0 && <>{c.beyondEnd} ngày vượt cuối kỳ. </>}
        Bỏ trống kết quả cho cả ba lịch. Không điền 0 cho ngày thiếu.</p>
    </> : <>
      <h3>Bán ghi nhận {fmt(data.total)} đơn vị trong {c.reported} ngày</h3>
      <p>Tồn đầu {fmt(data.initial)}. Nếu không nhận thêm, lịch này sẽ thiếu {fmt(comparison.noReceiptsLost)} đơn vị.
        Giả định một đơn vị bán làm giảm một đơn vị tồn. Khi thiếu hàng, số bán có thể thấp hơn nhu cầu.</p>
      <div className="iv-scroll iv-delivery-list" role="region" tabIndex={0} aria-label="Đáp ứng lượng bán ghi nhận">
        <table>
          <thead><tr><th>Lịch</th><th>Thiếu theo ngày bán</th><th>Tồn cuối mô phỏng</th><th>Nhận trong kỳ</th>
            <th>Ngày thiếu đầu</th><th>Thiếu dự kiến</th><th>Thiếu nếu chia đều</th><th>Đơn vị-ngày tồn</th></tr></thead>
          <tbody>{comparison.trials.map((t,i) => {
            const r = t.recorded.metrics;
            return <tr key={t.id} aria-current={Number(chosen) === i}>
              <th scope="row"><button type="button" className="iv-link" onClick={() => setChosen(String(i))}>
                {labels[i]}</button></th>
              <td data-metric="lost">{r ? <b>{fmt(r.lost)}</b> : 'Vượt sức chứa'}</td>
              <td>{r ? fmt(r.ending) : '—'}</td>
              <td>{fmt(t.receipts)}</td>
              <td>{!r ? '—' : r.firstShortDay ? asDate(offset(date,r.firstShortDay)) : 'Không thiếu'}</td>
              <td>{fmt(t.projectedLost)}</td>
              <td>{t.even.metrics ? fmt(t.even.metrics.lost) : 'Vượt sức chứa'}</td>
              <td>{r ? fmt(r.unitDays) : '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="iv-note">Số thiếu dự kiến thuộc mẫu gốc của từng phương án. Khi thử lại, cả ba lịch gặp cùng một chuỗi bán.
        Cột chia đều giữ nguyên tổng lượng bán và trải đều qua các ngày để xem ảnh hưởng của thời điểm bán.
        Cộng tồn cuối mỗi ngày để so sánh số đơn vị-ngày phải giữ.
        Số thiếu ở đây là kết quả mô phỏng. Chưa biết cửa hàng đã nhận bao nhiêu hàng hoặc mất bao nhiêu lượt bán.</p>
      {c.zero > 0 && <p><b>Có {c.zero} ngày chốt tồn 0.</b> Chưa xác định được lúc nào trong ngày hàng đã hết.</p>}
    </>}
    {observed.length > 0 && <>
      <label>Lịch giao để xem từng ngày
        <select value={chosen} onChange={e=>setChosen(e.target.value)}>
          {labels.map((label,i)=><option key={i} value={i}>{label}</option>)}
        </select>
      </label>
      {trial?.recorded.status === 'CAPACITY_CONFLICT' && <p role="status">Lịch nhận đã vượt sức chứa trước khi bán ngày
        {' '}{asDate(offset(date,trial.recorded.firstExcessDay!))}. Cần xem lại lượng nhận. Không tự loại phần dư.</p>}
      {!!c.reported && <InventoryPlot label="Số bán theo ngày và nhu cầu giả định trong lịch giao" unit="Đơn vị bán"
        days={observed.map(r=>r.day)} series={[
          { name:'Bán ghi nhận', values:observed.map(r=>r.reason === 'OBSERVED' ? r.sales : null), color:'sales',bar:true },
          { name:'Cầu mô phỏng', values:observed.map((_,i)=>selected.daily[i].demandUnits), color:'traffic',dashed:true },
        ]}/>}
      <div className="iv-scroll" role="region" tabIndex={0} aria-label="Hậu kiểm lịch giao theo ngày">
        <table><thead><tr><th>Ngày bán</th><th>Bán ghi nhận</th><th>Tồn ghi nhận</th><th>Nhận giả định</th>
          <th>Thiếu mô phỏng</th><th>Tồn mô phỏng</th></tr></thead>
          <tbody>{observed.map((r,i)=>{
            const day = trial?.recorded.path?.[i];
            return <tr key={r.day}>
              <th scope="row"><button className="iv-link" onClick={() => navigate({
                tab:'replay',date:r.day,review:undefined,rotation:undefined,page:undefined,
              },true)}>{asDate(r.day)}</button></th>
              <td>{r.reason === 'OBSERVED' ? fmt(r.sales) : reason[r.reason]}</td>
              <td>{fmt(r.stock)}</td><td>{fmt(selected.daily[i].receivedUnits)}</td>
              <td>{day ? fmt(day.lost) : '—'}</td><td>{day ? fmt(day.stock) : '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p>Chọn ngày để mở sổ tại ngày đó với hậu kiểm tắt. Tồn ghi nhận chỉ để đối chiếu, không thay cho tồn trong mô phỏng.</p>
    </>}
    <details><summary>Đối chiếu bằng chứng sau mốc</summary>
      <p>{data.store} · {data.sku} · {data.version}</p>
      <p>Mô phỏng gốc <code>{data.planChecksum}</code><br/>
        Đầu vào hậu kiểm <code>{data.reviewInputChecksum}</code><br/>
        Kết quả hậu kiểm <code>{data.outputChecksum}</code></p>
      {observed.map(r=><p key={r.day}><b>{asDate(r.day)}</b> · {reason[r.reason]} · {r.records} dòng
        {r.references.length>0 && <> · {r.references.join(', ')}{r.records>4 && '…'}</>}<br/>
        <code>{r.snapshot}</code></p>)}
    </details>
  </div>;
}

type Props = { selection: PlanSelection; navigate: Navigate };
function Read({ selection, navigate }: Props) {
  const { plan } = selection;
  const request = useQuery({ queryKey:['inventory-v1','simulation-review',plan.index,plan.outputChecksum],
    retry:false,gcTime:0,queryFn:({signal})=>readSimulationReview(selection,signal) });
  if (request.isError) return <ErrorState error={request.error} onRetry={()=>void request.refetch()}/>;
  if (!request.data) return <Loading label="Đang đối chiếu lịch nhận và kiểm tra từng ngày bán…"/>;
  return <Results data={request.data} selection={selection} navigate={navigate}/>;
}

export default function SimulationReview(props: Props) {
  const [enabled,setEnabled] = useState(false);
  return <details className="iv-panel iv-follow iv-simulation-follow" onToggle={e=>setEnabled(e.currentTarget.open)}>
    <summary><CalendarClock size={16}/> Hậu kiểm lịch giao với số bán sau mốc</summary>
    {enabled && <Read {...props}/>}
  </details>;
}

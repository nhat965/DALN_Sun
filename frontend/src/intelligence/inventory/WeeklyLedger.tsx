import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Play, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, ErrorState, Loading, Status } from '../../ui/primitives';
import { asDate, fmt, offset, type Detail, type Navigate, type Selection } from './contract';
import { readPlan, readReview, type Run, type ResultRows, type WeeklyPlan } from './weeklyLedgerContract';

const methods = {
  NONE: 'Không nhập', MEAN_13: 'Bình quân 13 tuần', POISSON: 'Trung bình dự báo',
  Q50: 'Trung vị', Q90: 'Phân vị 90%',
};
const levels = { q10: 'Phân vị 10%', point: 'Trung bình dự báo', q90: 'Phân vị 90%', history: 'Bình quân 13 tuần' };
type Props = { data: Detail; selection: Selection; navigate: Navigate };
type ResultProps = { attempt: Run; navigate: Navigate };

function Comparison({ plan, sales, rows, label }: {
  plan: WeeklyPlan; sales: number; rows: ResultRows; label: string;
}) {
  const maximum = Math.max(...rows.flatMap(r => [r.onTime.short, r.onTime.ending]), 1);
  const late = rows[0].delayed;
  const [, , mean, , high] = rows;
  const difference = (a: number, b: number) => a === b ? 'không đổi' : (a > b ? 'tăng ' : 'giảm ') + fmt(Math.abs(a-b));
  return <>
    <p>Với mức bán <b>{fmt(sales)} đơn vị</b>, nếu giao trễ một tuần, cả {rows.length} cách đều
      thiếu {fmt(late.short)}, còn {fmt(late.ending)} lúc chốt. Toàn bộ lượng bổ sung vẫn đang chờ.</p>
    <div className="iv-scroll iv-weekly-table" tabIndex={0} role="region" aria-label={label}>
      <p className="iv-weekly-hint">Giao trước khi bán · Cuộn ngang để xem thêm hai cột.</p>
      <table>
        <thead><tr><th>Cách tính</th><th>Bổ sung</th><th>Thiếu</th><th>Còn lại</th>
          <th>Bán được</th><th>Mức bán mục tiêu</th></tr></thead>
        <tbody>{rows.map(({ id, amount, onTime: t }, i) => (
          <tr key={id} data-rule={id}>
            <th scope="row">{methods[id]}</th><td>{fmt(amount)}</td>
            <td>{fmt(t.short)}<progress aria-hidden="true" value={t.short} max={maximum}/></td>
            <td>{fmt(t.ending)}<progress aria-hidden="true" value={t.ending} max={maximum}/></td>
            <td>{fmt(t.filled)}</td><td>{fmt(plan.orders[i].target)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
    {mean && high && <p className="iv-weekly-difference" aria-live="polite">
      <b>Phân vị 90% so với trung bình dự báo khi giao đúng hạn</b><br/>
      Lượng bổ sung {difference(high.amount, mean.amount)}, lượng thiếu {difference(high.onTime.short, mean.onTime.short)},
      tồn cuối {difference(high.onTime.ending, mean.onTime.ending)}.
    </p>}
    <p className="iv-note">Bảng tính khi hàng đến trước lúc bán. Hai thanh cùng thang 0–{fmt(maximum)} đơn vị
      cho lượng thiếu và số còn lại.</p>
  </>;
}

function Review({ attempt, navigate }: ResultProps) {
  const q = useQuery({ queryKey: ['inventory-v1', 'weekly-review', attempt.run.outputChecksum],
    queryFn: ({ signal }) => readReview(attempt, signal), gcTime: 0, retry: false });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()}/>;
  if (!q.data) return <Loading label="Đang kiểm tra số bán của tuần kế tiếp…"/>;
  const { outcome: o, results } = q.data;
  return <div className="iv-sim-review">
    <p role="status" className="iv-warning"><b>Hậu kiểm · Tuần chốt {asDate(o.date)}</b>. Giữ nguyên lượng bổ sung
      đã tính trước khi đọc số bán tuần này.</p>
    {o.sales !== null && results ? <>
      <h3>Đã ghi nhận bán {fmt(o.sales)} đơn vị</h3>
      <Comparison plan={attempt.run} rows={results} sales={o.sales} label="Hậu kiểm bổ sung theo tuần"/>
    </> : <p>{o.status === 'BEYOND_END' ? 'Tuần tiếp theo nằm ngoài dữ liệu đã công bố.' :
      'Chưa xác minh được số bán của tuần kế tiếp.'} Để trống kết quả so sánh.</p>}
    {o.snapshot && <>
      <p>Số dư sổ cuối tuần {o.book === null ? 'chưa có' : fmt(o.book)}. Dòng ròng chưa giải thích
        {o.netUnexplained === null ? ' chưa xác định' : ' ' + fmt(o.netUnexplained)}.
        Không dùng số dư này để sửa kết quả mô phỏng hoặc suy ra lượng thực nhận.</p>
      <button className="iv-link" onClick={() => navigate({ tab: 'replay', date: o.date, review: undefined,
        rotation: undefined, page: undefined }, true)}>Mở sổ ngày {asDate(o.date)} với hậu kiểm tắt</button>
    </>}
    <details><summary>Đối chiếu sau mốc</summary>
      {o.record && <p>Dòng nguồn <code>{o.record}</code></p>}
      {o.snapshot && <p>Trạng thái kế tiếp <code>{o.snapshot}</code></p>}
      <p>Kết quả hậu kiểm <code>{q.data.outputChecksum}</code></p>
    </details>
  </div>;
}

function Result(props: ResultProps) {
  const plan = props.attempt.run, s = plan.source;
  const [showReview, setShowReview] = useState(false);
  const [position, setPosition] = useState(s.forecast ? 1 : 0);
  const chosen = plan.projected[position];
  return <>
    <section className="iv-panel iv-weekly-output">
      <div className="iv-bar"><h2>Thử giao trước và sau tuần bán</h2><Status tone="warning">Mô phỏng</Status></div>
      <p role="status">Bắt đầu với {fmt(plan.opening)} đơn vị khả dụng giả định.
        Trong 13 tuần từ {asDate(s.first)} đến {asDate(s.date)}, sổ ghi bán {fmt(s.trailing)} đơn vị.</p>
      {s.sameBookWithSales && <p className="iv-warning">Số dư giữ nguyên qua bốn lần chốt dù có bán.
        Cần đối chiếu số tồn trước khi dựa vào số dư này.</p>}
      {s.forecast && <label>Mức bán thử cho tuần tới
        <select value={position} onChange={e => setPosition(Number(e.target.value))}>
          {plan.projected.map((r, i) => <option key={r.basis} value={i}>{levels[r.basis]} · {fmt(r.sales)} đơn vị</option>)}
        </select>
      </label>}
      <Comparison plan={plan} rows={chosen.results} sales={chosen.sales} label="Bổ sung dự kiến theo tuần"/>
      <details><summary>Quy tắc tính và nguồn bằng chứng</summary>
        <p>Làm tròn lượng cần bổ sung lên trọn lô để đạt mức bán mục tiêu cộng phần dự trữ, sau khi trừ tồn khả dụng.
          Giữ nguyên lượng bổ sung khi đổi mức bán thử. Chỉ nhận hàng một lần, không chuyển phần thiếu sang tuần sau.
          Lượng bán thử làm tròn đến 0,1 đơn vị. Số bán khi đã hết hàng có thể thấp hơn nhu cầu.</p>
        {s.forecast && <p>LightGBM · Trung bình theo Poisson và các phân vị được ước tính riêng.
          Phân vị 90% có thể thấp hơn trung bình. Mốc mô hình {asDate(s.forecast.cutoff)} · <code>{s.forecast.model}</code></p>}
        <p>{s.store} · {s.sku} · {s.record}<br/><code>{s.reference}</code></p>
        <p>Trạng thái <code>{s.snapshot}</code><br/>Đầu vào <code>{plan.inputChecksum}</code><br/>
          Kết quả <code>{plan.outputChecksum}</code></p>
      </details>
    </section>
    <details className="iv-panel iv-follow iv-weekly-review" onToggle={e => setShowReview(e.currentTarget.open)}>
      <summary><CalendarClock size={16}/> Hậu kiểm với số bán tuần kế tiếp</summary>
      {showReview && <Review {...props}/>}
    </details>
  </>;
}

function limitation({ state: s, history }: Detail) {
  if (s.sourceQuality === 'CONFLICT') return 'Cần đối chiếu số dư đang mâu thuẫn.';
  if (s.onHand === null) return 'Không có số dư sổ tại tuần này. Không thay số thiếu bằng 0 hoặc dùng lại tuần cũ.';
  if (s.onHand < 0) return 'Số dư âm. Cần kiểm tra sổ trước khi mô phỏng.';
  if (s.onHand > 100000) return 'Số dư vượt giới hạn 100.000 đơn vị của mô phỏng theo tuần.';
  if (s.sourceQuality !== 'LEDGER_ONLY' || s.ageDays !== 0) return 'Cần số dư của chính tuần đã chọn.';
  if (history.length < 13 || history.slice(-13).some((r,i) => r.day !== offset(s.businessDate,(i-12)*7) ||
    r.sales === null || r.sales < 0)) return 'Cần số bán của 13 tuần liên tiếp đến ngày chốt. Hãy chọn một tuần sau.';
}

export default function WeeklyLedger({ data, selection, navigate }: Props) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [usable, setUsable] = useState<0 | 50 | 100>(100);
  const [pack, setPack] = useState('1');
  const [safety, setSafety] = useState('0');
  const [attempt, setAttempt] = useState<Run>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  function clear() {
    pending.current?.abort();
    setAttempt(undefined);
    setBusy(false);
    setError('');
  }
  function reset() {
    clear();
    setPack('1');
    setSafety('0');
    setUsable(100);
    setAcknowledged(false);
  }
  const { state: s, predictions } = data;
  const blocked = limitation(data);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!acknowledged || blocked || busy) return;
    clear();
    const task = new AbortController();
    pending.current = task;
    setBusy(true);
    try {
      const result = await readPlan(selection, data, { usablePercent: usable, pack: Number(pack), safety: Number(safety) }, task.signal);
      if (!task.signal.aborted) setAttempt(result);
    } catch (e) {
      if (!task.signal.aborted) setError(e instanceof Error ? e.message : 'Chưa tính được. Hãy thử lại.');
    } finally {
      if (!task.signal.aborted) setBusy(false);
    }
  }
  return <>
    <section className="iv-panel iv-weekly-form">
      <div className="iv-bar"><h2>{s.productId} · Bổ sung theo tuần</h2><Status tone="warning">Chỉ mô phỏng</Status></div>
      <p>SHOP · Số dư sổ ngày {asDate(s.businessDate)} <b>{fmt(s.onHand)}</b> đơn vị.
        Số dư có thể được giữ lại từ tuần trước. Chưa có kiểm đếm thực tế.</p>
      {blocked ? <p role="status">{blocked}</p> : <form className="iv-plan" onSubmit={submit}>
        {predictions.status !== 'AVAILABLE' && <p role="status">{predictions.status === 'OUTSIDE_STUDY'
          ? 'Tuần này nằm ngoài các kỳ dự báo.' : 'Chưa đọc được mô hình cho tuần này.'}
          {' '}Chỉ so sánh không bổ sung với cách dùng bình quân 13 tuần.</p>}
        <div className="iv-fields">
          <label>Phần số dư dùng được
            <select value={usable} onChange={e => {
              clear();
              setAcknowledged(false);
              setUsable(Number(e.target.value) as 0 | 50 | 100);
            }}>
              {[100,50,0].map(n => <option key={n} value={n}>{n}%</option>)}
            </select>
          </label>
          <label>Đơn vị mỗi lô
            <input type="number" required value={pack} min={1} max={1000}
              onChange={e => { clear(); setPack(e.target.value); }}/>
          </label>
          <label>Dự trữ (đơn vị)
            <input type="number" required value={safety} min={0} max={10000}
              onChange={e => { clear(); setSafety(e.target.value); }}/>
          </label>
        </div>
        <label className="iv-check">
          <input type="checkbox" required checked={acknowledged}
            onChange={e => { clear(); setAcknowledged(e.target.checked); }}/>
          <span>Thử dùng {usable}% số dư làm tồn đầu, giả định mỗi đơn vị bán trừ một đơn vị tồn. Không tạo đơn thật.</span>
        </label>
        <div className="iv-actions">
          <Button type="submit" variant="primary" disabled={!acknowledged || busy}><Play size={16}/>
            {busy ? 'Đang tính…' : 'So sánh theo tuần'}</Button>
          <Button type="button" onClick={reset}><RotateCcw size={16}/> Khôi phục</Button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>}
    </section>
    {attempt && <Result key={attempt.run.outputChecksum} attempt={attempt} navigate={navigate}/>}
  </>;
}

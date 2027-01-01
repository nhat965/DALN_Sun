import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../ui/primitives';
import { fetchAllocation, matchOrder, orderReview, reasons, type AllocationResult, type OrderReview } from './allocationApi';
import { riskFormatter } from './allocationRates';
import { dateLabel, pad, pct } from './format';

type Props = { frame: AllocationResult; inspect: (product: number, hour: number) => void };
const size = 4;
const signed = (n: number) => n > 0 ? '+'+n : String(n);

function OrderResult({ result, inspect }: { result: OrderReview; inspect: Props['inspect'] }) {
  const [page, turn] = useState(0);
  const { focus, checks, store, date } = result;
  const changed = checks.filter(x => x.decisions.some(d => d.reason !== 'ISSUED'));
  const totals = [0,1].map(side => {
    const sent = checks.filter(x => x.decisions[side].reason === 'ISSUED');
    return [sent.length, ...['EARLY','NEAR','FALSE'].map(k => sent.filter(x => x.outcome.status === k).length)];
  });
  const format = focus && riskFormatter([focus.early,focus.score,focus.decisions[1].priority]).format;
  return <div className="al-order-body">
    <p>Giữ nguyên lịch P2. Chỉ điểm rủi ro gốc trong 3 ô phải đạt {pct(result.threshold)}.
      Cách mới xếp theo trung bình điểm gốc và xác suất hết lần đầu ở ô +2 hoặc +3.</p>
    {focus && format && <>
      <p><b>SKU {focus.product} · Ô {pad(focus.hour)}h</b> · Điểm gốc {format(focus.score)} · Xác suất +2 hoặc +3 {format(focus.early)}</p>
      <div className="al-order-cards">{focus.decisions.map((d,i) =>
        <div key={i}>
          <span>{i ? 'Cách mới' : 'P2 gốc'} · Hạng {d.rank}</span>
          <b>{d.reason === 'ISSUED' ? 'Cấp lượt '+(d.before+1) : reasons[d.reason]}</b>
          <span>Điểm xếp {format(d.priority)}</span>
        </div>)}</div>
      <p>{focus.decisions[1].priority < Math.fround(result.threshold) &&
        'Điểm xếp mới có thể thấp hơn ngưỡng vì chỉ dùng để sắp thứ tự. '}
        Hạng tính cả SKU bị chặn trùng. Mỗi cách tính lại lượt đã dùng và chặn trùng từ ô 06h.</p>
    </>}
    {!focus && <p>SKU này không đủ điều kiện tại ô đang xem. Bảng dưới tính trên toàn cửa hàng.</p>}
    <table className="al-summary">
      <caption>Cả ngày {dateLabel(date)} · Cửa hàng {store}</caption>
      <thead><tr><th scope="col">Cách xếp</th>
        {['Lượt','Sớm','Sát','Sai'].map(x => <th key={x} scope="col">{x}</th>)}</tr></thead>
      <tbody>{totals.map((row,i) => <tr key={i}><th scope="row">{i ? 'Cách mới' : 'P2 gốc'}</th>
        {row.map((n,j) => <td key={j}>{n}</td>)}</tr>)}
        <tr><th scope="row">Thay đổi</th>{totals[1].map((n,j) => {
          const delta = n-totals[0][j];
          const direction = j === 1 ? delta : j === 3 ? -delta : 0;
          return <td key={j} data-benefit={Math.sign(direction)}>{signed(delta)}</td>;
        })}</tr>
      </tbody>
    </table>
    {changed.length ? <>
      <p>Chỉ hiện các lượt khác nhau theo SKU và ô giờ. Chọn một lượt để mở căn cứ của P2 gốc ở mốc đó.</p>
      {changed.slice(page*size,(page+1)*size).map(x => {
        const added = x.decisions[1].reason === 'ISSUED';
        const other = x.decisions[added ? 0 : 1].reason;
        const current = x.hour === result.hour && x.product === result.product;
        return <button type="button" key={x.hour+'-'+x.product} className="al-order-switch" aria-current={current}
          disabled={current} onClick={() => inspect(x.product, x.hour)}>
          <span><b>{pad(x.hour)}h · SKU {x.product}</b>
            <small>{added ? 'Chỉ cách mới cấp' : 'Chỉ P2 gốc cấp'}</small></span>
          <span><b data-status={x.outcome.status}>{reasons[x.outcome.status]}</b>
            <small>{added ? 'Gốc' : 'Mới'} · {reasons[other]}</small></span>
        </button>;
      })}
      {changed.length > size && <div className="ri-row al-pages">
        <span>{page*size+1}–{Math.min(changed.length,(page+1)*size)} / {changed.length} lượt</span>
        <div className="ri-pager">
          <Button aria-label="Các lượt đổi trước" disabled={!page} onClick={() => turn(page-1)}><ChevronLeft size={16}/></Button>
          <Button aria-label="Các lượt đổi sau" disabled={(page+1)*size >= changed.length} onClick={() => turn(page+1)}><ChevronRight size={16}/></Button>
        </div>
      </div>}
    </> : <p>Hai cách cấp cùng các SKU ở cùng ô trong ngày này.</p>}
    <p>Mô hình phụ P2_EARLY chỉ dùng để hậu kiểm. Hàng đợi P2 giữ nguyên.</p>
  </div>;
}

function LoadOrder({ frame, inspect }: Props) {
  const { store, date, hour, product, modelVersion } = frame.scope;
  const query = new URLSearchParams({ store: String(store), date, hour: String(hour), product: String(product),
    model: modelVersion, revision: frame.revision, protocol: frame.protocolSha256, selector: frame.selectorSha256,
    view: 'review' }).toString();
  const { data, isError, refetch } = useQuery({
    queryKey: ['allocation', 'order', query], retry: false, staleTime: 60_000, gcTime: 90_000,
    queryFn: async ({ signal }) => matchOrder(frame, await fetchAllocation('allocation-order', orderReview, query, signal)),
  });
  if (isError) return <p role="alert">Chưa xác minh được hai cách xếp.{' '}
    <button type="button" className="ri-link" onClick={() => refetch()}>Thử lại</button></p>;
  if (!data) return <p role="status">Đang đối chiếu từng lượt trong ngày…</p>;
  return <OrderResult result={data} inspect={inspect}/>;
}

export function AllocationOrder({ frame, inspect, pause }: Props & { pause: () => void }) {
  const [open, toggle] = useState(false);
  if (!frame.scope.review || !frame.review || frame.scope.hour > 18 ||
      !frame.allocations.some(a => a.policy === 'P2')) return null;
  return <details className="al-factors al-order" onToggle={e => {
    if (e.currentTarget.open) pause();
    toggle(e.currentTarget.open);
  }}>
    <summary>Nếu P2 ưu tiên báo sớm khi xếp SKU?</summary>
    {open && <LoadOrder frame={frame} inspect={inspect}/>}
  </details>;
}

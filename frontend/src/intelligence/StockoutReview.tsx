import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange, ChartNoAxesGantt } from 'lucide-react';
import { Button, ErrorState, Loading } from '../ui/primitives';
import { getStudy, stockouts, type Overview, type Replay, type Stockout } from './api';
import { dateLabel, pad, pct } from './format';

type Props = {
  study: Overview;
  data: Replay;
  inspect: (date: string, hour: number) => void;
  showWeek: () => void;
};

const labels = {
  WARNED: 'Đã cảnh báo', CAPACITY: 'Hết lượt', DISABLED: 'Đã tắt cảnh báo',
  COOLDOWN: 'Lọc trùng', BELOW_THRESHOLD: 'Dưới ngưỡng',
  NO_ORIGIN: 'Thiếu mốc dự báo', NOT_FIRST: 'Đợt sau trong cùng kỳ',
};

function reasonText(e: Stockout, threshold: number) {
  if (e.leftCensored) return 'Đã hết từ ô đầu';
  if (!e.origin) return e.reason === 'NOT_FIRST' ? 'Kỳ đã tính cho đợt trước' : 'Thiếu ô có hàng đủ kỳ';
  switch (e.reason) {
    case 'WARNED': return 'Trước ' + (e.start - e.origin.hour) + ' ô';
    case 'CAPACITY': return 'Lượt thứ ' + e.origin.rank + ' nếu bỏ hạn mức';
    case 'BELOW_THRESHOLD': return 'Điểm cao nhất dưới ' + pct(threshold);
    case 'COOLDOWN': return 'Trùng kỳ trước khi xét hạn mức';
    case 'DISABLED': return 'Hạn mức bằng 0';
  }
}

const previewSize = 5;

export function StockoutReview({ study, data, inspect, showWeek }: Props) {
  const [expanded, setExpanded] = useState(false);
  const { store, product, date, hour } = data.scope;
  const from = data.scope.from < study.evalStart ? study.evalStart : data.scope.from;
  const capacity = data.queue.capacity;
  const query = new URLSearchParams({
    view: 'review', store: String(store), product: String(product), date, from, hour: String(hour),
    capacity: String(capacity ?? 'threshold'), model: study.modelVersion, revision: study.revision,
  }).toString();
  const report = useQuery({ queryKey: ['retail-intelligence', 'stockouts', query],
    queryFn: ({ signal }) => getStudy('stockouts', stockouts, query, signal, study),
    retry: false, staleTime: 60_000, gcTime: 90_000, enabled: data.scope.review && date >= study.evalStart });
  if (report.isError) return <ErrorState error={new Error('Không thể đối chiếu các đợt hết hàng ở mốc này.')}
    onRetry={() => report.refetch()}/>;
  if (!report.data) return <Loading label="Đang đối chiếu các đợt hết hàng…"/>;
  const { items, threshold } = report.data;
  const count = items.filter(e => e.reason === 'WARNED').length;
  const eligible = items.filter(e => e.origin).length;
  const week = from === study.evalStart && date === study.end && hour === 21;
  return <section aria-label="Đối chiếu từng đợt hết hàng" className="ri-sheet ri-episodes">
    <header className="ri-row">
      <h2><ChartNoAxesGantt size={18}/>Đợt hết hàng của SKU {product}</h2>
      {!week && <Button onClick={showWeek}><CalendarRange size={15}/>Xem cả tuần đánh giá</Button>}
    </header>
    <p className="ri-caption">{dateLabel(from)} đến hết ô {pad(hour)}h ngày {dateLabel(date)} · Kỳ 3 giờ · Ngưỡng {pct(threshold)} ·{' '}
      {capacity === null ? 'Không giới hạn lượt' : capacity === 0 ? 'Không cảnh báo' : 'Tối đa ' + capacity + ' lượt/ngày'}</p>
    {items.length > 0 ? <>
      <p className="ri-counts"><strong>{items.length} đợt ghi nhận</strong>
        <span>{count} được báo trước</span><span>{eligible - count} có thể báo nhưng bị bỏ sót</span>
        <span>{items.length - eligible} ngoài phạm vi chấm</span></p>
      <ol className="ri-runs">
        {items.slice(0, expanded ? items.length : previewSize).map(e => {
          const day = dateLabel(e.date), p = e.origin, recovery = e.recoveredAt;
          const label = (v: number) => pad(v) + '–' + pad(v + 1) + 'h';
          return <li key={e.episodeId}>
            <div><b>{day}</b>
              <button aria-label={'Mở đợt hết hàng ' + day + ' ô ' + pad(e.start) + 'h'}
                onClick={() => inspect(e.date, e.start)}>
                {pad(e.start)}–{pad(e.last + 1)}h · {e.last - e.start + 1} ô</button></div>
            <div><span>Có hàng lại</span>
              {recovery === null ? <b>Chưa ghi nhận</b> :
                <button aria-label={'Mở ô có hàng lại ' + day + ' lúc ' + pad(recovery) + 'h'}
                  onClick={() => inspect(e.date, recovery)}>{label(recovery)}</button>}</div>
            <div><span>Ô dự báo</span>
              {p ? <button title={p.reference} aria-label={'Mở dự báo ' + day + ' ô ' + pad(p.hour) + 'h'}
                onClick={() => inspect(e.date, p.hour)}>{label(p.hour)} · {pct(p.score)}</button> : <b>—</b>}</div>
            <div><strong className={e.reason === 'WARNED' ? 'ri-warned' : p ? 'ri-above' : ''}>{labels[e.reason]}</strong>
              <span>{reasonText(e, threshold)}</span></div>
          </li>;
        })}
      </ol>
      {items.length > previewSize && <Button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Thu gọn danh sách' : 'Xem thêm ' + (items.length - previewSize) + ' đợt'}</Button>}
      <p className="ri-mini">Chọn khoảng giờ để tua đến mốc đó, rồi bấm Bằng chứng. Mỗi dự báo chỉ tính cho đợt đầu tiên.
        Hệ thống lọc trùng rồi cấp lượt theo giờ, ưu tiên điểm cao trong cùng ô. Nếu không còn tín hiệu sau lọc,
        bảng hiện điểm cao nhất đủ điều kiện. Các đợt dừng ở mốc đã xem hoặc cuối ngày.</p>
    </> : <p className="ri-caption"><strong>Chưa thấy nhãn hết hàng</strong> trong khoảng đã xem.</p>}
  </section>;
}

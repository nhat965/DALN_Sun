import { useState } from 'react';
import { ErrorState, Loading, Status } from '../../ui/primitives';
import { asDate, fmt } from './contract';
import { InventoryPlot } from './InventoryPlot';
import { useMorningReview, type MinuteCatalog, type MinuteFrame, type SessionRow } from './intradayContract';

type Props = { now: MinuteCatalog; frame: MinuteFrame; seek: (step: number) => void; refresh: () => void };
const labels = {
  HIT: 'Báo đúng', FALSE_ALERT: 'Báo sai', MISSED_ZERO: 'Bỏ lỡ mốc về 0', POSITIVE: 'Vẫn dương, không báo',
  MISSING: 'Thiếu dòng hậu kiểm', OUTSIDE_WINDOW: 'Ngoài buổi', NO_FORECAST: 'Không dự báo',
};
const filters = ['ALL', 'HIT', 'FALSE_ALERT', 'MISSED_ZERO', 'POSITIVE', 'UNKNOWN', 'NO_FORECAST'] as const;
const headings = { ...labels, ALL: 'Tất cả bản tin', UNKNOWN: 'Chưa chấm được' };
const unscored = (r: SessionRow) => r.result === 'MISSING' || r.result === 'OUTSIDE_WINDOW';
const percent = (v: number | null) => v === null ? '—' : fmt(v*100,2) + '%';
const clock = (iso: string) => new Date(Date.parse(iso)+8*3600000).toISOString().slice(11,19);

function Comparison({ now, frame, seek, refresh }: Props) {
  const audit = useMorningReview(now,frame);
  const [filter, setFilter] = useState<typeof filters[number]>('ALL');
  if (audit.isError) return <ErrorState error={audit.error} onRetry={() => { refresh(); void audit.refetch(); }}/>;
  if (!audit.data || audit.isFetching) return <Loading label="Đang đối chiếu các bản tin…"/>;
  const { rows } = audit.data.data.session;
  const first = rows.findIndex(r => r.remaining !== null);
  const include = (key: typeof filter) => rows.filter(r => key === 'ALL' || (key === 'UNKNOWN' ? unscored(r) : r.result === key));
  const shown = include(filter);
  const scored = rows.filter(r => r.risk !== null && !unscored(r));
  const proposals = rows.filter(r => r.selected);
  return <section className="iv-morning" aria-label="Đối chiếu cả buổi">
    <div className="iv-bar"><h3>{asDate(frame.date)} · {frame.store} · {frame.sku}</h3><Status tone="warning">Hậu kiểm</Status></div>
    <p>Chấm được {scored.length} dự báo. Danh sách gốc chọn {proposals.length} lượt,
      trong đó {proposals.filter(unscored).length} lượt thiếu kết quả. Mỗi bản có số dư dương được dự báo riêng.
      Nhiều dự báo có thể cùng liên quan đến một lần hết hàng.</p>
    <InventoryPlot days={rows.map(r => clock(r.at))} timeOfDay separate unit="Giờ Đài Bắc"
      label="Nguy cơ dự báo và số dư công bố sau năm bản, theo giờ dự báo"
      series={[
        { name: 'Nguy cơ về 0 (%)', values: rows.map(r => r.risk === null ? null : 100*r.risk), color: 'traffic' },
        { name: 'Sau 5 bản (chiếc)', values: rows.map(r => r.risk === null ? null : r.targetBalance), color: 'inventory' },
      ]}/>
    <p>Hai biểu đồ cùng trục giờ dự báo. Biểu đồ dưới cho biết số dư ở bản thứ năm sau đó.
      Dùng bảng để phân biệt số 0, thiếu dữ liệu và mốc không dự báo.</p>
    <div className="iv-reminder-options">{filters.map(key =>
      <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>
        <b>{include(key).length}</b>{headings[key]}
      </button>)}</div>
    <p role="status">{headings[filter]} · {shown.length} bản. Chọn số bản để trở về thời điểm đó và tắt hậu kiểm.</p>
    {!!shown.length && <div className="iv-scroll" key={filter} tabIndex={0} role="region" aria-label="Bảng dự báo và kết quả">
      <table><thead><tr><th>Bản</th><th>Giờ lưu</th><th>Số dư (chiếc)</th><th>Nguy cơ</th><th>Mức đối chiếu</th>
        <th>Đề xuất</th><th>Sau 5 bản (chiếc)</th><th>Kết quả</th></tr></thead>
        <tbody>{shown.map(r => <tr key={r.step} aria-current={r.step === frame.step ? 'step' : undefined}>
          <th scope="row">{r.step < first ? r.step+1 :
            <button className="iv-link" aria-label={'Phát lại bản ' + (r.step+1)} onClick={() => seek(r.step)}>{r.step+1}</button>}</th>
          <td>{clock(r.at)}{!r.fresh && <small>Đăng lại</small>}</td>
          <td>{r.remaining === null ? 'Thiếu' : fmt(r.remaining)}</td>
          <td>{percent(r.risk)}</td><td>{percent(r.baseline)}</td>
          <td>{r.selected ? 'Kiểm tra' : r.risk === null ? '—' : 'Không'}</td>
          <td>{r.targetAt === null ? 'Ngoài buổi' : r.targetBalance === null ? 'Thiếu' : fmt(r.targetBalance)}
            {r.targetAt && <small>{clock(r.targetAt)}</small>}</td>
          <td>{labels[r.result]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <p>Mức đối chiếu dựa trên nhóm cùng loại và mức tồn. Đề xuất chỉ là lượt nằm trong 1% điểm cao nhất,
      chưa có xác nhận từ cơ sở. Chưa có thông tin để chấm số dư tại kệ.</p>
  </section>;
}

export function MorningReview(props: Props) {
  const [open, setOpen] = useState(false);
  if (props.frame.mode !== 'POST_REVIEW' || props.frame.scoreChanged ||
    !props.now.data.watch || !props.now.data.scoreIndex) return null;
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Đối chiếu dự báo cả buổi · 61 bản tin</summary>
    {open && <Comparison {...props}/>}
  </details>;
}

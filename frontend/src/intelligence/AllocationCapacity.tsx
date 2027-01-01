import { useState } from 'react';
import { dayEarlyHits, deadlineSeries, type AllocationStudy, type DayLimits, type EpisodeView,
  type Policy } from './allocationApi';
import { pad, quantity } from './format';

const caveat = 'Đây là cận trên khi biết trước nhãn, bỏ qua xếp hạng và chặn trùng. ' +
  'Không dùng để cấp lượt. P3 thích nghi nên chỉ áp dụng giới hạn chung 10 lượt mỗi ngày.';

export function DayCapacity({ data, counts, pair }: {
  data: DayLimits; counts: Record<EpisodeView, number>; pair: Policy[];
}) {
  const slots = deadlineSeries(data);
  const peak = slots.reduce((a,b) => a.deficit >= b.deficit ? a : b);
  const [hour, select] = useState(peak.deficit ? peak.hour : 18);
  const active = slots[hour - 6];
  const max = Math.max(10, data.qualified);
  return <details className="al-miss-day al-capacity">
    <summary>10 lượt có đủ để báo sớm mọi đợt có tín hiệu?</summary>
    {!data.qualified ? <p>Trong ngày này, không có đợt nào đạt ngưỡng ở mốc đủ sớm.</p> : <>
      <p><b>Số đợt tối đa có thể báo sớm nếu biết trước nhãn</b></p>
      <div className="al-clock-total">
        <div><span>Có tín hiệu sớm</span><b>{data.qualified}</b></div>
        <div><span>Mở đủ từ đầu</span><b>{data.P0}</b></div>
        <div><span>Theo lịch P2</span><b>{data.P2}</b></div>
      </div>
      <p>Khi phát lại, {pair[0]} báo sớm <b>{dayEarlyHits(counts,'A')} đợt</b>,{' '}
        {pair[1]} báo sớm <b>{dayEarlyHits(counts,'B')} đợt</b>. Trần lý thuyết của P1 là {data.P1} đợt.</p>
      <p>Mỗi đợt tính một lần tại ô cuối cùng mà điểm đạt ngưỡng và còn đủ thời gian báo sớm.
        Chọn ô để so số đợt đã tới mốc này với lượt P2 đã mở.</p>
      <figure className="al-deadlines">
        <figcaption><span>Đợt đến hạn</span><span>Lượt P2 đã mở</span></figcaption>
        <div className="al-due-plot" role="group" aria-label="Đợt đến hạn và lượt đã mở">
          {slots.map(r => <button type="button" key={r.hour} aria-pressed={hour === r.hour}
            aria-label={'Ô '+pad(r.hour)+'h · '+r.due+' đợt đến hạn · P2 mở '+r.released+' lượt'}
            onClick={() => select(r.hour)}>
            <div><i style={{ height: 100*r.due/max+'%' }}/><i style={{ height: 100*r.released/max+'%' }}/></div>
            <span>{pad(r.hour)}</span>
          </button>)}
        </div>
        <input type="range" min="6" max="18" step="1" value={hour} onChange={e => select(+e.target.value)}
          aria-label="Đối chiếu mốc báo sớm cuối cùng với lịch P2"
          aria-valuetext={'Ô '+pad(hour)+'h, '+active.due+' đợt đến hạn, P2 mở '+active.released+' lượt'}/>
        <div role="status"><b>Ô {pad(hour)}–{pad(hour+1)}h</b> · Thêm {active.latest} đợt đến hạn.
          Lũy kế {active.due} đợt, P2 đã mở {active.released} lượt.
          {active.missed > 0 && <> Với số lượt đã mở, P2 lỡ ít nhất {active.missed} cơ hội báo sớm.
            {active.missed > active.deficit && ' Lượt mở sau không bù được mốc đã qua.'}</>}</div>
        {hour !== peak.hour && peak.deficit > 0 && <button type="button" className="ri-link"
          onClick={() => select(peak.hour)}>Về ô chênh nhiều nhất · {pad(peak.hour)}h</button>}
      </figure>
      <p>{data.qualified > data.P0 && <>Hạn mức ngày đã loại ít nhất {data.qualified-data.P0} đợt. </>}
        {data.P0 > data.P2 ? <>Lịch P2 hạ trần báo sớm thêm {data.P0-data.P2} đợt so với khi mở đủ lượt từ đầu. </> :
          'Hôm nay lịch P2 có cùng cận trên với P0. '}{caveat}</p>
    </>}
  </details>;
}

export function StudyCapacity({ report }: { report: AllocationStudy }) {
  const x = report.capacity;
  if (x.status !== 'AVAILABLE') return <p className="ri-caption">{x.status === 'NOT_RUN'
    ? 'Chưa tính giới hạn báo sớm theo lịch.' : 'Chưa xác minh được giới hạn theo lịch.'}</p>;
  return <details className="al-capacity al-timing">
    <summary>Giới hạn báo sớm của ngân sách và lịch mở lượt</summary>
    <p>Trong {quantity(x.days)} ngày-cửa hàng có {quantity(x.competingDays)} ngày với hơn 10 đợt có tín hiệu đủ sớm,
      và {quantity(x.noSignalDays)} ngày không có đợt như vậy.</p>
    <table className="al-summary">
      <caption>Cộng trần từng ngày · 50K · Chỉ dùng cho hậu kiểm</caption>
      <thead><tr><th scope="col">Số đợt</th><th scope="col">P0</th><th scope="col">P1</th><th scope="col">P2</th></tr></thead>
      <tbody>
        <tr><th scope="row">Trần theo lịch</th>{[x.budgetBound, x.P1.ceiling, x.P2.ceiling].map((n,i) =>
          <td key={i}>{quantity(n)}</td>)}</tr>
        <tr><th scope="row">Đã báo sớm</th>{report.summary.slice(0,3).map(row =>
          <td key={row.policy}>{quantity(row.early)}</td>)}</tr>
      </tbody>
    </table>
    <p>Trong {quantity(x.qualified)} đợt có tín hiệu đủ sớm, hạn mức ngày loại ít nhất {quantity(x.budgetLoss)} đợt.
      Lịch P2 làm giảm thêm {quantity(x.P2.additionalLoss)} đợt so với trần này
      trên {quantity(x.P2.affectedDays)} ngày-cửa hàng.</p>
    <p>{caveat} Xem từng ô trong mục “Đợt hết hàng” của ngày đang phát.</p>
  </details>;
}

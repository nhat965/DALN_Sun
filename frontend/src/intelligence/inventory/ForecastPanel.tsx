import { ChartNoAxesCombined } from 'lucide-react';
import { asDate, fmt, type Detail } from './contract';
import { InventoryPlot } from './InventoryPlot';

const drivers: Record<string, string> = {
  onHand: 'Số tồn', positiveStock: 'Còn hàng', cover: 'Số kỳ đủ bán', nextCalendar: 'Vị trí trong chu kỳ lịch',
  ageSale: 'Số kỳ từ lần bán gần nhất', freshness: 'Độ trễ số liệu bán', now: 'Lượng bán kỳ này', prior1: 'Bán kỳ trước',
  prior6: 'Bán cách 6 kỳ', season: 'Bán cùng kỳ', mean7: 'Bán trung bình 7 kỳ', mean28: 'Bán trung bình 28 kỳ',
  count7: 'Kỳ có số liệu trong 7 kỳ', count28: 'Kỳ có số liệu trong 28 kỳ',
  variance7: 'Phương sai bán 7 kỳ', variance28: 'Phương sai bán 28 kỳ', acceleration: 'Thay đổi mức bán 7 kỳ',
  velocity: 'Chênh tốc độ bán', intermittency: 'Tỷ lệ kỳ có bán', zeroAge: 'Số kỳ từ lần thiếu gần nhất',
  unavailableRun: 'Số kỳ thiếu liên tiếp', zeroRate: 'Tỷ lệ kỳ thiếu', availabilityCoverage: 'Số kỳ có trạng thái hàng',
  stockDelta: 'Biến động tồn', promotionShare: 'Tỷ lệ kỳ khuyến mãi', storeMean: 'Mức bán tại cửa hàng',
  articleMean: 'Mức bán theo mã hàng', categoryMean: 'Mức bán trong nhóm', ses: 'Bán sau san bằng mũ',
  sba: 'Ước tính Croston', last: 'Mức bán gần nhất', weekdayMean: 'Trung bình cùng thứ',
};

export function ForecastPanel({ data }: { data: Detail }) {
  const { predictions: p, review } = data;
  if (p.status !== 'AVAILABLE') {
    const reason = {
      UNSUPPORTED: 'Set D có các ngày phát sinh giao dịch. Những ngày khác chưa có nhãn bán để kiểm chứng mô hình.',
      OUTSIDE_STUDY: 'Mốc này nằm ngoài các kỳ đã chấm hoặc thiếu dòng nguồn cho sản phẩm.',
      INDEX_NOT_READY: 'Chưa có chỉ mục dự báo phù hợp. Chạy npm run retail:inventory:forecast để tạo chỉ mục nghiên cứu.',
    }[p.status];
    return <p className="iv-note">Dự báo LightGBM chưa khả dụng. {reason}</p>;
  }
  const next = p.current.find(r => r.horizon === 1);
  const censor = next?.sensitivity;
  const availabilityFlag = p.target === 'NEXT_UNAVAILABLE_WEEK';
  const weekly = data.state.timePrecision === 'WEEK';
  const outcome = availabilityFlag ? review?.outcomes[0]?.availability : review?.outcomes[0]?.stock;
  const history = new Map(p.timeline.map(r => [r.day, r]));
  const start = data.history.findIndex(r => history.has(r.day));
  const rows = data.history.slice(start);
  return <section className="iv-panel">
    <div className="iv-bar">
      <h2><ChartNoAxesCombined size={19}/> Dự báo tại {asDate(data.asOf)}</h2>
      <span className="iv-note">LightGBM · Nghiên cứu hồi cứu</span>
    </div>
    {next && <div className="iv-duo">
      <div>
        <div className="iv-pair"><span>{availabilityFlag ? 'Nguy cơ có cờ thiếu hàng tuần tới' : weekly ?
          'Nguy cơ sổ về 0 tuần tới' : 'Nguy cơ số dư về 0 ngày mai'}</span>
          <b>{next.risk === null ? '—' : fmt(100 * next.risk, 3) + '%'}</b></div>
        {next.explanation ? <>
          <p>Hai yếu tố ảnh hưởng nhiều nhất tới điểm rủi ro</p>
          {next.explanation.drivers.map(d => <div key={d.feature} className="iv-pair">
            <span>{drivers[d.feature] ?? d.feature} · {fmt(d.value)}</span>
            <b>{d.logOdds > 0 ? 'Tăng' : d.logOdds < 0 ? 'Giảm' : 'Trung tính'}</b>
          </div>)}
          <p className="iv-note">So với mức nền của mô hình. Đây là liên hệ thống kê. Điểm rủi ro chưa được xác nhận cho vận hành hoặc kiểm tra kệ.</p>
        </> : <p>Chỉ chấm rủi ro chuyển trạng thái khi kỳ hiện tại có hàng.</p>}
        {review && next.risk !== null && <p className="iv-warning">Hậu kiểm kỳ kế tiếp · {outcome == null ? 'Thiếu kết quả' :
          availabilityFlag ? (outcome === 0 ? 'Có cờ thiếu hàng' : 'Có hàng') : 'Số tồn ' + fmt(outcome)}</p>}
      </div>
      {rows.length > 1 && <div>
        <InventoryPlot label="Mức bán dự báo cho kỳ tiếp theo theo từng ngày chốt" days={rows.map(r => r.day)} unit="Đơn vị bán"
          series={[{ name: 'Trung bình dự báo', color: 'inventory', values: rows.map(r => history.get(r.day)?.mean ?? null) },
            { name: 'Trung vị', color: 'traffic', dashed: true, values: rows.map(r => history.get(r.day)?.median ?? null) }]}/>
        <p className="iv-note">Mỗi điểm là dự báo tại ngày chốt cho {weekly ? 'tuần' : 'ngày'} tiếp theo.</p>
      </div>}
    </div>}
    {censor && <aside className="iv-warning" aria-label="Giới hạn của doanh số">
      <strong>Doanh số có thể bị giới hạn vì hết hàng</strong>
      <p>Đã bán {fmt(censor.observed)} đơn vị. Chưa biết mức cầu tối đa hoặc số lượt mua bị lỡ.</p>
      <p>{censor.scenario == null ? 'Chưa đủ kỳ tương tự để đưa ra kịch bản.' :
        'Nếu mức mua giống các kỳ còn hàng đã chọn, trung bình sẽ là ' + fmt(censor.scenario) + ' đơn vị.'}</p>
      <details><summary>Cách chọn kỳ để so sánh</summary>
        <p>Trong 28 kỳ trước, {censor.priorCount} kỳ có số bán và ghi nhận còn hàng.
          Có {censor.matched} kỳ bán ít nhất bằng mức kỳ này. Cần tối thiểu 14 kỳ có dữ liệu và 5 kỳ đạt mức bán.</p>
        <p>Kết quả chỉ để thử giả định. Số tồn khi chốt kỳ chưa chứng minh kệ luôn có hàng.
          Hệ thống giữ nguyên số liệu đã bán và không tự tăng lượng đặt.</p>
      </details>
    </aside>}
    <div className="iv-scroll"><table>
      <thead><tr><th>Thời hạn</th><th>Trung bình</th><th>Hai bước</th><th>Trung vị</th><th>Phân vị 10–90%</th>
        {review && <th>Đã bán · Hậu kiểm</th>}</tr></thead>
      <tbody>{p.current.map(row => <tr key={row.horizon}>
        <td>{row.horizon} {weekly ? 'tuần' : 'ngày'}</td><td>{fmt(row.point)}</td><td>{fmt(row.hurdle)}</td><td>{fmt(row.q50)}</td>
        <td>{fmt(row.q10)} – {fmt(row.q90)}</td>
        {review && <td>{fmt(row.horizon === 1 ? review.outcomes[0]?.sales ?? null : review.realizedSales)}</td>}
      </tr>)}</tbody>
    </table></div>
    <p className="iv-note">Đơn vị bán quan sát được. Mô hình hai bước ước tính khả năng có bán và lượng bán khi phát sinh.
      Các điểm nghiên cứu chưa dùng để đặt hàng hoặc xếp việc.</p>
    <details><summary>Phiên bản và cách tính</summary>
      <p>Ngày chốt là mốc cuối có thể dùng để huấn luyện. Chỉ chấm ba cửa sổ theo thời gian cho mỗi nguồn. Khoảng phân vị có thể lệch mức bao phủ dự kiến.</p>
      {p.current.map(row => <p key={row.horizon}>Hạn {row.horizon} kỳ · Chốt huấn luyện {asDate(row.cutoff)} · <code>{row.model}</code></p>)}
      {next?.explanation && <p>TreeSHAP theo log odds · Mức nền {fmt(next.explanation.base)} ·
        {next.explanation.drivers.map(d => ' ' + d.feature + ' ' + fmt(d.logOdds)).join(' · ')} · Còn lại {fmt(next.explanation.remainder)}</p>}
      <p>Chỉ mục <code>{p.checksum}</code></p>
    </details>
  </section>;
}

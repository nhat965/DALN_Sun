import { ChartNoAxesCombined } from 'lucide-react';
import { asDate, fmt, type Detail } from './contract';
import { InventoryPlot } from './InventoryPlot';

const drivers: Record<string, string> = {
  sales: 'Số bán đã ghi nhận', previousBalance: 'Số tồn kỳ trước', delta: 'Thay đổi tồn', residual: 'Dòng chưa giải thích',
  intervalAge: 'Số ngày từ khi bắt đầu khoảng tồn', coveredDays: 'Ngày có số tồn', salesDays: 'Ngày có số bán',
  conditionalSalesMean: 'Bán trung bình khi có số liệu', zeroDays: 'Ngày chốt tồn bằng 0',
  historyDays: 'Số ngày trong lịch sử', weekday: 'Thứ trong tuần (Chủ nhật = 0)',
  onHand: 'Số tồn', positiveStock: 'Còn hàng', cover: 'Tồn ghi nhận / mức bán trung bình 28 kỳ', nextCalendar: 'Vị trí trong chu kỳ lịch',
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

function IntervalRisk({ data }: { data: Detail }) {
  const r = data.balanceRisk!;
  if (r.status !== 'AVAILABLE') {
    const reason = {
      INELIGIBLE: 'Chỉ chấm ngày có số dư dương, có bán và không có dòng trả hoặc mâu thuẫn.',
      OUTSIDE_STUDY: 'Ngày này nằm ngoài ba kỳ được chấm.',
      INDEX_NOT_READY: 'Chỉ mục nghiên cứu chưa sẵn sàng. Có thể tạo bằng npm run retail:inventory:balance.',
    }[r.status];
    return <p className="iv-note">Chưa có điểm rủi ro số dư về 0. {reason} Set D thiếu căn cứ ước tính lượng bán cả ngày.</p>;
  }
  const prior = r.historical;
  const next = data.review?.outcomes[0];
  return <section className="iv-panel" aria-label="Điểm rủi ro số dư Set D">
    <div className="iv-bar">
      <h2>Khả năng số dư về 0 ở lần chốt ngày mai</h2>
      <span className="iv-note">LightGBM · Chỉ nghiên cứu</span>
    </div>
    <p>Chốt ngày {asDate(r.origin)} · Đơn vị là điểm trên thang 100. Điểm dùng để xếp hạng, chưa xác nhận là xác suất.</p>
    <div className="iv-duo">
      <div>
        <div className="iv-pair"><span>Điểm rủi ro</span><b>{fmt(100*r.risk)}/100</b></div>
        <div className="iv-pair"><span>Đối chứng chỉ dùng số tồn</span><b>{fmt(100*r.baseline)}/100</b></div>
        <div className="iv-pair"><span>Ngưỡng nghiên cứu</span><b>{fmt(100*r.threshold)}/100</b></div>
        <p>{r.crossed ? 'Đạt ngưỡng nghiên cứu.' : 'Dưới ngưỡng nghiên cứu.'} Điểm không thay đổi ưu tiên công việc.</p>
      </div>
      <div>
        <p>Hai yếu tố ảnh hưởng nhiều nhất tới điểm</p>
        {r.explanation.drivers.map(d => <div className="iv-pair" key={d.feature}>
          <span>{drivers[d.feature] ?? d.feature} · {fmt(d.value)}</span>
          <b>{d.logOdds > 0 ? 'Tăng' : d.logOdds < 0 ? 'Giảm' : 'Trung tính'}</b>
        </div>)}
        <p>Trong {fmt(prior.evaluated)} ví dụ dùng chọn ngưỡng, có {fmt(prior.crossed)} lần đạt ngưỡng,
          trong đó {fmt(prior.hits)} lần số dư về 0 ngày sau.</p>
      </div>
    </div>
    <p className="iv-note">Chỉ xét ngày có bán và chốt tồn dương. Chưa biết số hàng trên kệ hay thời điểm hết trong ngày.
      Không dùng điểm này để suy ra nhu cầu hoặc số lượng nhập.</p>
    {data.review && <p className="iv-warning"><b>Hậu kiểm số dư Set D</b> ·
      {!next || next.stock === null || next.stock < 0 ? ' Không đủ số liệu để chấm.' :
        ' ' + asDate(next.day) + ' ghi nhận ' + fmt(next.stock) + ' đơn vị. ' +
          (r.crossed ? next.stock === 0 ? 'Tín hiệu đúng.' : 'Tín hiệu sai.' :
            next.stock === 0 ? 'Bỏ lỡ lần về 0.' : 'Dưới ngưỡng và số dư còn dương.')}</p>}
    <details><summary>Thời điểm, mô hình và dữ liệu đối chứng</summary>
      <p>Huấn luyện đến {asDate(r.trainingCutoff)}. Ngày lấy điểm để chọn ngưỡng từ {asDate(prior.first)} đến {asDate(prior.last)}.
        Kết quả dùng chọn ngưỡng đã biết đến {asDate(r.calibrationCutoff)} theo giả định chốt ngày.
        Đây là đánh giá trên chính dữ liệu chọn ngưỡng.</p>
      <p>Đối chứng dùng {fmt(r.support)} quan sát huấn luyện trong cùng nhóm số dư, có điều chỉnh về tỷ lệ chung.
        TreeSHAP giải thích điểm theo log odds. Các liên hệ chưa xác nhận nguyên nhân.</p>
      <p>Phiên bản {r.version} · Mô hình <code>{r.modelSha256}</code> · Chỉ mục <code>{r.checksum}</code></p>
    </details>
  </section>;
}

export function ForecastPanel({ data }: { data: Detail }) {
  if (data.state.datasetId === 'bhagwati') return <p className="iv-note">Chỉ ước tính số bán theo lịch sử của mã hàng. Không có nhãn tồn để chấm rủi ro.</p>;
  if (data.balanceRisk) return <IntervalRisk data={data}/>;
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

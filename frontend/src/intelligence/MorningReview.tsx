import { useState } from 'react';
import study from '../../../reports/tasks/retail_morning_v3/hourly.json';
import stock from '../../../reports/tasks/retail_morning_v3/daily.json';
import { amount, dateLabel, pct, quantity } from './format';
import './morning.css';

const names = {
  P0: 'Đầu ngày', P1: 'Chia đều', P2: 'Lịch sử', P3: 'Thích nghi', P4: 'Mở lượt theo rủi ro',
};
const groups: Record<string, string> = {
  floor10: 'Mở 10 lượt', floor4: 'Mở ít nhất 4 lượt', floor2: 'Mở ít nhất 2 lượt', fallback: 'Thiếu lịch sử',
};
const windows = [
  { label: 'Cả 8 tuần', view: study.total },
  ...study.weeks.map(w => ({ label: 'Tuần từ ' + dateLabel(w.start), view: w })),
  ...Object.entries(study.groups).map(([name, view]) => ({ label: groups[name], view })),
];
const signed = (n: number) => (n > 0 ? '+' : '') + quantity(n);
const bound = (v: typeof study.dailyIntervals.morningLost) =>
  amount(v.mean) + ' [' + amount(v.lower) + ' đến ' + amount(v.upper) + ']';

export default function MorningReview() {
  const [index, select] = useState(0);
  const { view } = windows[index];
  const { P0, P4 } = view.arms;
  const ci = study.dailyIntervals;
  const maximum = Math.max(...study.weeks.map(w => w.morningLost / w.storeDays), 0.02);
  const d = stock.intervalCoverageD;
  return <div className="ri ri-morning">
    <section className="ri-sheet">
      <header className="ri-row">
        <h2>Phân bổ đầu ngày · P4 so với P0</h2>
        <label>Phạm vi <select value={index} onChange={e => select(Number(e.target.value))}>
          {windows.map(({ label }, i) => <option key={label} value={i}>{label}</option>)}
        </select></label>
      </header>
      <p>Hồi cứu FreshRetailNet-LT từ 14/04 đến 08/06/2025 · Tối đa 10 lượt mỗi cửa hàng mỗi ngày.</p>
      <p aria-live="polite">{quantity(view.stores)} cửa hàng · {quantity(view.storeDays)} ngày-cửa hàng · {quantity(view.episodes)} đợt đủ điều kiện</p>
      <div className="ri-morning-stats" aria-live="polite">
        <div>Báo sớm cả ngày<strong>{signed(P4.early - P0.early)}</strong></div>
        <div>Cảnh báo sai<strong>{signed(P4.false - P0.false)}</strong></div>
        <div>Cơ hội sáng bị mất<strong>{quantity(view.morningLost)}</strong></div>
        <div>Cơ hội sáng có thêm<strong>{quantity(view.morningGained)}</strong></div>
      </div>
      <p className="ri-review-note">Giữ P0 mặc định. Trên cả 8 tuần, cận trên 95% của số cơ hội sáng bị mất là {amount(ci.morningLost.upper)} mỗi ngày-cửa hàng, vượt giới hạn 0,02.</p>
      <div className="ri-scroll" tabIndex={0} role="region" aria-label="So sánh năm chính sách">
        <table>
          <thead><tr><th>Chính sách</th><th>Đã cấp</th><th>Đúng sớm</th><th>Đúng sát</th>
            <th>Sai/ngày</th><th>Độ chính xác</th><th>Độ bao phủ</th></tr></thead>
          <tbody>{Object.entries(view.arms).map(([arm, r]) =>
            <tr key={arm}><th scope="row">{arm} · {names[arm as keyof typeof names]}</th>
              <td>{quantity(r.issued)}</td><td>{quantity(r.early)}</td><td>{quantity(r.near)}</td>
              <td>{amount(r.false / view.storeDays)}</td><td>{pct(r.issued ? (r.early+r.near)/r.issued : null)}</td>
              <td>{pct(view.episodes ? (r.early+r.near)/view.episodes : null)}</td></tr>)}</tbody>
        </table>
      </div>
      <details><summary>Cách mở lượt và tính kết quả</summary>
        <p>P4 đếm mỗi SKU có rủi ro tối đa một lần mỗi ngày trong tuần trước. Đến 70 lượt SKU-ngày mở 10 lượt, từ 71 đến 140 mở ít nhất 4, trên 140 mở ít nhất 2. Sau đó áp dụng lịch P2 nếu mức cấp lũy kế cao hơn. Thiếu lịch sử thì dùng P0.</p>
        <p>Báo sớm cách lần hết hàng đầu tiên 2–3 ô giờ. Báo sát cách 1 ô. Độ chính xác tính trên các lượt đã cấp, độ bao phủ tính trên số đợt đủ điều kiện. Các số liệu chỉ dùng nghiên cứu.</p>
      </details>
    </section>
    <div className="ri-grid">
      <section className="ri-sheet">
        <h2>Mất cơ hội buổi sáng theo tuần</h2>
        <p>Số đợt P0 báo sớm từ 06–11h mà P4 không báo sớm được trong ngày, tính trên mỗi ngày-cửa hàng. Chọn tuần để xem số liệu phía trên.</p>
        {study.weeks.map((w, i) => <button key={w.start} className="ri-week" type="button"
          aria-pressed={index === i+1} onClick={() => select(i+1)}>
          <span>{dateLabel(w.start).slice(0, 5)}</span>
          <span className="ri-track"><span style={{width: (100*w.morningLost/w.storeDays/maximum) + '%'}}/></span>
          <b>{amount(w.morningLost / w.storeDays)}</b>
        </button>)}
        <p>Chênh lệch P4 so với P0 trên cả 8 tuần, mỗi ngày-cửa hàng, kèm khoảng tin cậy 95% theo cụm cửa hàng.</p>
        <p>Báo sớm {bound(ci['P4-P0Early'])} · Báo sai {bound(ci['P4-P0False'])}</p>
      </section>
      <section className="ri-sheet">
        <h2>Đối chiếu tồn kho theo ngày</h2>
        <p>Nguồn riêng · {quantity(stock.rows)} dòng · Không dùng để gán nhãn hết hàng theo giờ.</p>
        <p><b>Bộ C · {stock.dailyC.stores} cửa hàng.</b> Có {quantity(stock.dailyC.zeroOnHandWithSales)} ngày-SKU tại cửa hàng ghi nhận bán dương và tồn bằng 0 trong cùng ngày.</p>
        <p><b>Bộ D · {stock.salesD.stores} cửa hàng.</b> Trong {quantity(stock.salesKeysD)} khóa cửa hàng–SKU–kênh–ngày có giao dịch, {quantity(d.missing)} khóa thiếu khoảng tồn tương ứng. Giữ trạng thái chưa rõ cho các khóa này.</p>
        <details><summary>Nguồn và giới hạn</summary>
          <p>Jimmy Smith, bản Parquet của <a href="https://huggingface.co/datasets/LemeBase/hackathon-retail-sets">LemeBase</a>, tổng hợp lại theo ngày. Mô hình từ 50K, hồi cứu trên tập train của <a href="https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT">Dingdong-Inc</a>. <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</p>
          <p>Chưa kiểm định tại cửa hàng triển khai. Các nguồn độc lập về xử lý, chưa xác nhận danh tính cửa hàng giữa các bộ.</p>
        </details>
      </section>
    </div>
  </div>;
}

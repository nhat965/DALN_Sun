import { ChartNoAxesCombined, Database } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { ErrorState, Loading } from '../ui/primitives';
import { evaluation, getStudy, type Horizon, type Overview } from './api';
import { amount, dateLabel, horizonLabel, method, pct, quantity } from './format';

export function StudyReview({ study, horizon, capacity }: { study: Overview; horizon: Horizon; capacity: number | null }) {
  const params = new URLSearchParams({ horizon, view: 'review', revision: study.revision, model: study.modelVersion });
  const report = useQuery({ queryKey: ['retail-intelligence', 'evaluation', params.toString()],
    queryFn: ({ signal }) => getStudy('evaluation', evaluation, params.toString(), signal, study), retry: false });
  if (report.isError) return <ErrorState error={new Error('Chưa tải được kết quả hậu kiểm.')} onRetry={() => report.refetch()}/>;
  if (!report.data) return <Loading label="Đang đọc kết quả hậu kiểm…"/>;
  const { models, chosen, quality, episodes, policies, start, end, total } = report.data;
  const active = policies.find(p => p.capacity === capacity);
  return <>
    <section className="ri-sheet ri-eval" aria-label="So sánh mô hình">
      <header className="ri-row"><h2><ChartNoAxesCombined size={19}/>So sánh mô hình</h2>
        <strong>{horizonLabel(+horizon)}</strong></header>
      <p className="ri-caption">Toàn bộ tập đánh giá {dateLabel(start)} – {dateLabel(end)} · {quantity(models[0].n)} mốc
        có hàng đủ nhãn, {quantity(models[0].positives)} mốc dẫn đến hết hàng. Mô hình được chọn từ tập huấn luyện.</p>
      <div className="ri-scroll"><table>
        <thead><tr><th>Phương pháp</th><th>PR-AUC</th><th>Precision</th><th>Recall</th>
          <th>F1</th><th>Brier</th><th>ECE</th><th>Báo trước¹</th><th>Sai/ngày²</th><th>Suy luận³</th></tr></thead>
        <tbody>{models.map(model => <tr key={model.name} className={model.name === chosen ? 'ri-chosen' : ''}>
          <th>{method(model.name)}{model.name === chosen && <small>Đã chọn</small>}</th>
          <td><span className="ri-bar"><span style={{ width: (model.prAuc ?? 0) * 100 + '%' }}/>{amount(model.prAuc)}</span></td>
          <td>{pct(model.precision)}</td><td>{pct(model.recall)}</td><td>{amount(model.f1)}</td>
          <td>{amount(model.brier)}</td><td>{pct(model.ece)}</td><td>{amount(model.medianLeadBuckets)}</td>
          <td>{amount(model.falseSignalsPerStoreDay)}</td><td>{amount(model.seconds)} s</td>
        </tr>)}</tbody>
      </table></div>
      <p className="ri-mini">¹ Trung vị số ô giờ tới nhãn hết hàng. ² Tín hiệu sai mỗi cửa hàng mỗi ngày, trước khi lọc trùng.
        ³ Thời gian tính điểm cho {quantity(models[0].rows)} mốc. PR-AUC dùng average precision. ECE dùng 10 khoảng.</p>
      <p className="ri-caption">{quantity(episodes.allEpisodes)} đợt hết hàng, gồm {quantity(episodes.firstReachable)} đợt có thể báo trước đầu tiên,{' '}
        {quantity(episodes.additionalEvents)} đợt khác cùng khoảng dự báo và {quantity(episodes.noEligibleOrigin)} đợt thiếu mốc đủ điều kiện.</p>
    </section>
    <section className="ri-sheet ri-eval" aria-label="So sánh chính sách">
      <h2>Khối lượng rà soát theo giới hạn mỗi ngày</h2>
      <p className="ri-caption">Dự báo 3 giờ · {quantity(policies[0].days)} ngày-cửa hàng. Xét từng giờ theo thứ tự,
        ưu tiên điểm cao trong cùng giờ. Mỗi cảnh báo chỉ tính đợt đầu tiên.</p>
      <div className="ri-scroll"><table>
        <thead><tr><th>Chính sách</th><th>Việc/ngày</th><th>Sai/ngày</th><th>Precision</th><th>Đợt được báo</th>
          <th>Recall theo đợt</th><th>Bỏ sót¹</th><th>Trùng</th></tr></thead>
        <tbody>{policies.map(p => <tr key={String(p.capacity)} className={p === active ? 'ri-chosen' : ''}>
          <th>{p.capacity === null ? 'Theo ngưỡng' : p.capacity === 0 ? 'Không báo' : 'Tối đa ' + p.capacity}</th>
          <td>{amount(p.alertsPerStoreDay)}</td><td>{amount(p.falseAlertsPerStoreDay)}</td><td>{pct(p.precision)}</td>
          <td>{quantity(p.hits)}</td><td>{pct(p.episodeRecall)}</td><td>{quantity(p.missedReachable)}</td><td>{p.duplicates}</td>
        </tr>)}</tbody>
      </table></div>
      {active && active.hits > 0 && <div className="ri-workload">
        <p><strong>{capacity === null ? 'Theo ngưỡng' : 'Tối đa ' + capacity} · {quantity(active.hits)} đợt được báo trước</strong>
          {capacity !== null && <> · Đã dùng hết giới hạn trong {quantity(active.exhaustedDays)}/{quantity(active.days)} ngày-cửa hàng.</>}</p>
        <div>{[active.lead1, active.lead2, active.lead3].map((n, i) => <span key={i}>
          <strong>{pct(n / active.hits)}</strong> trước {i + 1} ô
          <meter min={0} max={active.hits} value={n} aria-label={'Báo trước ' + (i + 1) + ' ô'}/>
          {quantity(n)} đợt
        </span>)}</div>
        <p className="ri-caption">Dự báo lập cuối ô. Với {quantity(active.lead1)} lần báo trước 1 ô,
          ô tiếp theo đã có nhãn hết hàng. Không có ô trọn vẹn ở giữa để can thiệp.</p>
      </div>}
      <p className="ri-mini">¹ Trong {quantity(policies[0].eligible)} đợt có thể báo trước. Chưa đo ảnh hưởng của việc kiểm tra hàng.</p>
    </section>
    <section className="ri-sheet ri-quality" aria-label="Chất lượng nguồn">
      <h2><Database size={17}/>Chất lượng toàn bộ dữ liệu</h2>
      <p className="ri-caption">{pct(quality.validFraction)} bản ghi hợp lệ. Có {quantity(total.businessHours)} ô giờ trong khung nghiên cứu,
        gồm {quantity(total.inStockZero)} ô không phát sinh bán dù có hàng và {quantity(total.salesWhileOut)} ô có bán dù nhãn là hết hàng.</p>
      <dl>{Object.entries({
        'Bản ghi trùng': quality.duplicates, 'Ngày thiếu': quality.missingDays, 'Giờ thiếu': quality.missingHours,
        'Nhãn chưa rõ': quality.unknownStock, 'Lệch bộ đếm': quality.counterMismatches, 'Khóa trùng giữa hai tập': quality.overlapKeys,
        'Đợt hết hàng': total.episodes, 'Lần có lại': total.recoveries,
      }).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{quantity(v)}</dd></div>)}</dl>
      <p className="ri-caption">Mỗi ngày tách riêng. {quantity(total.leftCensored)} đợt đã hết từ ô 06h, chưa biết giờ bắt đầu.
        Nhãn có lại không xác nhận lúc nhập kho.</p>
    </section>
  </>;
}

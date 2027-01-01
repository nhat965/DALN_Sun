import { useState } from 'react';
import { StudyCapacity } from './AllocationCapacity';
import { TimingComparison } from './TimingComparison';
import { priorLoadBin, type AllocationResult, type AllocationStudy, type EpisodeView, type PairedResults } from './allocationApi';
import { amount, dateLabel, pad, quantity } from './format';

const metrics = { alarms: 'Cảnh báo', missed: 'Bỏ sót', budget: 'Ngân sách' };
type View = keyof typeof metrics;
const decimals = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 5, signDisplay: 'exceptZero' });
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 2 });
type Arm = PairedResults['summary'][number];
type Measure = [string, (arm: Arm, index: number) => string];
const measures: Record<View, Measure[]> = {
  alarms: [
    ['Lượt cấp', s => quantity(s.issued)], ['Đúng sớm', s => quantity(s.early)], ['Sát giờ', s => quantity(s.near)],
    ['Báo sai', s => quantity(s.false)], ['Sai/ngày', s => amount(s.false/s.days)],
    ['Precision', s => percent.format(s.precision)], ['Recall', s => percent.format(s.recall)],
  ],
  missed: [
    ['Dưới ngưỡng', s => quantity(s.below)], ['Chặn trùng', s => quantity(s.cooldown)],
    ['Giữ lượt', s => quantity(s.deferred)], ['Hết lượt', s => quantity(s.budgetMiss)],
    ['Tổng bỏ sót', s => quantity(s.missed)],
  ],
  budget: [
    ['Việc/ngày', s => amount(s.issued/s.days)], ['Ngày im lặng', s => quantity(s.idleDays)],
    ['Ô hết lượt', s => s.medianExhaustedHour === null ? '—' : pad(s.medianExhaustedHour)+'h'],
  ],
};

function Intervals({ rows, metric }: { rows: Arm[]; metric: 'early' | 'false' }) {
  const results = rows.flatMap(s => s.versusP0 ? [{ policy: s.policy, ...s.versusP0[metric] }] : []);
  const limits = results.flatMap(x => [...x.ci95, x.perDay]);
  const low = Math.min(0, ...limits), high = Math.max(0, ...limits);
  const pos = (n: number) => 6 + 88*(n - low)/(high - low || 1);
  const zero = pos(0)+'%';
  return <figure className="al-interval">
    <figcaption>{metric === 'early' ? 'Đúng sớm mỗi ngày · Tăng có lợi' : 'Báo sai mỗi ngày · Giảm có lợi'}</figcaption>
    <div className="al-zero" aria-hidden="true"><span style={{ left: zero }}>0</span></div>
    {results.map(({ policy, perDay, ci95: [lo,hi] }) =>
      <div className="al-ci" key={policy} data-primary={policy === 'P2'}>
        <b>{policy}</b>
        <span className="al-ci-plot" aria-hidden="true" data-certain={metric === 'early' ? lo > 0 : hi <= 0}>
          <i style={{ left: zero }}/><em style={{ left: pos(lo)+'%', width: (pos(hi)-pos(lo))+'%' }}/>
          <strong style={{ left: pos(perDay)+'%' }}/>
        </span>
        <span className="al-ci-value">{decimals.format(perDay)}
          <small>[{decimals.format(lo)} đến {decimals.format(hi)}]</small>
        </span>
      </div>)}
  </figure>;
}

const loadLabels = { atMostK: '≤ 10', oneToTwoK: 'Trên 10 đến 20', overTwoK: '> 20' };
const shortRate = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3, signDisplay: 'exceptZero' });
function LoadComparison({ report, prior }: { report: AllocationStudy; prior: AllocationResult['prior'] }) {
  const study = report.priorLoad;
  if (study.status !== 'AVAILABLE') return <p className="ri-caption">{study.status === 'NOT_RUN'
    ? 'Chưa phân nhóm theo số SKU tuần trước.' : 'Chưa xác minh được bảng phân nhóm theo tuần trước.'}</p>;
  const selected = priorLoadBin(prior.daySkus);
  const row = study.rows.find(r => r.key === selected)!;
  const interval = (m: typeof row.early) => '[' + m.ci95.map(n => decimals.format(n)).join(' đến ') + ']';
  return <section className="al-load" aria-label="Phân nhóm theo tuần trước">
    <h3>Tuần trước có bao nhiêu SKU đạt ngưỡng mỗi ngày?</h3>
    <p>CH {report.storeReview.store} · {dateLabel(prior.first)} – {dateLabel(prior.last)} · Trung bình
      {' '}<b>{amount(prior.daySkus/7)} SKU/ngày</b>. Mỗi SKU chỉ tính một lần trong ngày dù nhiều ô đạt ngưỡng.</p>
    <table className="al-summary">
      <caption>Phân tích thăm dò trên 50K · P2 trừ P0 mỗi ngày-cửa hàng</caption>
      <thead><tr><th scope="col">SKU/ngày</th><th scope="col">Ngày-CH</th><th scope="col">P0 đủ 10</th>
        <th scope="col">Δ sớm</th><th scope="col">Δ sai</th></tr></thead>
      <tbody>{study.rows.map(x => <tr key={x.key} data-active={x.key === selected}>
        <th scope="row">{loadLabels[x.key]}{x.key === selected && <small>Đang xem</small>}</th>
        <td>{quantity(x.days)}</td><td>{percent.format(x.full/x.days)}</td>
        <td>{shortRate.format(x.early.perDay)}</td><td>{shortRate.format(x.false.perDay)}</td>
      </tr>)}</tbody>
    </table>
    <p>Nhóm đang xem có {quantity(row.stores)} cửa hàng. P0 dùng đủ 10 lượt trong {quantity(row.full)} ngày-cửa hàng.
      Khoảng tin cậy 95% cho chênh lệch báo sớm là {interval(row.early)}, cho báo sai là {interval(row.false)}.</p>
    <p>{quantity(study.switchingStores)} cửa hàng đổi nhóm giữa các tuần.
      Các mức trung bình này không dự báo số lượt hôm nay và không thay đổi chính sách.</p>
  </section>;
}

export function AllocationComparison({ report, inspectMiss, compare, prior }: {
  prior: AllocationResult['prior'];
  report: AllocationStudy; inspectMiss: (filter: EpisodeView) => void; compare: string;
}) {
  const [transfer, setTransfer] = useState(false);
  const [view, setView] = useState<View>('alarms');
  const lt = transfer && report.transfer.status === 'AVAILABLE' ? report.transfer : null;
  const { summary, coverage: c, paired, delta, hourly } = lt ?? report;
  const days = summary[0].days;
  const train = report.group === 'development' ? 'Phát triển' : 'Hồi cứu';
  const period = lt ? 'LT · Từ '+dateLabel(lt.start)+' · 7 ngày' :
    report.group === 'development' ? '50K · 02–22/05/2024' : '50K · 06–19/06/2024';
  const rows = [...measures[view]];
  if (view === 'budget') rows.push(['Đủ 10 lượt', (_,i) => quantity(hourly[i].fullDays)],
    ['Đủ đến ô 12', (_,i) => quantity(hourly[i].fullBy12)]);
  return <div className="al-comparison">
    <div className="ri-row">
      <div role="status"><b>{period} · {quantity(days)} ngày-cửa hàng</b>
        <p>{quantity(c.reachable)} trong {quantity(c.allEpisodes)} đợt có thể báo.</p>
      </div>
      {report.transfer.status === 'AVAILABLE' && <div className="ri-switch" role="group" aria-label="Mẫu so sánh chính sách">
        <button type="button" aria-pressed={!lt} onClick={() => setTransfer(false)}>50K · {train}</button>
        <button type="button" aria-pressed={!!lt} onClick={() => setTransfer(true)}>LT · Kỳ mới</button>
      </div>}
    </div>
    {lt && <p>LT có danh mục riêng. Các mã cửa hàng và SKU đang phát lại chỉ thuộc 50K.</p>}
    <div className="al-counts" role="group" aria-label="Cách đọc kết quả">
      {(Object.keys(metrics) as View[]).map(k => <button type="button" key={k}
        aria-pressed={view === k} onClick={() => setView(k)}>{metrics[k]}</button>)}
    </div>
    <table className="al-summary">
      <caption>{metrics[view]} · {period}</caption>
      <thead><tr><th scope="col">Chỉ số</th>{summary.map(x => <th key={x.policy} scope="col">{x.policy}</th>)}</tr></thead>
      <tbody>{rows.map(([label, render]) => <tr key={label}><th scope="row">{label}</th>
        {summary.map((x,i) => <td key={x.policy}>{render(x,i)}</td>)}</tr>)}</tbody>
    </table>
    {view === 'alarms' && <p>Đúng sớm khi còn ít nhất một ô trọn vẹn trước nhãn hết hàng đầu tiên.
      Precision tính trên lượt đã cấp. Recall tính trên các đợt có thể báo.</p>}
    {view === 'missed' && <>
      <p>Chỉ tính một lần cho mỗi đợt bị bỏ sót. Nếu giữ lượt rồi báo được ở ô sau, đợt đó không tính vào hàng “Giữ lượt”.</p>
      <p>Các đợt không thể báo gồm {quantity(c.opening)} đợt đã hết lúc mở cửa, {quantity(c.noOrigin)} đợt thiếu mốc phù hợp,
        {' '}{quantity(c.notFirst)} đợt đến sau đợt đầu trong cửa sổ và {quantity(c.incompleteEpisodes)} đợt thiếu nhãn.</p>
      {!lt && compare !== 'P0' && <button className="ri-link al-miss-link" type="button" onClick={() => inspectMiss('B-DEFERRED')}>
        Xem các đợt {compare} bỏ vì giữ lượt tại CH {report.storeReview.store} · {dateLabel(report.date)}
      </button>}
    </>}
    {view === 'budget' && <p>Ô hết lượt là trung vị trong những ngày dùng đủ 10 lượt. “Đủ đến ô 12” đếm các ngày
      dùng hết 10 lượt trước hoặc ngay cuối ô 12–13h. Một ngày im lặng không có việc nào.</p>}
    {!lt && view !== 'budget' && <TimingComparison report={report} compare={compare} inspect={inspectMiss}/>}
    {view === 'budget' && !lt && <>
      <StudyCapacity report={report}/>
      <LoadComparison report={report} prior={prior}/>
    </>}
    <h3>Chênh lệch với P0 trên cùng ngày-cửa hàng</h3>
    <p>P2 là so sánh chính. Trong cả kỳ, số đợt báo sớm thay đổi {decimals.format(delta.early.delta)} và
      số báo sai thay đổi {decimals.format(delta.false.delta)}. P1 và P3 là so sánh phụ.</p>
    <div className="al-intervals">
      <Intervals rows={summary} metric="early"/><Intervals rows={summary} metric="false"/>
    </div>
    <p>Chấm tròn là chênh lệch mỗi ngày-cửa hàng. Đoạn ngang là khoảng tin cậy 95% khi lấy mẫu lại
      2.000 lần theo cửa hàng. Khoảng chứa 0 chưa cho thấy thay đổi rõ ràng. Mỗi biểu đồ dùng thang riêng.</p>
    <p>P0 và P2 cùng bắt {quantity(paired.both)} đợt. Riêng P2 bắt {quantity(paired.p2Only)} đợt,
      riêng P0 bắt {quantity(paired.p0Only)} đợt. Cả hai bỏ sót {quantity(paired.neither)} đợt.</p>
    <p>Trong các đợt cùng được báo, chuyển từ P0 sang P2 có {quantity(paired.nearToEarly)} đợt
      từ sát giờ thành sớm và {quantity(paired.earlyToNear)} đợt từ sớm thành sát giờ.</p>
  </div>;
}

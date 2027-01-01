import { useState } from 'react';
import { earlyCauses, earlyQualified, reasons, tailKeys, tailLabels, type AllocationStudy, type EpisodeView } from './allocationApi';
import { dateLabel, pct, quantity } from './format';

const views = { near: 'Đã báo sát giờ', missed: 'Đã bỏ sót', false: 'Đã báo sai' };
type View = keyof typeof views;

function SameHourChecks({ data, active }: { data: AllocationStudy['contention']; active: 'near' | 'missed' }) {
  if (data.status !== 'AVAILABLE') return data.status === 'NOT_RUN' ? null :
    <p>Chưa xác minh được các lượt cùng ô với mốc giữ của P2.</p>;
  const { near, missed, hours } = data;
  const total = near.issuedAnyFalse + missed.issuedAnyFalse;
  return <details className="al-contend">
    <summary>Lúc P2 giữ lượt, SKU nào khác được cấp trong cùng ô?</summary>
    <p>Mỗi đợt tính ở lần cuối P2 giữ lượt tại mốc đủ sớm. Nhiều đợt có thể cùng rơi vào một ô.</p>
    <table className="al-summary">
      <caption>P2 · Các đợt giữ lượt ở mốc sớm</caption>
      <thead><tr><th scope="col">Lượt P2 cùng ô</th><th scope="col">Báo sát</th>
        <th scope="col">Bỏ sót</th><th scope="col">Số ô</th></tr></thead>
      <tbody>{([['noneIssued', 'Không cấp thêm'], ['issuedAllHit', 'Cấp và đều đúng'],
        ['issuedAnyFalse', 'Có báo sai']] as const).map(([k,label]) =>
        <tr key={k}><th scope="row">{label}</th>
          <td data-active={active === 'near'}>{quantity(near[k])}</td>
          <td data-active={active === 'missed'}>{quantity(missed[k])}</td>
          <td>{quantity(hours[k])}</td>
        </tr>)}</tbody>
    </table>
    <p>Hai cột đầu đếm đợt. Cột cuối đếm mỗi cửa hàng, ngày và ô giờ một lần.
      Có {quantity(total)} đợt trùng ô với ít nhất một báo sai. Nếu mỗi đợt và mỗi báo sai chỉ ghép một lần
      trong cùng ô, có {quantity(data.pairs)} cặp.</p>
    <p>Chưa thể biết đổi thứ tự có giúp báo sớm hơn. Đổi một lượt còn có thể thay đổi việc chặn trùng
      ở các ô sau. Chọn mốc giữ của một SKU để xem các lượt đã cấp tại đó.</p>
  </details>;
}

export function TimingComparison({ report, compare, inspect }: {
  report: AllocationStudy; compare: string; inspect: (filter: EpisodeView) => void;
}) {
  const [kind, change] = useState<View>('near');
  const t = report.timing;
  if (t.status !== 'AVAILABLE') return <p className="ri-caption">{t.status === 'NOT_RUN'
    ? 'Chưa có đủ bảng thời điểm của các tuần đang xem.' : 'Chưa xác minh được phân tích thời điểm.'}</p>;
  const { rows } = t;
  const reference = rows[2];
  const total = report.summary[2];
  const late = kind === 'false';
  const { NEXT_SLOT: fourth, CLOSED: closed, UNKNOWN: unknown } = reference.false;
  const extra = total.false - closed - unknown;
  const qualified = total.early + earlyQualified(reference.near) + earlyQualified(reference.missed);
  const title = late ? 'Sau kỳ dự báo' : 'Tại mốc sớm';
  return <details className="al-timing">
    <summary>Vì sao cảnh báo sát giờ, bỏ sót hoặc sai kỳ?</summary>
    <div className="al-counts" role="group" aria-label="Phân tích thời điểm">
      {(Object.keys(views) as View[]).map(v => <button key={v} type="button"
        aria-pressed={v === kind} onClick={() => change(v)}>{views[v]}</button>)}
    </div>
    <table className="al-summary">
      <caption>{views[kind]} · Thăm dò trên 50K · {quantity(total.days)} ngày-cửa hàng</caption>
      <thead><tr><th scope="col">{title}</th>{rows.map(r => <th scope="col" key={r.policy}>{r.policy}</th>)}</tr></thead>
      <tbody>{kind === 'false' ? tailKeys.map(k => <tr key={k}><th scope="row">{tailLabels[k]}</th>
        {rows.map(r => <td key={r.policy}>{quantity(r.false[k])}</td>)}</tr>) :
        earlyCauses.map(k => <tr key={k}><th scope="row">{reasons[k]}</th>
          {rows.map(r => <td key={r.policy}>{quantity(r[kind][k])}</td>)}</tr>)}</tbody>
      <tfoot><tr><th scope="row">Tổng</th>{report.summary.map(s => <td key={s.policy}>{quantity(s[kind])}</td>)}</tr></tfoot>
    </table>
    {kind === 'false' ? <>
      <p>P2 có {quantity(fourth)} trên {quantity(extra)} báo sai với đủ dữ liệu theo dõi thêm
        {' '}({extra ? pct(fourth/extra) : '—'}) gặp nhãn hết ngay ô thứ tư. Loại {quantity(closed)} lượt kết thúc sát giờ đóng
        {unknown ? ' và '+quantity(unknown)+' lượt thiếu nhãn' : ''} khỏi mẫu số này. Tất cả vẫn tính là báo sai.</p>
      <p>Chọn “Lượt đã cấp” để xem từng SKU và nhãn sau kỳ dự báo trong ngày đang phát.</p>
    </> : <>
      <p>P2 giữ lượt ở mốc sớm trong <b>{quantity(reference[kind].DEFERRED)} trên {quantity(total[kind])}</b> đợt
        {' '}{kind === 'near' ? 'báo sát giờ' : 'bỏ sót'}. Chỉ xét ô cách nhãn hết đầu tiên 2 hoặc 3 ô.
        Nếu có nhiều lý do, ưu tiên giữ lượt, hết lượt, chặn trùng rồi dưới ngưỡng.</p>
      <p>Ở cả bốn chính sách, {quantity(qualified)} trong {quantity(report.coverage.reachable)} đợt có thể báo
        đã có điểm đạt ngưỡng đủ sớm. Các SKU vẫn cạnh tranh cùng 10 lượt.</p>
      <SameHourChecks data={report.contention} active={kind}/>
      {compare !== 'P0' && <button type="button" className="ri-link al-miss-link"
        onClick={() => inspect(kind === 'near' ? 'B.NEAR.DEFERRED' : 'B.MISSED.DEFERRED')}>
        {compare} giữ lượt ở mốc sớm · CH {report.storeReview.store} · {dateLabel(report.date)}
      </button>}
    </>}
  </details>;
}

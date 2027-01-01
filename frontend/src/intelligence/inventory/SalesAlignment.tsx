import { useState } from 'react';
import { asDate, fmt, type Detail, type Navigate } from './contract';
import { resetFilters } from './Catalog';

type Comparison = NonNullable<NonNullable<Detail['alignment']>['comparison']>;
function ComparisonByDate({ data }: { data: Extract<Comparison, { status: 'DIAGNOSTIC' }> }) {
  const rows = data.examples;
  const [selected, select] = useState(rows.at(-1)?.day);
  const current = rows.find(row => row.day === selected) ?? rows.at(-1);
  if (!current) return null;
  const supported = rows.filter(row => row.multiple !== null);
  const matched = supported.filter(row => row.matches);
  const large = matched.filter(row => row.multiple !== null && row.multiple > 1).length;
  return <>
    {large > 0 && <p><strong>{large} kỳ giảm theo bội số lớn hơn 1</strong> giống các cửa hàng khác trong ngày.
      Cần xác minh cách cộng số tồn theo kỳ trước khi dùng ngưỡng hay mô phỏng.</p>}
    <details className="iv-compare-day">
      <summary>So với cửa hàng khác cùng ngày</summary>
      {supported.length > 0 ? <p>Khớp ở {matched.length}/{supported.length} kỳ có bội số phổ biến.
        {rows.length > supported.length && <> Còn {rows.length - supported.length} kỳ chưa đủ căn cứ so sánh.</>}</p> :
        <p>Chưa đủ căn cứ so sánh ở cả {rows.length} kỳ.</p>}
      <label>Ngày bán cần so sánh
        <select value={current.day} onChange={e => select(e.target.value)}>
          {rows.map(row => <option key={row.day} value={row.day}>{asDate(row.day)}</option>)}
        </select>
      </label>
      <div role="status">
        <p>Mã đang xem bán {fmt(current.sales)}, tồn {current.drop === 0 ? 'không đổi' :
          <>{current.drop < 0 ? 'tăng' : 'giảm'} {fmt(Math.abs(current.drop))}</>}.</p>
        {current.multiple === null ? <p>Chưa có bội số đủ căn cứ trong {fmt(current.peers)} trường hợp khác.</p> :
          <p>{fmt(current.supporting)}/{fmt(current.peers)} trường hợp, từ {fmt(current.stores)} cửa hàng,
            giảm tồn {current.multiple === 1 ? 'đúng bằng lượng bán' : <>gấp <strong>{fmt(current.multiple)} lần</strong> lượng bán</>}.
            {' '}<strong>{current.matches ? 'Khớp với nhóm.' : 'Khác với nhóm.'}</strong></p>}
      </div>
      <p>So sánh trong cùng nguồn, kênh và ngày chốt. Loại cả cửa hàng và mã đang xem.
        Cần ít nhất 5 trường hợp, trên một nửa cùng bội số nguyên dương và có ít nhất 3 cửa hàng đồng thuận.</p>
      <p>Chỉ dùng để kiểm tra cách lập sổ. Hệ thống giữ nguyên số liệu và không quy đổi theo bội số.</p>
    </details>
  </>;
}

type Calendar = NonNullable<NonNullable<Detail['alignment']>['calendar']>;
function CalendarCheck({ data, navigate }: { data: Extract<Calendar, { status: 'EXPLORATORY' }>; navigate?: Navigate }) {
  const rows = data.examples;
  const [day, choose] = useState([...rows].reverse().find(r => r.boundary && r.changed)?.day ?? rows.at(-1)?.day);
  const row = rows.find(r => r.day === day);
  if (!row) return null;
  return <details className="iv-compare-day">
    <summary>Kiểm tra ảnh hưởng của ngày chốt sổ</summary>
    <p>Giả thuyết nghiên cứu · Một số biến động có thể liên quan đến chu kỳ kết sổ vào Chủ nhật cuối tháng.</p>
    <label>Ngày kiểm tra sổ
      <select value={row.day} onChange={e => choose(e.target.value)}>
        {rows.map(r => <option key={r.day} value={r.day}>{asDate(r.day)}</option>)}
      </select>
    </label>
    <div role="status">
      <p>{row.boundary ? 'Chủ nhật cuối tháng. ' : ''}Mã đang xem bán {fmt(row.sales)}, tồn {row.delta === 0 ?
        'không đổi' : (row.delta < 0 ? 'giảm ' : 'tăng ') + fmt(Math.abs(row.delta))}.</p>
      {row.matches !== null && <p>Còn {row.daysUntil} ngày đến mốc chốt giả định tiếp theo.
        {' '}Mức giảm {row.matches ? 'khớp' : 'không khớp'} với lượng bán nhân số ngày đó.</p>}
      {row.peers ? <p>Ở {fmt(row.stores)} cửa hàng khác cùng ngày, <strong>{fmt(row.count)}/{fmt(row.peers)}</strong>
        {row.sales ? ' trường hợp có bán khớp giả thuyết trên.' : ' trường hợp bán 0 vẫn thay đổi số tồn.'}</p> :
        <p>Không có trường hợp tương ứng ở cửa hàng khác.</p>}
    </div>
    <p>Chỉ tính các mã có đủ hai số tồn liền ngày và số bán, không có cờ trả hàng.
      Nếu nhiều mã cùng thay đổi, kiểm tra cách lập sổ trước khi tìm phiếu kho. Không dùng số ngày để quy đổi tồn.</p>
    {navigate && row.sales === 0 && row.changed && <button className="iv-link" onClick={() =>
      navigate({ ...resetFilters, tab: 'anomalies', date: row.day, sku: undefined, channel: undefined, origin: undefined,
        review: undefined, flow: 'changed-without-sales' }, true)}>
      Xem các mã tại cửa hàng cùng biến động ngày {asDate(row.day)}</button>}
  </details>;
}

export function SalesAlignment({ data, planning = false, navigate }: { data: Detail; planning?: boolean; navigate?: Navigate }) {
  const a = data.alignment;
  if (!a) return null;
  const last = a.latest;
  return <aside className={last ? 'iv-alignment iv-warning' : 'iv-alignment'} aria-label="Đơn vị bán và tồn">
    <b>{planning ? 'Giả định một đơn vị bán giảm một đơn vị tồn' : 'Đối chiếu lượng bán và số tồn'}</b>
    <p>{a.eligible ? <>Mức giảm tồn bằng lượng bán ở <strong>{a.exact}/{a.eligible} kỳ</strong> có bán,
      không có dòng trả và đủ hai số dư liên tiếp.</> : 'Chưa có kỳ bán đủ điều kiện để đối chiếu trong khoảng đang xem.'}</p>
    {last && <p>Gần nhất ngày {asDate(last.day)}, bán {fmt(last.sales)}, tồn từ {fmt(last.opening)} đến {fmt(last.closing)}.
      Cần kiểm tra quy cách đóng gói, thời điểm chốt và các dòng kho khác.</p>}
    {a.comparison?.status === 'DIAGNOSTIC' && <ComparisonByDate key={data.state.checksum + a.from} data={a.comparison}/>}
    {a.comparison?.status === 'INDEX_NOT_READY' && <p>Chưa có chỉ mục so sánh giữa các cửa hàng. Chạy <code>npm run retail:inventory:alignment</code>.</p>}
    {a.calendar?.status === 'EXPLORATORY' && <CalendarCheck key={data.state.checksum + '/calendar/' + a.from} data={a.calendar} navigate={navigate}/>}
    {a.calendar?.status === 'INDEX_NOT_READY' && <p>Thiếu chỉ mục theo ngày chốt. Chạy <code>npm run retail:inventory:calendar</code> để bổ sung.</p>}
    <details><summary>Cách đọc đối chiếu</summary>
      <p>{asDate(a.from)} – {asDate(a.through)} · Giảm nhiều hơn lượng bán ở {a.larger} kỳ, ít hơn ở {a.smaller} kỳ.</p>
      <p>Chưa xác minh hệ số quy đổi. Việc khớp số không chứng minh sổ đầy đủ. Chênh lệch cũng có thể đến từ phiếu nhập,
        xuất điều chuyển hoặc hàng hoàn. Không tự điều chỉnh số tồn.</p>
    </details>
  </aside>;
}

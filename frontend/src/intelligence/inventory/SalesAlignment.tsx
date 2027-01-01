import { asDate, fmt, type Detail } from './contract';

export function SalesAlignment({ data, planning = false }: { data: Detail; planning?: boolean }) {
  const a = data.alignment;
  if (!a) return null;
  const last = a.latest;
  return <aside className={last ? 'iv-alignment iv-warning' : 'iv-alignment'} aria-label="Đơn vị bán và tồn">
    <b>{planning ? 'Giả định một đơn vị bán giảm một đơn vị tồn' : 'Đối chiếu lượng bán và số tồn'}</b>
    <p>{a.eligible ? <>Mức giảm tồn bằng lượng bán ở <strong>{a.exact}/{a.eligible} kỳ</strong> có bán,
      không có dòng trả và đủ hai số dư liên tiếp.</> : 'Chưa có kỳ bán đủ điều kiện để đối chiếu trong khoảng đang xem.'}</p>
    {last && <p>Gần nhất ngày {asDate(last.day)}, bán {fmt(last.sales)}, tồn từ {fmt(last.opening)} đến {fmt(last.closing)}.
      Cần kiểm tra quy cách đóng gói, thời điểm chốt và các dòng kho khác.</p>}
    <details><summary>Cách đọc đối chiếu</summary>
      <p>{asDate(a.from)} – {asDate(a.through)} · Giảm nhiều hơn lượng bán ở {a.larger} kỳ, ít hơn ở {a.smaller} kỳ.</p>
      <p>Chưa xác minh hệ số quy đổi. Việc khớp số không chứng minh sổ đầy đủ. Chênh lệch cũng có thể đến từ phiếu nhập,
        xuất điều chuyển hoặc hàng hoàn. Không tự điều chỉnh số tồn.</p>
    </details>
  </aside>;
}

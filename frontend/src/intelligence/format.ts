import type { Outcome, Replay, Slot } from './api';

const format = (digits: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits });
const integer = format(0), decimal = format(3), rate = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 });
export const quantity = (value: number) => integer.format(value);
export const amount = (value: number | null) => value == null ? '—' : decimal.format(value);
export const pct = (value: number | null) => value == null ? '—' : rate.format(value);
export const pad = (hour: number) => String(hour).padStart(2, '0');
export const dateLabel = (iso: string) => iso.split('-').reverse().join('/');
const featureName: Record<string, string> = {
  slot: 'Ô giờ', weekday: 'Ngày trong tuần', sale: 'Mức bán ô này', lag1: 'Mức bán ô trước', lag2: 'Mức bán hai ô trước',
  velocity: 'Thay đổi mức bán', acceleration: 'Thay đổi tốc độ bán', mean3: 'Mức bán trung bình 3 ô',
  std3: 'Độ lệch chuẩn mức bán 3 ô', sinceSale: 'Số ô từ lần bán gần nhất', sinceOut: 'Số ô từ lần hết gần nhất',
  salesToDate: 'Mức bán lũy kế', priorOutToday: 'Số ô hết từ đầu ngày',
  priorMean7: 'Bán mỗi ô trong 7 ngày', sameSlotSale7: 'Bán cùng giờ trong 7 ngày',
  sameSlotOut7: 'Tỷ lệ hết cùng giờ trong 7 ngày', stockoutRate7: 'Tỷ lệ hết trong 7 ngày',
  priorMean28: 'Bán mỗi ô trong 28 ngày', sameSlotOut28: 'Tỷ lệ hết cùng giờ trong 28 ngày',
  stockoutRate28: 'Tỷ lệ hết trong 28 ngày', priorDayOut: 'Tỷ lệ hết hôm trước',
  sameSlotSaleYesterday: 'Mức bán cùng giờ hôm trước', salesVsUsual: 'Bán lũy kế so với mức tham chiếu',
  stockoutStarts7: 'Số đợt hết trong 7 ngày', pairRisk: 'Rủi ro lịch sử của SKU tại cửa hàng',
  slotRisk: 'Rủi ro lịch sử cùng giờ',
};
export function factors(local: Replay['explanation']) {
  return (local?.terms ?? []).map(({ feature, value, contribution }) => {
    let formatted = amount(value);
    if (feature === 'slot') formatted = pad(value + 6) + 'h';
    if (feature === 'weekday') formatted = value === 6 ? 'Chủ nhật' : 'Thứ ' + (value + 2);
    if ((feature === 'sinceSale' || feature === 'sinceOut') && value === 17) formatted = 'Chưa có trong ngày';
    if (/Risk|Rate|sameSlotOut|priorDayOut/.test(feature)) formatted = pct(value);
    if (feature === 'salesVsUsual') formatted += ' lần';
    return { label: featureName[feature] ?? feature, value: formatted,
      direction: contribution > 0 ? 'Tăng' : contribution < 0 ? 'Giảm' : 'Trung tính',
      change: (contribution > 0 ? '+' : '') + amount(contribution) };
  });
}
export const horizonLabel = (h: number) => h === 16 ? 'Ngày kế tiếp' : h + ' giờ tới';
export const availability = (value: Slot['status']) => ({
  IN_STOCK: 'Có hàng', OUT_OF_STOCK: 'Hết hàng', UNKNOWN: 'Chưa rõ', MISSING_DATA: 'Thiếu dữ liệu',
  NOT_OBSERVED: 'Ngoài khung giờ', HOLD_FOR_REVIEW: 'Cần đối chiếu',
})[value];
export const resultLabel = (v: Outcome | null) => {
  if (!v) return '—';
  if (v.status === 'HIT') return 'Hết sau ' + v.lead + ' ô';
  if (v.status === 'CLEAR') return 'Không hết';
  if (v.status === 'PENDING') return 'Đang chờ';
  return v.status === 'INCOMPLETE' ? 'Thiếu nhãn' : 'Chưa có ngày sau';
};
export const method = (name: string) => ({
  no_alert: 'Không cảnh báo', historical: 'Tần suất chung', hour: 'Theo giờ',
  pair: 'Theo cửa hàng và SKU', trend: 'Xu hướng bán', logistic: 'Hồi quy logistic',
  boost: 'LightGBM ngắn hạn', boost_history: 'LightGBM có lịch sử',
} as Record<string, string>)[name] ?? name;
export function describeSlot(t: Slot, riskText = pct(t.score)) {
  const messages = [pad(t.hour) + 'h', availability(t.status), 'Mức bán ' + amount(t.sale)];
  if (t.score !== null) messages.push('Rủi ro ' + riskText);
  if (t.alert) messages.push('Cảnh báo 3 giờ');
  if (t.events.includes('AVAILABILITY_RECOVERED')) messages.push('Có hàng trở lại');
  if (t.outcome) messages.push(resultLabel(t.outcome));
  return messages.join(' · ');
}

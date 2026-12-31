import type { Outcome, Slot } from './api';

const format = (digits: number) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: digits });
const integer = format(0), decimal = format(3), rate = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 });
export const quantity = (value: number) => integer.format(value);
export const amount = (value: number | null) => value == null ? '—' : decimal.format(value);
export const pct = (value: number | null) => value == null ? '—' : rate.format(value);
export const pad = (hour: number) => String(hour).padStart(2, '0');
export const dateLabel = (iso: string) => iso.split('-').reverse().join('/');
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
export function describeSlot(t: Slot) {
  const messages = [pad(t.hour) + 'h', availability(t.status), 'Mức bán ' + amount(t.sale)];
  if (t.score !== null) messages.push('Rủi ro ' + pct(t.score));
  if (t.alert) messages.push('Cảnh báo 3 giờ');
  if (t.events.includes('AVAILABILITY_RECOVERED')) messages.push('Có hàng trở lại');
  if (t.outcome) messages.push(resultLabel(t.outcome));
  return messages.join(' · ');
}

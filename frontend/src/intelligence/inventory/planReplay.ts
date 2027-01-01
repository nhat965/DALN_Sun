import { z } from 'zod';
import { asDate, type Detail } from './contract';

export const policies = { fixed: 'Đặt một lần hôm nay', reorder: 'Theo điểm đặt lại', minmax: 'Tối thiểu – tối đa',
  periodic: 'Kiểm tra định kỳ', safety: 'Dự trữ an toàn', forecast: 'Theo dự báo', quantile: 'Theo phân vị', none: 'Không bổ sung' };
export const options = { custom: 'Tự chọn chính sách và ngày giao', S1: 'Đặt theo ngưỡng cao hơn', S2: 'Tăng lượng đặt 50%', S3: 'Giao trễ 2 ngày', S4: 'Nhu cầu tăng 20%',
  S5: 'Khuyến mại 3 ngày', S6: 'Nguồn cung giảm 30%', S7: 'Dùng chính sách dự trữ an toàn cao hơn', S8: 'Đặt theo dự báo', S9: 'Tăng cầu và trễ giao' };
export const fields = {
  days: ['Thời gian (ngày)', 1, 90, '21'], leadTime: ['Giao sau (ngày)', 1, 30, '3'], quantity: ['Lượng đặt', 1, 100000, '10'],
  point: ['Điểm đặt lại', 0, 100000, '3'], safety: ['Tồn an toàn', 0, 100000, '1'], dailyDemand: ['Nhu cầu / ngày', 0, 10000, ''],
  minimum: ['Đặt ít nhất', 1, 100000, '1'], maximum: ['Đích tồn tối đa', 1, 500000, '20'],
  period: ['Chu kỳ (ngày)', 1, 30, '7'], capacity: ['Sức chứa kho', 1, 1000000, ''],
  variability: ['Trễ thêm tối đa (ngày)', 0, 7, '0'], samples: ['Số lần lấy mẫu', 1, 300, '1'],
  seed: ['Hạt giống lấy mẫu', 1, 2147483647, '2601'],
  holdingCost: ['Lưu kho / đơn vị / ngày', 0, 1000000, ''], shortageCost: ['Chi phí / đơn vị thiếu', 0, 1000000, ''],
  orderCost: ['Chi phí / đơn đặt', 0, 1000000, ''],
} as const;
export const defaults = () => Object.fromEntries(Object.entries(fields).map(([name, rules]) => [name, rules[3] as string]));

export const variantsFor = (policy: string) => Object.fromEntries(Object.entries({
  ...options, ...(policy === 'reorder' ? {} : { S1: 'Chuyển sang đặt theo ngưỡng cao hơn' }),
}).filter(([key]) =>
  (key !== 'S2' || ['fixed', 'safety', 'reorder'].includes(policy)) &&
  (policy !== 'none' || !['S3', 'S6', 'S9'].includes(key))));

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const policy = z.enum(Object.keys(policies) as (keyof typeof policies)[]);
const variant = z.enum(Object.keys(options) as (keyof typeof options)[]);
const assisted = z.strictObject({ statistic: z.enum(['point', 'q90']), index: digest, model: digest });
const alternative = z.strictObject({ policy, leadTime: z.number().int().min(1).max(30) });
const numbers = z.partialRecord(z.enum(Object.keys(fields) as (keyof typeof fields)[]), z.number().finite())
  .refine(values => (Object.keys(fields) as (keyof typeof fields)[]).every(k => {
    const [, min, max, initial] = fields[k];
    const n = values[k];
    if (n === undefined) return initial === '';
    return n >= min && n <= max && (k.endsWith('Cost') || k === 'dailyDemand' ?
      Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 : Number.isInteger(n));
  }));

// Allow only the controls of the daily planning form. Never import a response, a URL or an endpoint.
const schema = z.strictObject({
  schema: z.literal('inventory.plan.1'), mode: z.literal('SIMULATION_ONLY'),
  dataset: z.enum(['set-c', 'set-d']), store: code, sku: code, channel: code, date: z.iso.date(),
  revision: z.string().regex(/^[0-9a-f]{40}$/), index: digest, snapshot: digest,
  policy, b: variant, c: variant, numbers, forecast: assisted.optional(),
  B: alternative.optional(), C: alternative.optional(),
  inputChecksum: digest, outputChecksum: digest, version: z.string().regex(/^inventory\.replenishment\.[0-9.]+$/),
}).refine(doc => {
  const variants = variantsFor(doc.policy);
  return Object.hasOwn(variants, doc.b) && Object.hasOwn(variants, doc.c) &&
    (doc.b === 'custom') === !!doc.B && (doc.c === 'custom') === !!doc.C &&
    (doc.b !== doc.c || !!doc.B && !!doc.C && (doc.B.policy !== doc.C.policy || doc.B.leadTime !== doc.C.leadTime)) &&
    (!doc.forecast || doc.numbers.days === 7 && doc.numbers.dailyDemand === undefined);
});

export type PlanRecord = z.infer<typeof schema>;
export function savedPlan(input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Error('Các thông số chưa hợp lệ để lưu. Hãy kiểm tra lại.');
  return parsed.data;
}
export async function openPlan(file: File, data: Detail, index: string | undefined) {
  if (file.size > 8192) throw new Error('Tệp mô phỏng vượt giới hạn 8 KiB.');
  let doc: PlanRecord;
  try { doc = schema.parse(JSON.parse(await file.text())); }
  catch { throw new Error('Tệp không đúng định dạng mô phỏng SmartStore v1.'); }
  const s = data.state;
  if (doc.dataset !== s.datasetId || doc.store !== s.storeId || doc.sku !== s.productId ||
      doc.channel !== s.channelId || doc.date !== s.businessDate) {
    throw new Error('Hãy chọn ' + doc.dataset.toUpperCase() + ' · ' + doc.store + ' · ' + doc.sku +
      (doc.channel === '-' ? '' : ' · Kênh ' + doc.channel) + ' · ' + asDate(doc.date) + ' rồi mở lại tệp.');
  }
  if (doc.index !== index || doc.revision !== s.sourceRevision || doc.snapshot !== s.checksum) {
    throw new Error('Nguồn hoặc trạng thái đầu kỳ đã thay đổi. Không thể phát lại trên số liệu đang mở.');
  }
  const prediction = data.predictions.current.find(r => r.horizon === 7);
  if (doc.forecast && (doc.forecast.index !== data.predictions.checksum || doc.forecast.model !== prediction?.model)) {
    throw new Error('Không còn đúng phiên bản dự báo đã lưu.');
  }
  return doc;
}

export function downloadPlan(record: PlanRecord) {
  const data = new Blob([JSON.stringify(record, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = [record.dataset, record.store, record.sku, record.date, record.outputChecksum.slice(0, 8)].join('_') + '.json';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

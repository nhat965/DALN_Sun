import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { asDate, Dataset, fetchInventory, inspection, type Selection } from './contract';
import { downloadRecord } from './download';

// Keep annotations separate from the work queue. Explicit file round trips only.
// The inspection API must independently reproduce each link before a mark is shown.
const limit = 256;
const code = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const entry = z.strictObject({
  sku: code, channel: code, snapshot: digest, action: code, reason: code,
  decisionId: z.string().regex(/^decision:[a-f0-9]{32}$/),
  workItemId: z.string().regex(/^work:[a-f0-9]{32}$/),
  note: z.enum(['Đã đọc', 'Cần đối chiếu']),
});
const sheet = z.strictObject({
  schema: z.literal('inventory.inspection-notes.1'), mode: z.literal('LOCAL_NOTES_ONLY'),
  dataset: Dataset, store: code, date: z.iso.date(), revision: z.string().regex(/^(?:[0-9a-f]{40}|zenodo-15206458)$/),
  index: digest, entries: z.array(entry).min(1).max(limit),
}).refine(x => new Set(x.entries.map(productKey)).size === x.entries.length);
export type Note = z.infer<typeof entry>;
type Inspection = z.infer<typeof inspection>;
const marks = new Map<string, { group: string; value: Note }>();
const changeListeners = new Set<() => void>();
let serial = 0;
function update() {
  serial++;
  for (const listener of changeListeners) listener();
}
function subscribe(listener: () => void) {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}
function productKey(v: Pick<Note, 'sku' | 'channel'>) { return v.sku + '/' + v.channel; }
const scope = ({ dataset, revision, index, store, date }: Selection) => ({ dataset, revision, index, store, date });
export const scopeKey = (s: Selection) => JSON.stringify(scope(s));
const key = (s: Selection, v: Pick<Note, 'sku' | 'channel'>) => scopeKey(s) + '/' + productKey(v);

export function useMarks(s?: Selection) {
  useSyncExternalStore(subscribe, () => serial);
  if (!s) return [];
  const group = scopeKey(s);
  return Array.from(marks.values()).filter(x => x.group === group).map(x => x.value)
    .sort((a, b) => a.note === b.note ? productKey(a).localeCompare(productKey(b), 'en') : a.note === 'Cần đối chiếu' ? -1 : 1);
}
export function readMark(s: Selection, row: Pick<Note, 'sku' | 'channel' | 'action' | 'reason'>) {
  const found = marks.get(key(s, row))?.value;
  return found && found.action === row.action && found.reason === row.reason ? found.note : '';
}
function toMark(row: Inspection, note: string) {
  if (!row.review) throw new Error('Chưa xác minh được công việc.');
  const { decisionId, workItemId, selected } = row.review;
  return entry.parse({ sku: row.sku, channel: row.channel, snapshot: row.snapshot, action: selected.action,
    reason: selected.reason, decisionId, workItemId, note });
}
const full = 'Đã đủ 256 dấu trong phiên. Lưu phiếu trước khi bỏ dấu cũ hoặc tải lại trang.';
export function putMark(s: Selection, row: Inspection, note: string) {
  const k = key(s, row);
  if (!note) marks.delete(k);
  else {
    if (!marks.has(k) && marks.size >= limit) throw new Error(full);
    marks.set(k, { group: scopeKey(s), value: toMark(row, note) });
  }
  update();
}

export function saveMarks(s: Selection, entries: Note[]) {
  const record = sheet.parse({ schema: 'inventory.inspection-notes.1', mode: 'LOCAL_NOTES_ONLY', ...scope(s), entries });
  downloadRecord(record, ['phieu', s.dataset, s.store, s.date]);
}

export async function openMarks(file: File, s: Selection, signal: AbortSignal, progress: (n: number, total: number) => void) {
  if (file.size > 192 * 1024) throw new Error('Phiếu vượt giới hạn 192 KiB.');
  let doc: z.infer<typeof sheet>;
  try { doc = sheet.parse(JSON.parse(await file.text())); }
  catch { throw new Error('Phiếu không hợp lệ. Mỗi mã và kênh chỉ có một dấu.'); }
  signal.throwIfAborted();
  if (doc.dataset !== s.dataset || doc.store !== s.store || doc.date !== s.date) {
    throw new Error('Mở ' + doc.dataset.toUpperCase() + ' · ' + doc.store + ' · ' + asDate(doc.date) + ' để đọc phiếu này.');
  }
  if (doc.index !== s.index || doc.revision !== s.revision) throw new Error('Chỉ mục hoặc phiên bản nguồn đã thay đổi.');
  const pending: Note[] = [];
  const start = serial;
  for (const v of doc.entries) {
    progress(pending.length, doc.entries.length);
    const row = await fetchInventory('inspection', { ...scope(s), sku: v.sku, channel: v.channel }, inspection, signal);
    signal.throwIfAborted();
    const live = toMark(row, v.note);
    if (live.snapshot !== v.snapshot || live.workItemId !== v.workItemId || live.decisionId !== v.decisionId ||
        live.action !== v.action || live.reason !== v.reason) throw new Error('Bằng chứng không khớp cho ' + v.sku + '.');
    const current = marks.get(key(s, v))?.value;
    if (current && (current.note !== v.note || current.workItemId !== v.workItemId)) {
      throw new Error('Đã có dấu khác cho ' + v.sku + '. Kiểm tra lại trước khi mở phiếu.');
    }
    pending.push(live);
  }
  // Apply the validated set in one synchronous step. Never evict an unrelated mark.
  if (serial !== start) throw new Error('Các dấu đã thay đổi. Vui lòng mở lại phiếu.');
  const added = pending.filter(v => !marks.has(key(s, v)));
  if (marks.size + added.length > limit) throw new Error(full);
  for (const value of added) marks.set(key(s, value), { group: scopeKey(s), value });
  if (added.length) update();
  return { checked: pending.length, added: added.length };
}

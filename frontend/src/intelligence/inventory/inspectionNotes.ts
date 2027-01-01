import type { Selection } from './contract';

// In-memory marks are lost on reload. No outcome, personal data or status change leaves the page.
const marks = new Map<string, string>();
export function markKey(s: Selection, action: string, reason: string) {
  return JSON.stringify([s.dataset, s.revision, s.index, s.store, s.sku, s.channel, s.date, action, reason]);
}
export const readMark = (key: string) => marks.get(key) ?? '';
export function putMark(key: string, value: string) {
  marks.delete(key);
  if (!value) return;
  if (marks.size >= 256) marks.delete(marks.keys().next().value!);
  marks.set(key, value);
}

import { z } from 'zod';
import { actions, models, type ModelChoice, type RetailEvent } from './contract.ts';

export const reviewStatuses = ['PENDING', 'CONFIRMED', 'REJECTED', 'UNCERTAIN'] as const;
export type ReviewStatus = typeof reviewStatuses[number];
export const reviewStatusLabel: Record<ReviewStatus, string> = {
  PENDING: 'Chờ rà soát',
  CONFIRMED: 'Xác nhận',
  REJECTED: 'Bác bỏ',
  UNCERTAIN: 'Chưa chắc',
};
export const reviewNoteLimit = 1000;
export const reviewerIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const sampleId = z.string().regex(/^\d{6}$/);
const count = z.number().int().nonnegative();
const dataset = z.object({
  id: z.literal('RetailAction'),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  split: z.literal('validation'),
});
const record = z.object({
  schema_version: z.literal('1.0.0'),
  mode: z.literal('RESEARCH'),
  source_channel: z.literal('HUMAN_REVIEW'),
  asset_class: z.literal('real'),
  dataset,
  snapshot_sha256: sha,
  sample_id: sampleId,
  model_key: z.enum(models),
  model_revision: z.string().min(1),
  checkpoint_sha256: sha,
  event_id: z.string().min(1),
  event_sha256: sha,
  action_class: z.enum(actions),
  status: z.enum(reviewStatuses),
  record_id: z.string().min(1),
  record_version: z.number().int().positive(),
  previous_record_id: z.string().min(1).nullable(),
  reviewer_id: z.string().regex(reviewerIdPattern),
  created_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
  note: z.string().max(reviewNoteLimit),
});
const item = z.object({
  event_id: z.string().min(1),
  event_sha256: sha,
  action_class: z.enum(actions),
  version: count,
  status: z.enum(reviewStatuses),
  review: record.nullable(),
}).refine(value => value.review
  ? value.version === value.review.record_version && value.status === value.review.status
  : value.version === 0 && value.status === 'PENDING');
const provenance = {
  source_channel: z.literal('HUMAN_REVIEW'),
  snapshot_sha256: sha,
  dataset,
  model_key: z.enum(models),
};
const sampleReview = z.object({
  ...provenance,
  schema_version: z.literal('1.0.0'),
  mode: z.literal('RESEARCH'),
  asset_class: z.literal('real'),
  sample_id: sampleId,
  items: z.array(item),
  history: z.array(record),
}).refine(value => {
  const events = new Map(value.items.map(entry => [entry.event_id, entry]));
  if (events.size !== value.items.length) return false;
  const latest = new Map<string, z.infer<typeof record>>();
  const ids = new Set<string>();
  for (const entry of value.history) {
    const event = events.get(entry.event_id);
    const previous = latest.get(entry.event_id);
    if (!event || !matchesReview(value, event, entry)
        || ids.has(entry.record_id)
        || entry.record_version !== (previous?.record_version ?? 0) + 1
        || entry.previous_record_id !== (previous?.record_id ?? null)) return false;
    latest.set(entry.event_id, entry);
    ids.add(entry.record_id);
  }
  return value.items.every(entry => JSON.stringify(entry.review) === JSON.stringify(latest.get(entry.event_id) ?? null));
});
const reviewWrite = z.object({record, item});
const counts = z.record(z.enum(reviewStatuses), count);
const actionCounts = z.record(z.enum(actions), count);
const reviewSummary = z.object({
  source_channel: z.literal('HUMAN_REVIEW'),
  scope: z.object({
    dataset,
    model_key: z.enum(models),
    sample_id: sampleId.nullable(),
    snapshot_sha256: sha,
  }),
  ai_event_count: count,
  reviewed_event_count: count,
  review_record_count: count,
  status_counts: counts,
  action_distribution: z.record(z.enum(['PREDICTION', ...reviewStatuses]), actionCounts),
}).refine(value => {
  const {status_counts: status, action_distribution: distribution, ai_event_count: total} = value;
  return value.reviewed_event_count <= total
    && value.review_record_count >= value.reviewed_event_count
    && reviewStatuses.reduce((sum, key) => sum + status[key], 0) === total
    && reviewStatuses.every(key => actions.reduce((sum, action) => sum + distribution[key][action], 0) === status[key])
    && actions.every(action => reviewStatuses.reduce((sum, key) => sum + distribution[key][action], 0) === distribution.PREDICTION[action]);
});

export type SampleReview = z.infer<typeof sampleReview>;
export type ReviewItem = z.infer<typeof item>;
export type ReviewSummary = z.infer<typeof reviewSummary>;

function matchesReview(snapshot: {snapshot_sha256: string; dataset: {revision: string}; sample_id: string; model_key: ModelChoice},
  event: ReviewItem, entry: z.infer<typeof record>) {
  return entry.snapshot_sha256 === snapshot.snapshot_sha256 && entry.dataset.revision === snapshot.dataset.revision
    && entry.sample_id === snapshot.sample_id && entry.model_key === snapshot.model_key
    && entry.event_id === event.event_id && entry.event_sha256 === event.event_sha256
    && entry.action_class === event.action_class;
}

export function reviewHistoryForEvent(snapshot: SampleReview, event: ReviewItem) {
  return snapshot.history.filter(entry => matchesReview(snapshot, event, entry)).reverse();
}

export class ReviewRequestError extends Error {
  conflict: boolean;

  constructor(message: string, conflict = false) {
    super(message);
    this.conflict = conflict;
  }
}

async function reviewRequest(path: string, init?: RequestInit) {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {Accept: 'application/json', ...init?.headers},
    });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ReviewRequestError('Mất kết nối với SmartStore. Hãy tải lại trạng thái rà soát.');
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null) as {status?: string} | null;
    if (response.status === 409 && result?.status === 'REVIEW_STORE_BUSY') {
      throw new ReviewRequestError('Kho rà soát đang ghi bản khác. Hãy tải lại rồi thử lưu.');
    }
    if (response.status === 409 && result?.status === 'PREDICTION_LINEAGE_CHANGED') {
      throw new ReviewRequestError('Bản dự đoán đã thay đổi. Hãy mở lại bằng chứng trước khi rà soát.');
    }
    if (response.status === 409 && result?.status === 'VERSION_CONFLICT') throw new ReviewRequestError(
      'Sự kiện vừa thay đổi. Kiểm tra trạng thái hiện tại trước khi lưu lại.', true,
    );
    if (response.status === 503) {
      throw new ReviewRequestError('Kho rà soát cục bộ chưa khả dụng.');
    }
    throw new ReviewRequestError('Không thực hiện được thao tác rà soát. Hãy tải lại trạng thái.');
  }
  try {
    return await response.json() as unknown;
  } catch {
    throw new ReviewRequestError('Phản hồi rà soát không đọc được. Hãy tải lại trạng thái.');
  }
}

export async function getSampleReview(sample: string, model: ModelChoice, signal: AbortSignal) {
  const params = new URLSearchParams({split: 'validation', sample, model});
  const result = sampleReview.safeParse(await reviewRequest('/retailaction/reviews.json?' + params, {signal}));
  if (!result.success || result.data.sample_id !== sample || result.data.model_key !== model) {
    throw new ReviewRequestError('Dữ liệu rà soát không khớp với mẫu và mô hình đang xem.');
  }
  return result.data;
}

export async function getReviewSummary(model: ModelChoice, sample: string | null, signal: AbortSignal) {
  const params = new URLSearchParams({split: 'validation', model});
  if (sample !== null) params.set('sample', sample);
  const result = reviewSummary.safeParse(await reviewRequest('/retailaction/review-summary.json?' + params, {signal}));
  if (!result.success || result.data.scope.model_key !== model || result.data.scope.sample_id !== sample) {
    throw new ReviewRequestError('Số liệu rà soát không khớp với phạm vi đang xem.');
  }
  return result.data;
}

export function reviewItemForEvent(snapshot: SampleReview, event: RetailEvent) {
  if (event.source_type !== 'PREDICTION') return undefined;
  return snapshot.items.find(entry => entry.event_id === event.event_id && entry.action_class === event.action_class
    && (!entry.review || entry.review.model_revision === event.model?.revision));
}

export async function predictionDigest(event: RetailEvent) {
  const value = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(event)));
  return Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function saveReview(snapshot: SampleReview, event: ReviewItem, status: ReviewStatus,
  note: string, reviewerId: string) {
  const cleanNote = note.trim();
  if (!reviewerIdPattern.test(reviewerId)) {
    throw new ReviewRequestError('Mã người ghi nhận phải có 1–64 ký tự, gồm chữ không dấu, số, dấu gạch ngang hoặc gạch dưới.');
  }
  if (cleanNote.length > reviewNoteLimit) {
    throw new ReviewRequestError('Ghi chú vượt quá ' + reviewNoteLimit + ' ký tự.');
  }
  const value = await reviewRequest('/retailaction/reviews', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      schema_version: '1.0.0',
      mode: 'RESEARCH',
      snapshot_sha256: snapshot.snapshot_sha256,
      sample_id: snapshot.sample_id,
      model_key: snapshot.model_key,
      event_id: event.event_id,
      event_sha256: event.event_sha256,
      expected_version: event.version,
      status,
      note: cleanNote,
      reviewer_id: reviewerId,
    }),
  });
  const result = reviewWrite.safeParse(value);
  if (!result.success || result.data.item.event_id !== event.event_id
      || result.data.item.event_sha256 !== event.event_sha256
      || result.data.item.action_class !== event.action_class
      || result.data.item.version !== event.version + 1
      || result.data.item.status !== status
      || JSON.stringify(result.data.item.review) !== JSON.stringify(result.data.record)
      || !matchesReview(snapshot, event, result.data.record)
      || result.data.record.previous_record_id !== (event.review?.record_id ?? null)
      || result.data.record.reviewer_id !== reviewerId
      || result.data.record.note !== cleanNote) {
    throw new ReviewRequestError('Phản hồi lưu chưa xác minh được. Hãy tải lại trạng thái rà soát.');
  }
  return result.data.item;
}

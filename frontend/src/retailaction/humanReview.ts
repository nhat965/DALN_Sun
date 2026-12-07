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
  record_id: z.string().min(1),
  record_version: z.number().int().positive(),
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
  ? value.version === value.review.record_version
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
}).refine(value => new Set(value.items.map(entry => entry.event_id)).size === value.items.length);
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
    if (response.status === 409) throw new ReviewRequestError(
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
  return snapshot.items.find(entry => entry.event_id === event.event_id && entry.action_class === event.action_class);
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
      || result.data.item.review?.record_id !== result.data.record.record_id
      || result.data.record.reviewer_id !== reviewerId
      || result.data.record.note !== cleanNote) {
    throw new ReviewRequestError('Phản hồi lưu chưa xác minh được. Hãy tải lại trạng thái rà soát.');
  }
  return result.data.item;
}

export const actions = ['take', 'put', 'touch'] as const;
export const ranks = ['rank0', 'rank1'] as const;
export const models = ['masked_mean_pair', 'rank0', 'rank1', 'candidate', 'candidate_ra04', 'candidate_ra05'] as const;

export type Action = typeof actions[number];
export type Rank = typeof ranks[number];
export type ModelChoice = typeof models[number];
export type RetailActionSelection = {sampleId: string; model: ModelChoice};
export const defaultRetailActionSelection: RetailActionSelection = {sampleId: '000000', model: 'masked_mean_pair'};
export type Channel = 'annotation' | 'prediction';
export type EventTask = 'EVENT_LOCALIZATION' | 'CLIP_CLASSIFICATION';
type ChannelStatus = 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_EVALUATED' | 'MODEL_NOT_AVAILABLE';

export const actionLabel: Record<Action, string> = {
  take: 'Lấy sản phẩm', put: 'Đặt sản phẩm', touch: 'Chạm sản phẩm',
};
export const rankLabel: Record<Rank, string> = {rank0: 'Góc nhìn 1', rank1: 'Góc nhìn 2'};
export const modelLabel: Record<ModelChoice, string> = {
  masked_mean_pair: 'Hai góc nhìn', rank0: 'Chỉ góc nhìn 1', rank1: 'Chỉ góc nhìn 2',
  candidate: 'Ứng viên RA-03',
  candidate_ra04: 'Ứng viên RA-04',
  candidate_ra05: 'Ứng viên video RA-05',
};
export const channelLabel = {annotation: 'Nhãn dữ liệu', prediction: 'Dự đoán AI'} as const;

type Counts = Record<Action, number>;
export type View = {
  frames: number | null;
  timestamp_status: string;
  pose_status: string;
  video_url?: string | null;
  error?: string;
};
type Model = { status: 'AVAILABLE' | 'MODEL_NOT_AVAILABLE'; name: string; revision?: string; task?: EventTask;
  qualification?: 'BEST_OBSERVED_DEVELOPMENT_CANDIDATE' | 'BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE';
  split?: 'validation'; sample_count?: number; prediction_review_state?: 'UNREVIEWED' };
type Metrics = {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  support?: number;
  false_positives_no_action?: number;
  false_negatives_positive?: number;
  specificity?: number | null;
  fp_negative?: number;
  negative_clips?: number;
};
type Evaluation = {
  protocol: string;
  official_benchmark: false;
  models: Record<string, {presence?: Metrics; per_class?: Partial<Record<Action, Metrics>>;
    gate?: {positive_false_negatives: number; positive_clips: number};
    count_error?: {mae: number; bias: number; samples: number};
    temporal?: {status: string; micro?: Metrics | null; threshold: number};
    point_error_by_view?: Partial<Record<Rank, {status: string; mean?: number | null;
      support?: number | null; temporal_match_count?: number | null}>>;
  }>;
  reference?: {presence: Metrics};
  support?: {action_event_support: Counts; action_clip_support: Counts};
};
export type Summary = {
  status: ChannelStatus;
  source_channel: string;
  sample_count: number;
  event_count: number;
  class_counts: Counts;
  positive_samples: number;
  no_event_samples: number;
  multi_event_samples: number;
  class_share: Record<Action, number | null>;
  confidence: {count: number; min: number; max: number; mean: number} | null;
  scope_label: string;
  limitations: string[];
};
export type Overview = {
  status: 'AVAILABLE';
  dataset: {id: 'RetailAction'; revision: string; asset_class: 'real'};
  counts: {train: number; validation: number; test: number; videos: number; events: number; classes: Counts};
  quality: {null_timestamp_views: number; frame_timestamp_mismatch_views: number; over32_frame_views: number};
  model: Model;
  candidate?: Model;
  candidate_ra04?: Model;
  candidate_ra05?: Model;
  evaluation?: Evaluation;
  analytics?: Partial<Record<Channel, Summary>>;
  limitations: string[];
};

export type SampleRow = {
  sample_id: string;
  split: 'validation';
  classes: Action[];
  event_count: number;
  views: Record<Rank, View>;
};
export type Point = {state: 'AVAILABLE'; x: number; y: number} |
  {state: 'MISSING' | 'NOT_PREDICTED'; x: null; y: null};
export type Interval = {state: 'AVAILABLE'; start: number; end: number; unit: 'normalized_raw'} |
  {state: 'NOT_PREDICTED'; start: null; end: null; unit: 'normalized_raw'};
export type RetailEvent = {
  event_id: string;
  action_class: Action;
  task?: EventTask;
  source_type: 'ANNOTATION' | 'PREDICTION';
  confidence: number | null;
  temporal: Interval;
  contacts: Record<Rank, Point>;
  model: {revision: string} | null;
};
export type EventChannel = {status: ChannelStatus; events: RetailEvent[]};
export type Sample = Pick<SampleRow, 'sample_id' | 'split' | 'views'> & {
  asset_class: 'real';
  annotation: EventChannel;
  prediction: EventChannel;
  model: Model;
  analytics?: Partial<Record<Channel, Summary>>;
  limitations: string[];
};

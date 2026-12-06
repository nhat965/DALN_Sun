import type { Channel, EventChannel, Interval, Rank, SampleRow } from './contract.ts';

export type Filter = 'all' | 'none' | 'missing' | SampleRow['classes'][number];

export function filterSamples(rows: SampleRow[], text: string, action: Filter) {
  const id = text.trim();
  return rows.filter(row => {
    if (!row.sample_id.includes(id)) return false;
    if (action === 'all') return true;
    if (action === 'none') return row.event_count === 0;
    if (action === 'missing') return Object.values(row.views).some(view =>
      !view.frames || !['count_match', 'match', 'matched', 'aligned', 'available'].includes(view.timestamp_status.toLowerCase()) ||
      !['available', 'present', 'complete'].includes(view.pose_status.toLowerCase()));
    return row.classes.includes(action);
  });
}

export function channelEvents(channel: Channel, result: EventChannel) {
  if (result.status !== 'AVAILABLE') return [];
  const expected = channel === 'annotation' ? 'ANNOTATION' : 'PREDICTION';
  return result.events.filter(event => event.source_type === expected);
}

export function mediaPath(url: string | null | undefined, sampleId: string, rank: Rank) {
  if (!/^[0-9]{6}$/.test(sampleId)) return null;
  const expected = '/retailaction/media/validation/' + sampleId + '/' + rank + '_video.mp4';
  return url === expected ? expected : null;
}

export function normalizeProgress(progress: number) {
  return Math.max(0, Math.min(1, progress));
}

export function frameIndex(progress: number, frames: number) {
  return Math.min(frames - 1, Math.floor(normalizeProgress(progress) * frames));
}

export function frameProgress(progress: number, frames: number, step: -1 | 1) {
  if (frames <= 0) return normalizeProgress(progress);
  const index = Math.max(0, Math.min(frames - 1, frameIndex(progress, frames) + step));
  return (index + 0.5) / frames;
}

export function encodedTime(progress: number, duration: number, frames: number) {
  if (!Number.isFinite(duration) || duration <= 0 || frames <= 0) return null;
  return Math.min(normalizeProgress(progress), (frames - 0.5) / frames) * duration;
}

export function intervalContains(interval: Interval, progress: number) {
  if (interval.state !== 'AVAILABLE') return false;
  if (interval.start === interval.end) return progress === interval.start;
  return progress >= interval.start && progress < interval.end;
}

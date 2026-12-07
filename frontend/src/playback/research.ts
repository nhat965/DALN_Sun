type Timeline = {
  frames: readonly { index: number; ticks: number }[];
  timebase: { numerator: number; denominator: number };
};

export function researchFrameTimes(timeline?: Timeline): number[] {
  const origin = timeline?.frames[0]?.ticks;
  if (!timeline || origin === undefined || timeline.timebase.denominator <= 0 || timeline.timebase.numerator <= 0) return [];
  const { numerator, denominator } = timeline.timebase;
  const times = timeline.frames.map(({ ticks }) => (ticks - origin) * numerator / denominator);
  if (times.some((time, index) => !Number.isFinite(time) || (index > 0 && time <= times[index - 1]))) return [];
  return times;
}

export function frameAtTime(timestamps: readonly number[], time: number): number {
  if (timestamps.length === 0 || time < timestamps[0]) return -1;
  let low = 0;
  let high = timestamps.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (timestamps[middle] <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}

// rVFC reports the displayed frame's native media timestamp. Half a PTS tick
// permits rounding at the native timescale while rejecting adjacent frames.
export function frameAtPresentedTime(timeline: Timeline, mediaTime: number): number {
  const { numerator, denominator } = timeline.timebase;
  const ticks = mediaTime * denominator / numerator;
  if (!Number.isFinite(ticks) || ticks < 0) return -1;
  let low = 0;
  let high = timeline.frames.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const delta = ticks - timeline.frames[middle].ticks;
    if (Math.abs(delta) <= .5) return middle;
    if (delta < 0) high = middle - 1;
    else low = middle + 1;
  }
  return -1;
}

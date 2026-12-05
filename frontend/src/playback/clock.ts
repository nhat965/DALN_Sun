export const speeds = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = typeof speeds[number];
export type PlaybackOptions = {
  sourceKey: string;
  start: number;
  end: number;
  stepSeconds?: number;
  timestamps?: readonly number[];
  initialSpeed?: PlaybackSpeed;
};
type Scheduler = {
  request: (callback: (now: number) => void) => number;
  cancel: (handle: number) => void;
};
const raf: Scheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: handle => cancelAnimationFrame(handle),
};
type State = { time: number; playing: boolean; speed: PlaybackSpeed };

export function createPlayback(options: PlaybackOptions, scheduler = raf) {
  const { start, end, stepSeconds = 1, timestamps, initialSpeed = 1 } = options;
  let state: State = { time: start, playing: false, speed: initialSpeed };
  let time = start;
  let handle: number | undefined;
  let last: number | undefined;
  let lastPublish = -Infinity;
  const listeners = new Set<(time: number) => void>();
  const stores = new Set<() => void>();
  const subscribeStore = (callback: () => void) => {
    stores.add(callback);
    return () => { stores.delete(callback); };
  };
  const publish = (playing = state.playing, speed = state.speed) => {
    if (time === state.time && playing === state.playing && speed === state.speed) return;
    state = { time, playing, speed };
    for (const callback of stores) callback();
  };
  const setTime = (value: number) => {
    const next = Math.max(start, Math.min(end, value));
    if (next === time) return;
    time = next;
    for (const callback of listeners) callback(time);
  };
  const cancel = () => {
    if (handle !== undefined) scheduler.cancel(handle);
    handle = undefined;
    last = undefined;
  };
  const pause = () => { cancel(); publish(false); };
  const frame = (now: number) => {
    handle = undefined;
    if (!state.playing) return;
    if (last !== undefined) setTime(time + Math.min(Math.max(0, now - last), 100) / 1000 * state.speed);
    last = now;
    if (time >= end) { pause(); return; }
    if (now - lastPublish >= 85) { lastPublish = now; publish(); }
    handle = scheduler.request(frame);
  };
  const seek = (value: number) => {
    if (!Number.isFinite(value)) return;
    setTime(value);
    publish();
    last = undefined;
  };
  const play = () => {
    if (state.playing || end <= start) return;
    if (time === end) setTime(start);
    lastPublish = -Infinity;
    publish(true);
    handle = scheduler.request(frame);
  };
  return {
    start, end, getSnapshot: () => state, getTime: () => time, subscribeStore,
    seek, play, pause,
    restart: () => { pause(); seek(start); },
    toggle: () => { if (state.playing) pause(); else play(); },
    setSpeed: (speed: PlaybackSpeed) => { if (speeds.includes(speed)) publish(state.playing, speed); },
    step: (direction: -1 | 1 = 1) => {
      pause();
      if (!timestamps?.length) { seek(time + direction * stepSeconds); return; }
      const epsilon = 1e-9;
      const ordered = direction > 0 ? timestamps : [...timestamps].reverse();
      const target = ordered.find(value => direction > 0 ? value > time + epsilon : value < time - epsilon);
      seek(target ?? (direction > 0 ? end : start));
    },
    subscribe: (callback: (time: number) => void) => {
      listeners.add(callback);
      return () => { listeners.delete(callback); };
    },
  };
}

type PlaybackEngine = ReturnType<typeof createPlayback>;
export type PlaybackController = State & Omit<PlaybackEngine, 'getSnapshot' | 'subscribeStore'>;

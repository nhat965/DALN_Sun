import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createPlayback } from './clock.ts';
import type { PlaybackController, PlaybackOptions } from './clock.ts';
export type { PlaybackController, PlaybackOptions, PlaybackSpeed } from './clock.ts';

export function usePlayback(options: PlaybackOptions): PlaybackController {
  const { sourceKey, start, end, stepSeconds, timestamps, initialSpeed } = options;
  const playback = useMemo(() => createPlayback({ sourceKey, start, end, stepSeconds, timestamps, initialSpeed }),
    [sourceKey, start, end, stepSeconds, timestamps, initialSpeed]);
  useEffect(() => () => playback.pause(), [playback]);
  const state = useSyncExternalStore(playback.subscribeStore, playback.getSnapshot, playback.getSnapshot);
  const { getSnapshot, subscribeStore, ...controls } = playback;
  return { ...state, ...controls };
}

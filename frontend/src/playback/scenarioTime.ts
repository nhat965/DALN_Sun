import type { CheckoutDetail } from '../types.ts';

type QueueEvent = CheckoutDetail['baseline']['events'][number];
type QueuePhase = 'arriving' | 'waiting' | 'serving' | 'completed';
export function queueState(events: readonly QueueEvent[], time: number) {
  return events.flatMap((event, index) => {
    if (event.arrivalSeconds > time) return [];
    const phase: QueuePhase = event.endSeconds !== null && event.endSeconds <= time ? 'completed' :
      event.startSeconds !== null && event.startSeconds <= time ? 'serving' :
        event.arrivalSeconds === time ? 'arriving' : 'waiting';
    return [{ index, phase, counterId: event.counterId }];
  });
}

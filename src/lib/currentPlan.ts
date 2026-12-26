import type { ActivityStep } from '@/lib/types';
import type { Item } from '@/stores/useSessionStore';

/** The steps of the list that the agent wrote last, unless they are done and answered, or a later turn ended without a list. */
export function currentPlan(items: Item[] | undefined): ActivityStep[] | undefined {
  let ended = false;
  let answered = false;
  for (let i = (items?.length ?? 0) - 1; i >= 0; i--) {
    const item = items![i];
    if (item.kind === 'turn_end') ended = true;
    else if (item.kind === 'user') {
      // A message that steers does not begin a turn, so the list can come before it in the same one.
      if (ended && item.source !== 'steer') return;
      answered = true;
    } else if (item.kind === 'activity' && item.activity === 'checklist' && item.steps?.length) {
      return answered && item.steps.every(({ status }) => status === 'completed') ? undefined : item.steps;
    }
  }
}

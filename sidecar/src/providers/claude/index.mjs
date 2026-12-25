import { MODE_MAP } from './engine.mjs';

export { createClaudeEngine as createEngine } from './engine.mjs';
export { createRewind } from './rewind.mjs';
export { probes } from './probes.mjs';

export const modes = Object.keys(MODE_MAP);
export const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
// A message with an ID counts as sent when the stream names it.
export const delivery = 'confirmed';
export const turnIdField = 'agent_turn_id';

/** What the engine needs from its own parts of the log: the checklist of the thread that it goes on with. */
export function createReplay({ meta }) {
  let recordedClaudeTodos;
  return {
    add(event) {
      if (meta.engine_session_id && event.type === 'activity_text' && event.activity_id === 'claude-todos') {
        recordedClaudeTodos = event.checklist_items;
      }
    },
    result: () => ({ recordedClaudeTodos }),
  };
}

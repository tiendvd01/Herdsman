export { createCodexEngine as createEngine } from './engine.mjs';
export { createRewind } from './rewind.mjs';
export { probes } from './probes.mjs';

export const modes = ['ask', 'accept_edits', 'auto', 'bypass', 'custom'];
// A message with an ID counts as sent when its turn starts. Codex asks once more right before that.
export const delivery = 'deferred';
export const turnIdField = 'codex_turn_id';

/** What the engine needs from its own parts of the log. */
export function createReplay({ meta }) {
  const recordedCodexItems = [];
  const recordedCodexSubagents = new Map();
  const recordedCodexActivity = [];
  const recordedCodexTurns = [];
  let codexHistoryImported = false;
  let started = false;
  let used = false;
  return {
    add(event) {
      if (event.type === 'activity_status' && event.agent_id && event.activity_id === `codex-agent:${event.agent_id}`) {
        const previous = recordedCodexSubagents.get(event.agent_id);
        recordedCodexSubagents.set(event.agent_id, {
          status: event.status ?? previous?.status,
          label: event.label ?? previous?.label,
        });
      }
      if (event.codex_item_id) recordedCodexItems.push(event.codex_item_id);
      if (event.message_id) recordedCodexItems.push(event.message_id);
      if (event.type === 'tool_result' && event.tool_use_id) recordedCodexActivity.push(event.tool_use_id);
      if (event.type === 'activity_text' && event.complete && event.activity_id) {
        recordedCodexActivity.push(event.activity_id);
      }
      if (event.codex_turn_id) recordedCodexTurns.push(event.codex_turn_id);
      if (event.type === 'codex_history_imported') codexHistoryImported = true;
      if (event.type === 'session_started' && !event.resumed) started = true;
      if (event.type === 'user_message') used = true;
    },
    result: () => ({
      recordedCodexItems, recordedCodexSubagents, recordedCodexActivity, recordedCodexTurns, codexHistoryImported,
      unusedCodexThread: !meta.recovered_identity && started && !used,
    }),
  };
}

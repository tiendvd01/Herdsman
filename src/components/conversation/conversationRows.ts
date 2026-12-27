import type { ActivityStatus, OrchestrationWorker } from '@/lib/types';
import type { Item } from '@/stores/useSessionStore';
import { isShown } from './shownByAgent';

export type ItemPosition = { index: number; blockStart?: number; blockEnd?: number };
type MessageRow = ItemPosition & { kind: 'message'; key: string; turnStart?: number };
export type ActivityRow = {
  kind: 'activity';
  key: string;
  steps: (ItemPosition & { key: string })[];
  closed: boolean;
  end?: Extract<Item, { kind: 'turn_end' }>;
};
type TurnSummaryRow = {
  kind: 'turn_summary';
  key: string;
  end: Extract<Item, { kind: 'turn_end' }>;
  collapsible: boolean;
};
type WorkerRow = {
  kind: 'worker';
  key: string;
  worker: OrchestrationWorker;
  phase: 'started' | 'finished';
  ts: number;
};
export type ConversationRow = (MessageRow | ActivityRow | TurnSummaryRow | WorkerRow) & { foldKey?: string };

/** The tools of Claude whose result is the plan or the checklist. */
const PLAN_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ExitPlanMode']);

const COMPACTIONS = new Set(['Compacting context', 'Context compacted', 'Context compaction failed']);

/** How a compaction of the conversation goes. Undefined for everything else. */
export function compactionStatus(item: Item): ActivityStatus | undefined {
  if (item.kind === 'activity_status' && COMPACTIONS.has(item.label)) return item.status;
  // Codex tells it like the call of a tool.
  if (item.kind === 'tool' && item.tool === 'Context' && item.input.description === 'Compact conversation') {
    return !item.result ? 'running' : item.result.is_error ? 'failed' : 'completed';
  }
}

const activeStatuses = new Set<ActivityStatus>(['running', 'pending', 'blocked', 'idle']);

/** `provider`: the one that the session has. */
export function conversationRows(items: readonly Item[] = [], workers?: readonly OrchestrationWorker[], provider?: string) {
  const rows: ConversationRow[] = [];
  let group: ActivityRow | undefined;
  let turnGroups: ActivityRow[] = [];
  let turnStart = 0;
  let turnRowStart = 0;
  let replyBoundary = 0;
  // The last switch, when its provider did not start and the session kept the one it had.
  let failedSwitch = -1;
  items.forEach((item, index) => {
    if (item.kind === 'switch') failedSwitch = provider && item.to.provider !== provider ? index : -1;
  });

  // The row of a subagent stands for the call that started it.
  const subagentCalls = new Set(items.flatMap((item) => item.kind === 'activity_status' && item.agentToolUseId ? [item.agentToolUseId] : []));

  // The card of a command says how it goes in the background too.
  const commands = new Set(items.flatMap((item) => item.kind === 'tool' && item.shell ? [item.tool_use_id] : []));

  function step(key: string, position: ItemPosition) {
    if (!group) {
      group = { kind: 'activity', key, steps: [], closed: false };
      rows.push(group);
      turnGroups.push(group);
    }
    group.steps.push({ key, ...position });
  }

  function message(key: string, position: ItemPosition & Pick<MessageRow, 'turnStart'>) {
    group = undefined;
    rows.push({ kind: 'message', key, ...position });
  }

  function summarizeTurn(key: string, end: TurnSummaryRow['end']) {
    let collapsible = false;
    let replyIndex: number | undefined;
    let workBeforeReply = false;
    // Keep the trailing reply visible, including text split by thinking in the same message.
    for (let i = rows.length - 1; i >= turnRowStart; i--) {
      const row = rows[i];
      if (row.kind === 'turn_summary') continue;
      if (row.kind === 'message') {
        const item = items[row.index];
        if (compactionStatus(item)) continue;
        // What the agent showed is work too, but stays.
        if ((item.kind === 'tool' || item.kind === 'activity_status') && replyIndex !== undefined) workBeforeReply = true;
        // One that ends after its turn stays, as the user can be reading it.
        if (item.kind === 'activity_status' && !activeStatuses.has(item.status) && (item.statusTs ?? item.ts) <= end.ts) {
          row.foldKey = key;
          collapsible = true;
          continue;
        }
        if (item.kind !== 'assistant' || item.asks || i < replyBoundary) continue;
        if ((!workBeforeReply || row.index === replyIndex) &&
          item.blocks.slice(row.blockStart, row.blockEnd).some((block) => block.text.trim())) {
          replyIndex = row.index;
          continue;
        }
      } else if (replyIndex !== undefined) {
        workBeforeReply = true;
      }
      row.foldKey = key;
      collapsible = true;
    }
    if (collapsible || end.interrupted || end.failed) {
      rows.splice(turnRowStart, 0, { kind: 'turn_summary', key, end, collapsible });
    }
  }

  items.forEach((item, index) => {
    const key = `${index}:${item.key}`;
    switch (item.kind) {
      case 'assistant': {
        let start = 0;
        while (start < item.blocks.length) {
          const block = item.blocks[start];
          if (block.kind === 'thinking') {
            if (block.text.trim()) step(`${key}:block:${start}`, { index, blockStart: start, blockEnd: start + 1 });
            start++;
            continue;
          }
          let end = start + 1;
          while (item.blocks[end]?.kind === 'text') end++;
          message(`${key}:text:${start}`, { index, blockStart: start, blockEnd: end });
          start = end;
        }
        break;
      }
      case 'activity':
        // The user decides about a plan, so it stays in the conversation.
        if (item.sections.some((section) => section.trim()) || item.steps?.length) (item.activity === 'plan' ? message : step)(key, { index });
        break;
      case 'activity_status':
        if (item.subagent || item.agentId || compactionStatus(item)) message(key, { index });
        else if (!item.taskToolUseId || !commands.has(item.taskToolUseId)) step(key, { index });
        break;
      case 'tool':
        if (subagentCalls.has(item.tool_use_id)) break;
        // A failed call says why, and a call of a subagent has no checklist.
        if (item.result ? item.repeated && !item.result.is_error : PLAN_TOOLS.has(item.tool)) break;
        (isShown(item) || compactionStatus(item) ? message : step)(key, { index });
        break;
      case 'permission_boundary':
        group = undefined;
        replyBoundary = rows.length;
        break;
      case 'question':
        message(key, { index });
        replyBoundary = rows.length;
        break;
      case 'user':
        if (item.source !== 'steer') {
          turnStart = index + 1;
          for (const activity of turnGroups) activity.closed = true;
          turnGroups = [];
        }
        // The line of the compaction stands for the command, which the app sends by itself after a long break.
        if (item.text.trim() !== '/compact' || item.images.length) message(item.submissionId ? `prompt:${item.submissionId}` : key, { index });
        if (item.source !== 'steer') turnRowStart = rows.length;
        replyBoundary = rows.length;
        break;
      case 'turn_end':
        for (const activity of turnGroups) {
          activity.end = item;
          activity.closed = true;
        }
        turnGroups = [];
        group = undefined;
        summarizeTurn(`worked:${key}`, item);
        if (!item.interrupted && !item.failed) message(key, { index, turnStart });
        turnStart = index + 1;
        turnRowStart = rows.length;
        replyBoundary = turnRowStart;
        break;
      case 'notice':
        message(key, { index });
        break;
      case 'switch':
        if (index !== failedSwitch) message(key, { index });
        break;
    }
  });

  if (!workers?.length) return { rows };

  const updates: WorkerRow[] = [];
  for (const worker of workers) {
    if (worker.started_at !== null) updates.push({
      kind: 'worker', key: `worker:${worker.id}:started`, worker, phase: 'started', ts: worker.started_at,
    });
    if (worker.finished_at !== null) updates.push({
      kind: 'worker', key: `worker:${worker.id}:finished`, worker, phase: 'finished', ts: worker.finished_at,
    });
  }
  updates.sort((a, b) => a.ts - b.ts);
  let cursor = 0;
  const timeline: ConversationRow[] = [];
  for (const row of rows) {
    const index = row.kind === 'message' ? row.index : row.kind === 'activity' ? row.steps[0]?.index : undefined;
    const ts = index === undefined ? undefined : items[index]?.ts;
    while (ts !== undefined && cursor < updates.length && updates[cursor].ts < ts) {
      timeline.push(updates[cursor++]);
    }
    timeline.push(row);
  }
  timeline.push(...updates.slice(cursor));
  return { rows: timeline };
}

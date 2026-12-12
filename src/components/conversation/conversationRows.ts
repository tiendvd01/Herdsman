import type { Item } from '@/stores/useSessionStore';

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
export type ConversationRow = (MessageRow | ActivityRow | TurnSummaryRow) & { foldKey?: string };

export function conversationRows(items: readonly Item[] = []) {
  const rows: ConversationRow[] = [];
  let group: ActivityRow | undefined;
  let turnGroups: ActivityRow[] = [];
  let turnStart = 0;
  let turnRowStart = 0;
  let replyBoundary = 0;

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
        if (item.kind !== 'assistant' || i < replyBoundary) continue;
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
        if (item.sections.some((section) => section.trim()) || item.steps?.length) step(key, { index });
        break;
      case 'activity_status':
        if (item.subagent || item.agentId) message(key, { index });
        else step(key, { index });
        break;
      case 'tool':
        step(key, { index });
        break;
      case 'permission_boundary':
        group = undefined;
        replyBoundary = rows.length;
        break;
      case 'user':
        if (item.source !== 'steer') {
          turnStart = index + 1;
          for (const activity of turnGroups) activity.closed = true;
          turnGroups = [];
        }
        message(item.submissionId ? `prompt:${item.submissionId}` : key, { index });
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
    }
  });

  return { rows };
}

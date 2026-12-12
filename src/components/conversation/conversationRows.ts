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
export type ConversationRow = MessageRow | ActivityRow;

export function conversationRows(items: readonly Item[] = []) {
  const rows: ConversationRow[] = [];
  const userMessageIndices: number[] = [];
  let group: ActivityRow | undefined;
  let turnGroups: ActivityRow[] = [];
  let turnStart = 0;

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
        break;
      case 'user':
        if (item.source !== 'steer') {
          turnStart = index + 1;
          for (const activity of turnGroups) activity.closed = true;
          turnGroups = [];
        }
        userMessageIndices.push(rows.length);
        message(item.submissionId ? `prompt:${item.submissionId}` : key, { index });
        break;
      case 'turn_end':
        for (const activity of turnGroups) {
          activity.end = item;
          activity.closed = true;
        }
        turnGroups = [];
        message(key, { index, ...(!item.interrupted && !item.failed && { turnStart }) });
        turnStart = index + 1;
        break;
      case 'notice':
        message(key, { index });
        break;
    }
  });

  return { rows, userMessageIndices };
}

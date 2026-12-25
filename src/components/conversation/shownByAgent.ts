// What an agent shows with the show_message and show_page tools of Herdsman. It stays in the conversation, unlike a step.
import type { Item } from '@/stores/useSessionStore';

type ToolItem = Extract<Item, { kind: 'tool' }>;

/** What the agent passed to a tool of Herdsman. Claude and Codex name the tools of an MCP server in their own way. */
function inputOf({ tool, input }: ToolItem, name: string) {
  const values = tool === `mcp__herdsman__${name}` ? input
    : tool === 'MCP' && input.name === `herdsman/${name}` ? input.arguments : undefined;
  return values as Record<string, unknown> | null | undefined;
}

export function shownMessage(item: ToolItem) {
  const message = inputOf(item, 'show_message')?.message;
  return typeof message === 'string' && !item.result?.is_error ? message : undefined;
}

export function shownPage(item: ToolItem) {
  const title = inputOf(item, 'show_page')?.title;
  if (typeof title !== 'string') return undefined;
  const page = /"page":\s*"([0-9a-z]{26}\.[0-9a-f]{32})"/.exec(item.result?.content ?? '')?.[1];
  return page ? { title, page } : undefined;
}

export const isShown = (item: ToolItem) => shownMessage(item) !== undefined || !!shownPage(item);

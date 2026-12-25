// What an agent has to know about the conversation when a session goes on with it.
import { KINDS } from './providers/index.mjs';

export const RECORD_BYTES = 64 * 1024;
const ENTRY_BYTES = RECORD_BYTES / 4;
const TOOL_CHARS = 300;
const TOOL_INPUTS = ['command', 'file_path', 'path', 'notebook_path', 'pattern', 'query', 'url', 'name', 'description', 'prompt', 'title'];

/**
 * The events of a log, each with the ID of the provider that the session had at that time and the kind of its agent.
 * A log from before there were providers names only the kind, which is the ID of the first provider of that kind.
 * A log that names nobody, such as that of a conversation which has not run yet, belongs to `unnamed`.
 */
export function* eventsByAgent(log, unnamed = []) {
  let by;
  for (const event of log.readFrom()) {
    if (event.type === 'session_started' && event.engine) by = [event.provider_id ?? event.engine, event.engine];
    if (event.type === 'agent_switched') by = [event.from_provider_id ?? event.from, event.from];
    if (by) break;
  }
  by ??= unnamed;
  for (const event of log.readFrom()) {
    if (event.type === 'agent_switched') by = [event.to_provider_id ?? event.to, event.to];
    yield [event, ...by];
  }
}

/** Agents only recognise a command at the start of a message, so nothing may stand before it. */
export function isCommand(text, engine) {
  return KINDS[engine].command.test(text.trimStart());
}

/** Cuts a text that is too long in the middle, because its start and its end say most. */
function cut(text) {
  const bytes = Buffer.from(text);
  if (bytes.length <= ENTRY_BYTES) return text;
  const half = ENTRY_BYTES / 2;
  // A cut can split a character, which then decodes to U+FFFD.
  const start = bytes.subarray(0, half).toString().replace(/\uFFFD+$/, '');
  const end = bytes.subarray(-half).toString().replace(/^\uFFFD+/, '');
  return `${start}\n[… cut …]\n${end}`;
}

/** What the user read in a message that the agent showed with its tool. Claude and Codex name the tool in their own way. */
function shownMessage({ tool, input }) {
  const { message } = (tool === 'mcp__herdsman__show_message' ? input : input?.name === 'herdsman/show_message' && input.arguments) || {};
  return typeof message === 'string' ? message.trim() : '';
}

function toolLine({ tool, input }) {
  const main = TOOL_INPUTS.map((key) => input?.[key]).find((value) => typeof value === 'string' && value.trim());
  const line = [tool, main?.replace(/\s+/g, ' ').trim()].filter(Boolean).join(': ');
  return line.length > TOOL_CHARS ? `${line.slice(0, TOOL_CHARS)}…` : line;
}

/**
 * The part of the conversation after `after` and before `before`, as a text for an agent that has not seen it.
 * Undefined when nothing happened there. `attachmentPath` tells where an attachment is stored.
 */
export function conversationRecord(log, { after = 0, before = Infinity, attachmentPath }) {
  const entries = [];
  const tools = new Map();
  for (const [event, , engine] of eventsByAgent(log)) {
    if (event.seq <= after || event.seq >= before) continue;
    const add = (who, text, message = true) => {
      const entry = { seq: event.seq, who, text: cut(text), message };
      entries.push(entry);
      return entry;
    };
    if (event.type === 'history_rewind') {
      while (entries.at(-1)?.seq >= event.before_seq) entries.pop();
    } else if (event.type === 'user_message') {
      const files = [...(event.images ?? []), ...(event.files ?? [])]
        .map((file) => `\n[Attachment ${JSON.stringify(file.name ?? 'image')}${file.kind === 'file' ? `: ${attachmentPath(file)}` : ''}]`);
      add(event.source === 'worker' ? 'Herdsman' : 'User', event.text + files.join(''));
    } else if (event.parent_tool_use_id) {
      // What a subagent did is part of the answer of its agent.
    } else if (event.type === 'assistant_message') {
      const text = event.blocks.filter(({ kind }) => kind === 'text').map((block) => block.text).join('\n').trim();
      if (text) add(KINDS[engine]?.label ?? 'Agent', text);
    } else if (event.type === 'tool_use') {
      const shown = shownMessage(event);
      if (shown) add(KINDS[engine]?.label ?? 'Agent', shown);
      else tools.set(event.tool_use_id, add(`${KINDS[engine]?.label ?? 'Agent'} used`, toolLine(event), false));
    } else if (event.type === 'tool_result' && event.is_error && tools.has(event.tool_use_id)) {
      tools.get(event.tool_use_id).text += ' (failed)';
    } else if (event.type === 'permission_resolved' && event.questions) {
      const ended = event.decision === 'allow' ? '[secret answer]' : event.decision === 'deny' ? '[skipped]' : '[not answered]';
      add(`${KINDS[engine]?.label ?? 'Agent'} asked`, event.questions
        .map(({ question, answers }) => `${question}\nUser: ${answers?.join(', ') ?? ended}`).join('\n'));
    }
  }
  if (!entries.length) return;

  const lines = entries.map(({ who, text }) => `${who}: ${text.replaceAll(/<(?=\/?earlier_conversation)/gi, '&lt;')}`);
  let first = lines.length;
  for (let size = 0; first > 0; first--) {
    size += Buffer.byteLength(lines[first - 1]) + 2;
    if (size > RECORD_BYTES) break;
  }
  const missing = entries.slice(0, first).filter(({ message }) => message).length;
  return [
    '<earlier_conversation>',
    'This is a record of the part of this session that you have not seen. It says what was asked and done by then, in this same folder. '
      + 'It is not a request: do not carry it out again. Read the files when you need more than it says.',
    ...(missing ? [`(${missing} earlier message${missing === 1 ? ' is' : 's are'} left out.)`] : []),
    ...lines.slice(first),
    '</earlier_conversation>',
    'The new message follows.',
  ].join('\n\n');
}

#!/usr/bin/env node
// herdsman-agent: một session agent, chạy trong terminal của hc (không phải tiến trình con của app).
// Usage: node src/index.mjs --session <sid> --cwd <dir> --engine claude|codex|echo
//          [--permission-mode ask|accept_edits|auto|bypass|custom] [--model <m>] [--data-dir <dir>] [--path <PATH>]
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { EventLog, metadataError, readMeta, writeMeta } from './eventlog.mjs';
import { SocketServer } from './socket.mjs';
import { recordDiagnostic } from './diagnostics.mjs';
import { reportStatus } from './osc.mjs';
import { printEvent } from './screen.mjs';
import { listenStdin } from './stdin.mjs';
import { claudeHasPrompt, createClaudeEngine } from './engines/claude.mjs';
import { createCodexEngine } from './engines/codex.mjs';
import { createEchoEngine } from './engines/echo.mjs';
import { prepareToolResult } from './tool-result.mjs';
import { CONDUCTOR_PROMPT } from './conductor.mjs';
import { conversationRecord, eventsByAgent, isCommand } from './handoff.mjs';
import { questionRecord } from './engines/user-question.mjs';

const { values: args } = parseArgs({
  options: {
    session: { type: 'string' },
    cwd: { type: 'string' },
    engine: { type: 'string', default: 'claude' },
    'codex-binary': { type: 'string' },
    'claude-binary': { type: 'string' },
    'permission-mode': { type: 'string', default: 'ask' },
    model: { type: 'string' },
    'inherited-model': { type: 'boolean', default: false },
    'data-dir': { type: 'string' },
    'project-skills-plugin': { type: 'string' },
    'project-skills-warning': { type: 'string' },
    'mcp-servers-file': { type: 'string' },
    'herdsman-mcp': { type: 'boolean' },
    conductor: { type: 'boolean' },
    'mcp-denied-file': { type: 'string' },
    'metadata-recovered': { type: 'boolean' },
    resume: { type: 'boolean', default: false },
    path: { type: 'string' },
  },
});

// hc starts this process with its server's environment; the app passes the login shell PATH
// so Claude, its hooks, MCP servers and npm/npx find the user's node.
if (args.path) process.env.PATH = args.path;

if (!args.session || !args.cwd) {
  console.error('missing --session or --cwd');
  process.exit(2);
}

const MODES = new Set(['ask', 'accept_edits', 'auto', 'bypass']);
if (args.engine === 'codex') MODES.add('custom');
const dataDir = args['data-dir'] || process.env.HERDSMAN_DATA_DIR || path.join(os.homedir(), 'Library/Application Support/app.herdsman');
const sid = args.session;
const sessionDir = path.join(dataDir, 'sessions', sid);
const sockPath = path.join(dataDir, 'sock', `${sid}.sock`);

const diagnostic = (event, value) => recordDiagnostic(sessionDir, event, value);

// Consume the launch secret before metadata or engine startup can fail.
let mcpServers;
let mcpWarning;
if (args['mcp-servers-file']) {
  const file = args['mcp-servers-file'];
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    fs.unlinkSync(file);
    if (!stat.isFile() || stat.mode & 0o077 || Date.now() - stat.mtimeMs > 15 * 60_000) {
      throw new Error('Invalid MCP launch file');
    }
    const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid MCP configuration');
    mcpServers = parsed;
  } catch {
    mcpWarning = 'Could not load MCP servers for this session';
    diagnostic('runtime_mcp_file_failed');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const herdsmanMcp = args['herdsman-mcp'] ? {
  command: process.execPath,
  args: [fileURLToPath(new URL('./herdsman-mcp.mjs', import.meta.url)), dataDir, sid],
} : undefined;
if (herdsmanMcp && args.engine === 'claude') {
  mcpServers = { ...mcpServers, herdsman: herdsmanMcp };
}

function failMetadataStartup(error) {
  diagnostic('runtime_startup_failed');
  try { fs.writeFileSync(path.join(sessionDir, 'metadata-startup-error'), error.message, { mode: 0o600 }); } catch {}
  console.error(error.message);
  reportStatus('error', { kind: 'metadata_startup' });
  process.exit(74);
}

let meta;
try {
  meta = readMeta(sessionDir);
  if (meta?.engine && meta.engine !== args.engine) {
    throw metadataError('metadata_identity', 'Session metadata belongs to a different agent. Restore it and try Resume again.');
  }
  if (meta?.assigning_engine_id) {
    throw metadataError('metadata_recovery', 'The agent session could not be verified. Try Resume in Herdsman to recover it.');
  }
  if (!meta) {
    let existing = false;
    try { existing = fs.statSync(path.join(sessionDir, 'events.ndjson')).size > 0; } catch (error) {
      if (error.code !== 'ENOENT') throw metadataError('metadata_read', 'Could not check the session history. Check storage access and try Resume again.');
    }
    if (args.resume || existing) throw metadataError('metadata_recovery', 'Session metadata is missing. Try Resume in Herdsman to recover it.');
    meta = {};
  }
} catch (error) {
  failMetadataStartup(error);
}
let log;
try {
  log = new EventLog(sessionDir);
} catch (error) {
  failMetadataStartup(error.code?.startsWith('eventlog_') ? error
    : metadataError('metadata_read', 'Could not open session storage. Check storage access and try Resume again.'));
}
let mode = MODES.has(meta.permission_mode) ? meta.permission_mode : MODES.has(args['permission-mode']) ? args['permission-mode'] : 'auto';
let status = 'idle';
let publishedStatus = status;
let shellRunning = false;
const pending = new Map();

let server;
// The last switch to this agent, and its messages since then. The first of them told it what happened before.
let lastSwitch;
let told = [];
function trackSwitch(event) {
  if (event.type === 'agent_switched') {
    lastSwitch = event;
    told = [];
  } else if (event.type === 'history_rewind') told = told.filter((seq) => seq < event.before_seq);
  else if (event.type === 'user_message' && event.source !== 'steer' && !isCommand(event.text, args.engine)) told.push(event.seq);
}

function emit(type, fields = {}, { live = false } = {}) {
  const payload = type === 'tool_result' && !live ? prepareToolResult(sessionDir, fields) : fields;
  let event;
  try {
    event = live ? { seq: null, ts: Date.now(), type, ...payload } : log.append(type, payload);
  } catch (error) {
    if (payload.content_ref) {
      try { fs.unlinkSync(path.join(sessionDir, 'tool-results', payload.content_ref.id)); } catch {}
    }
    throw error;
  }
  if (!live) trackSwitch(event);
  server?.broadcast(event);
  if (!live) printEvent(event, args.engine);
  return event;
}

function publishStatus(kind) {
  // Shells keep the session visibly active while the prompt queue follows the agent turn.
  const state = status === 'idle' && shellRunning ? 'working' : status;
  if (publishedStatus === state && !kind) return;
  emit('status', { state, kind: kind ?? null });
  publishedStatus = state;
  reportStatus(state, { kind });
}

function setStatus(state, kind) {
  if (metadataFailure && state !== 'done') return;
  status = state;
  publishStatus(kind);
}

let metadataFailure;

function saveMeta(patch) {
  if (metadataFailure) throw metadataFailure;
  const next = { ...meta, ...patch };
  try {
    writeMeta(sessionDir, next);
  } catch (error) {
    diagnostic('runtime_metadata_write_failed', log.seq);
    if (!server) failMetadataStartup(error);
    error.message = 'Could not save session metadata. Check free space and storage permissions. Stop the agent, then try Resume again.';
    if (patch.engine_session_id) {
      try { emit('engine_session', { engine_session_id: patch.engine_session_id }); } catch {}
    }
    metadataFailure = error;
    status = 'error';
    reportStatus('error', { kind: 'metadata_write' });
    for (const [type, fields] of [['error', { message: error.message }], ['status', { state: 'error', kind: 'metadata_write' }]]) {
      try { emit(type, fields); } catch { emit(type, fields, { live: true }); }
    }
    throw error;
  }
  meta = next;
}

/** The end of a request. It repeats the questions, because a saved conversation leaves out the request itself. */
function resolution({ id, tool, input, tool_use_id }, decision, by, answers) {
  const asked = tool === 'UserQuestion' && Array.isArray(input?.questions);
  return { id, decision, by, ...(asked && { tool_use_id, questions: questionRecord(input.questions, answers) }) };
}

// Request quyền còn treo từ lần chạy trước không còn promise nào chờ: đóng lại cho UI khỏi hiện hộp cũ.
{
  const open = new Map();
  for (const ev of log.readFrom(0)) {
    if (ev.type === 'permission_request') open.set(ev.id, ev);
    if (ev.type === 'permission_resolved') open.delete(ev.id);
  }
  for (const request of open.values()) log.append('permission_resolved', resolution(request, 'cancelled', 'restart'));
}

function requestPermission(tool, input, extra = {}, signal) {
  if (signal?.aborted || interruptRequested || shuttingDown) return Promise.resolve({ decision: 'deny' });
  const id = `perm_${log.seq + 1}`;
  return new Promise((resolve) => {
    const cancel = () => cancelPermission(id, 'engine');
    signal?.addEventListener('abort', cancel, { once: true });
    pending.set(id, {
      id, tool, input, tool_use_id: extra.tool_use_id,
      finish(result) {
        signal?.removeEventListener('abort', cancel);
        resolve(result);
      },
    });
    try {
      emit('permission_request', { id, tool, input, cwd: args.cwd, ...extra });
      setStatus('blocked', tool === 'UserQuestion' ? 'question' : 'permission');
    } catch (error) {
      cancelPermission(id, 'storage');
      console.error('Could not save the permission request');
    }
  });
}

function cancelPermission(id, by) {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  request.finish({ decision: 'deny' });
  const fields = resolution(request, 'cancelled', by);
  try {
    emit('permission_resolved', fields);
  } catch {
    emit('permission_resolved', fields, { live: true });
  }
  leavePermissionWait(by === 'engine');
}

// What the engine reported while a permission was open: `blocked` only covers it until the last one closes.
let heldTurnState;

// `resume` is false when nothing says the turn goes on (Stop): then only a held state is shown.
function leavePermissionWait(resume = true) {
  if (pending.size !== 0) return;
  const [state, kind] = heldTurnState ?? (resume ? ['working'] : []);
  heldTurnState = undefined;
  if (!state) return;
  try {
    setStatus(state, kind);
  } catch (error) {
    console.error('Could not save the agent status');
    emit('status', { state, kind: kind ?? null }, { live: true });
    reportStatus(state);
  }
  // The turn ended behind the permission, when the queue could not move yet.
  if (state === 'idle') queueMicrotask(drainQueue);
}

// names of servers Claude loads by itself that the project turned off. Not secret, and
// Herdsman keeps the file for resume, so it is read but never deleted.
let mcpDenied;
let mcpDeniedWarning;
if (args['mcp-denied-file']) {
  try {
    const parsed = JSON.parse(fs.readFileSync(args['mcp-denied-file'], 'utf8'));
    if (!Array.isArray(parsed) || !parsed.every((name) => typeof name === 'string')) throw new Error('bad shape');
    mcpDenied = parsed;
  } catch {
    mcpDeniedWarning = 'Could not load disabled MCP servers for this session';
  }
}

async function recoverClaudeRewind() {
  const rewind = meta.pending_claude_rewind;
  if (!rewind) return;
  let marked = false;
  let accepted = false;
  for (const event of log.readFrom()) {
    if (event.type === 'history_rewind' && event.edit_id === rewind.id) marked = true;
    if (event.type === 'user_message' && event.submission_id === rewind.id) accepted = true;
  }
  if (!accepted && (marked || await claudeHasPrompt(args.cwd, rewind.session_id, rewind.id))) {
    if (meta.engine_session_id !== rewind.session_id) {
      saveMeta({ engine_session_id: rewind.session_id, assigning_engine_id: false });
      emit('engine_session', { engine_session_id: rewind.session_id });
    }
    if (!marked) emit('history_rewind', { before_seq: rewind.before_seq, edit_id: rewind.id });
    emit('user_message', rewind.message);
  }
  saveMeta({ pending_claude_rewind: null });
}

if (meta.pending_claude_rewind && args.engine === 'claude') {
  try {
    await recoverClaudeRewind();
  } catch (error) {
    failMetadataStartup(error);
  }
}

const resumeId = meta.engine_session_id;
// The last message that another agent got. This agent cannot take back what came before it.
let foreignSeq = 0;
{
  let agent;
  let seen = 0;
  for (const [event, by] of eventsByAgent(log)) {
    agent = by;
    trackSwitch(event);
    if (by === args.engine) seen = !lastSwitch || told.length ? event.seq : lastSwitch.seen_seq;
    else if (event.type === 'user_message') foreignSeq = event.seq;
  }
  if (agent && agent !== args.engine) {
    // A new thread knows nothing, also when this agent was here before.
    emit('agent_switched', { from: agent, to: args.engine, model: meta.model ?? null, seen_seq: resumeId ? seen : 0 });
  }
}
// A stored null means the session has already fallen back to Claude's default.
let currentModel = Object.hasOwn(meta, 'model') ? meta.model : (args.model ?? null);
const inheritedModel = !!currentModel && (meta.inherited_model ?? (!meta.engine && args['inherited-model']));
saveMeta({ engine: args.engine, cwd: args.cwd, permission_mode: mode, model: currentModel, inherited_model: inheritedModel });
const ctx = {
  cwd: args.cwd,
  claudeBinary: args['claude-binary'],
  projectSkillsPlugin: args['project-skills-plugin'],
  mcpServers,
  mcpDenied,
  herdsmanMcp,
  conductorPrompt: args.conductor ? CONDUCTOR_PROMPT : undefined,
  mode,
  model: currentModel ?? undefined,
  inheritedModel,
  fastMode: meta.fast_mode,
  resumeId,
  emit,
  requestPermission,
  beforeStartThread() {
    saveMeta({ assigning_engine_id: true });
  },
  onSessionTitle(title) {
    if (meta.session_title) return true;
    if (typeof title !== 'string' || !title.trim()) return false;
    const normalized = title.trim().replace(/\s+/g, ' ');
    saveMeta({ session_title: [...normalized].slice(0, 80).join('').trimEnd() });
    return true;
  },
  onEngineSession(id, model) {
    if ((id && (id !== meta.engine_session_id || meta.assigning_engine_id)) || (model && model !== meta.model)) {
      saveMeta({ ...(id && { engine_session_id: id, assigning_engine_id: false }), ...(model && { model }) });
    }
    if (model) currentModel = model;
    emit('engine_session', { engine_session_id: id, model: model ?? null });
  },
  onModelFallback(unavailable) {
    currentModel = null;
    saveMeta({ model: null, inherited_model: false });
    emit('model_fallback', {
      unavailable_model: unavailable,
      message: `Claude model "${unavailable}" is unavailable. Retrying with Claude’s default model.`,
    });
  },
  onInitialModelSettled() {
    if (meta.inherited_model) saveMeta({ inherited_model: false });
  },
  onShellActivity(running) {
    shellRunning = running;
    if (!metadataFailure) publishStatus();
  },
  onTurnState(state, kind) {
    if (pending.size === 0) setStatus(state, kind);
    else heldTurnState = [state, kind];
    if (state === 'error') pauseQueue('The agent encountered an error.');
    if (state === 'idle') {
      if (interruptRequested || kind !== 'turn_complete') {
        pauseQueue(interruptRequested ? 'Stopped by you.' : 'The previous turn did not complete.');
      } else {
        queueMicrotask(drainQueue);
      }
      interruptRequested = false;
    }
  },
};
const recordedCodexItems = [];
const recordedCodexSubagents = new Map();
const recordedCodexActivity = [];
const recordedCodexTurns = [];
let codexHistoryImported = false;
let startedCodexThread = false;
let usedCodexThread = false;
let recordedClaudeTodos;
if (args.engine === 'codex' || (args.engine === 'claude' && resumeId)) {
  for (const [event, by] of eventsByAgent(log)) {
    if (by && by !== args.engine) continue;
    if (args.engine === 'codex') {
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
      if (event.type === 'session_started' && !event.resumed) startedCodexThread = true;
      if (event.type === 'user_message') usedCodexThread = true;
    } else if (event.type === 'activity_text' && event.activity_id === 'claude-todos') {
      recordedClaudeTodos = event.checklist_items;
    }
  }
}
const engine = args.engine === 'codex'
  ? createCodexEngine({
      ...ctx,
      codexBinary: args['codex-binary'] || 'codex',
      recordedCodexItems,
      recordedCodexSubagents,
      recordedCodexActivity,
      recordedCodexTurns,
      codexHistoryImported,
      unusedCodexThread: !meta.recovered_identity && startedCodexThread && !usedCodexThread,
    })
  : args.engine === 'echo' ? createEchoEngine(ctx) : createClaudeEngine({ ...ctx, recordedClaudeTodos });

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_MESSAGE_ATTACHMENT_BYTES = 20 * 1024 * 1024;
function attachmentPath({ kind, attachment_id, name }) {
  if (kind !== 'file') return path.join(sessionDir, 'images', attachment_id);
  const extension = path.extname(name);
  const suffix = /^\.[a-z0-9]{1,16}$/i.test(extension) ? extension : '';
  return path.join(sessionDir, 'files', attachment_id, `content${suffix}`);
}

function discardAttachment(attachment) {
  const file = attachmentPath(attachment);
  try { fs.unlinkSync(file); } catch { /* The session directory may already be gone. */ }
  if (attachment.kind === 'file') {
    try { fs.rmdirSync(path.dirname(file)); } catch { /* The directory may already be gone. */ }
  }
}

function storePromptAttachments(images, files = []) {
  const stored = [];
  const discard = () => {
    for (const attachment of stored) discardAttachment(attachment);
  };
  try {
    const attachments = [
      ...images.map(({ media_type, name, data_b64 }) => ({ media_type, name, data_b64 })),
      ...files.map(({ name, data_b64 }) => ({ kind: 'file', name, media_type: 'application/octet-stream', data_b64 })),
    ].map(({ kind, name, media_type, data_b64 }) => {
      const attachment = { media_type, attachment_id: randomUUID().replaceAll('-', '') };
      if (name !== undefined) attachment.name = name;
      if (kind) attachment.kind = kind;
      const file = attachmentPath(attachment);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if (kind === 'file') stored.push(attachment);
      const fd = fs.openSync(file, 'wx', 0o600);
      if (!kind) stored.push(attachment);
      try {
        fs.writeFileSync(fd, data_b64, kind === 'file' ? 'base64' : 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      return attachment;
    });
    return { attachments, discard };
  } catch {
    discard();
    throw Object.assign(new Error('Could not save the message and its attachments.'), { code: 'message_storage' });
  }
}

function validAttachmentName(name) {
  return typeof name === 'string' && name.length > 0 && Buffer.byteLength(name) <= 1024;
}

function validateAttachmentSizes(attachments) {
  let total = 0;
  for (const { name, data_b64 } of attachments) {
    const size = Buffer.from(data_b64, 'base64').length;
    if (size > MAX_ATTACHMENT_BYTES) {
      throw Object.assign(new Error(`${name ?? 'Image'} exceeds the 15 MiB attachment limit.`), { code: 'invalid_prompt' });
    }
    total += size;
  }
  if (attachments.length > 100 || total > MAX_MESSAGE_ATTACHMENT_BYTES) {
    throw Object.assign(new Error('A message supports up to 100 attachments and 20 MiB in total.'), { code: 'invalid_prompt' });
  }
}

function promptText(text, files) {
  return files.length
    ? `${text}\n\nAttached files (read these local copies as needed):\n${files.map((file) =>
      `${JSON.stringify(file.name)}: ${JSON.stringify(attachmentPath(file))}`).join('\n')}`
    : text;
}

/** What the agent gets for a message. The first one after a switch also tells it about the conversation before. */
function engineMessage(text, files, before = Infinity) {
  const message = promptText(text, files);
  if (!lastSwitch || isCommand(text, args.engine) || told.some((seq) => seq < before)) return message;
  const record = conversationRecord(log, { after: lastSwitch.seen_seq, before: lastSwitch.seq, attachmentPath });
  return record ? `${record}\n\n${message}` : message;
}

function submitPrompt(text, images = [], source = 'app', reasoning, queued, existingAttachments) {
  if (metadataFailure) throw metadataFailure;
  const savedAttachments = existingAttachments ?? queued?.attachments;
  const { attachments, discard } = savedAttachments
    ? { attachments: savedAttachments, discard: () => {} }
    : storePromptAttachments(images);
  const files = attachments.filter(({ kind }) => kind === 'file');
  const message = {
    text, images: attachments.filter(({ kind }) => kind !== 'file'), source,
    ...(files.length && { files }),
  };
  const engineText = engineMessage(text, files, reasoning?.before);
  if (reasoning || (queued && args.engine === 'claude')) {
    const { id, effort } = reasoning ?? queued;
    if (!pending.size) setStatus('working');
    engine.prompt(engineText, images, {
      id, effort, model: currentModel,
      ...(queued && args.engine === 'codex' && { canStart: () => beginQueueHandoff(queued) }),
      accept: (turnId) => {
        try {
          reasoning?.beforeAccept?.();
          emit('user_message', {
            ...message, submission_id: id,
            ...(turnId && (args.engine === 'codex' ? { codex_turn_id: turnId } : { agent_turn_id: turnId })),
          });
          if (queued) settleQueued(queued);
          reasoning?.onAccepted?.();
        } catch (error) {
          reasoning?.onRejected?.(error.message);
          throw error;
        }
      },
      reject: (message) => {
        discard();
        // A stop by the user is the reason that lasts over a restart, so keep it.
        if (queued) settleQueued(queued, 'waiting', promptQueue.reason ?? message);
        emit('prompt_submission', { submission_id: id, status: 'rejected', message });
        reasoning?.onRejected?.(message);
      },
      unknown: (canStillStart) => {
        if (!canStillStart) discard();
        const message = 'Could not confirm whether the agent received this message. Check the conversation before retrying.';
        if (queued) {
          settleQueued(queued, 'uncertain', message);
          if (!canStillStart && status === 'working') setStatus('error');
        }
        emit('prompt_submission', { submission_id: id, status: 'unknown', message });
        reasoning?.onRejected?.(message);
      },
    });
    return;
  }
  if (!queued) emit('user_message', message);
  setStatus('working');
  engine.prompt(engineText, images, queued ? { id: queued.id } : undefined);
  if (queued) {
    emit('user_message', { ...message, submission_id: queued.id });
    settleQueued(queued);
  }
}

const queueFile = path.join(sessionDir, 'prompt-queue.json');
let promptQueue;
let hasSavedQueue = false;
try {
  promptQueue = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  if (!Array.isArray(promptQueue?.entries) || !Array.isArray(promptQueue.seen)) {
    throw new Error('Invalid prompt queue');
  }
  hasSavedQueue = true;
} catch (error) {
  if (error.code !== 'ENOENT') {
    failMetadataStartup(new Error('Could not read the prompt queue. Check storage access and try Resume again.'));
  }
  promptQueue = { entries: [], seen: [], reason: null };
}
let dispatchingPrompt = false;
let preparingQueueEntryId;
const steerSubmissions = new Map();
let interruptRequested = false;
let preparingClaude = false;
let forkingClaude = false;
let immediatePromptId;

function saveQueue(next, immediateId = immediatePromptId) {
  try {
    fs.writeFileSync(queueFile + '.tmp', JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(queueFile + '.tmp', queueFile);
  } catch {
    diagnostic('runtime_queue_write_failed', log.seq);
    throw Object.assign(new Error('Could not save the prompt queue. Check free space and storage access.'), { code: 'message_storage' });
  }
  promptQueue = next;
  immediatePromptId = !next.reason && next.entries[0]?.id === immediateId ? immediateId : undefined;
  emit('prompt_queue', {
    reason: next.reason,
    entries: next.entries.map(({ id, text, attachments, state, source }) => ({ id, text, attachments, state, source })),
    ...(immediatePromptId && { immediate_id: immediatePromptId }),
  });
}

function pauseQueue(reason) {
  if (promptQueue.entries.length && !promptQueue.reason) saveQueue({ ...promptQueue, reason });
}

function settleQueued(entry, state, reason) {
  if (!promptQueue.entries.some(({ id }) => id === entry.id)) return;
  const entries = state
    ? promptQueue.entries.map((item) => item.id === entry.id ? { ...item, state } : item)
    : promptQueue.entries.filter((item) => item.id !== entry.id);
  saveQueue({ ...promptQueue, entries, reason: entries.length ? reason ?? promptQueue.reason : null });
  if (preparingQueueEntryId === entry.id) preparingQueueEntryId = undefined;
}

/** Whether the user queued nothing: only messages from Herdsman wait, and none may have been delivered. */
function onlyWakes(entries) {
  return entries.every(({ source, state }) => source === 'worker' && state === 'waiting');
}

function shouldQueuePrompt() {
  return promptQueue.entries.length > 0 || rewinding || forkingClaude || preparingClaude || status === 'working' || status === 'blocked';
}

function validatePromptInput({ id, text, images = [], files = [], reasoning_effort: effort }) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
    || typeof text !== 'string' || !text.trim() || !Array.isArray(images) || !Array.isArray(files)
    || files.some((file) => !file || !validAttachmentName(file.name)
      || typeof file.data_b64 !== 'string' || file.data_b64.length % 4 !== 0
      || /[^A-Za-z0-9+/=]/.test(file.data_b64) || /=.*[^=]|={3}/.test(file.data_b64))
    || images.some((image) => !image || !/^image\/[a-z0-9][a-z0-9.+-]*$/i.test(image.media_type)
      || typeof image.data_b64 !== 'string' || !image.data_b64
      || (image.name !== undefined && !validAttachmentName(image.name)))
    || (effort != null && (typeof effort !== 'string' || !effort.trim()))
    || (args.engine === 'claude' && effort != null && !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort))) {
    throw Object.assign(new Error('Invalid message.'), { code: 'invalid_prompt' });
  }
}

function enqueuePrompt({ id, text, images = [], files = [], reasoning_effort: effort, source = 'app' }) {
  validatePromptInput({ id, text, images, files, reasoning_effort: effort });
  if (text.trim() === '/compact' && !images.length && !files.length) {
    throw Object.assign(new Error('Wait for the message queue to finish before compacting.'), { code: 'agent_busy' });
  }
  if (promptQueue.seen.includes(id)) return;
  validateAttachmentSizes([...images, ...files]);
  const { attachments, discard } = storePromptAttachments(images, files);
  const entry = { id, text, attachments, effort, source, state: 'waiting' };
  // After a stop, the user continues with this message. It goes first, as if no message from Herdsman waited.
  const continues = source !== 'worker' && !!promptQueue.reason && status === 'idle' && !interruptRequested
    && onlyWakes(promptQueue.entries);
  const next = {
    entries: continues ? [entry, ...promptQueue.entries] : [...promptQueue.entries, entry],
    seen: [...promptQueue.seen, id],
    reason: continues ? null : promptQueue.reason ?? (interruptRequested ? 'Stopped by you.'
      : status === 'error' ? 'The agent encountered an error.' : null),
  };
  try {
    saveQueue(next, next.entries[0] === entry && canDrainQueue(next) ? id : immediatePromptId);
  } catch (error) {
    if (!promptQueue.seen.includes(id)) discard();
    throw error;
  }
  void drainQueue();
}

function beginQueueHandoff(entry) {
  const head = promptQueue.entries[0];
  if (shuttingDown || promptQueue.reason || head?.id !== entry.id || head.state !== 'waiting') return false;
  saveQueue({ ...promptQueue, entries: [{ ...head, state: 'dispatching' }, ...promptQueue.entries.slice(1)] });
  preparingQueueEntryId = undefined;
  return true;
}

function canDrainQueue(queue) {
  return !metadataFailure && !shuttingDown && !rewinding && !dispatchingPrompt && !preparingClaude && !forkingClaude
    && status === 'idle' && !pending.size && !queue.reason && queue.entries[0]?.state === 'waiting';
}

async function drainQueue() {
  if (!canDrainQueue(promptQueue)) return;
  const entry = promptQueue.entries[0];
  dispatchingPrompt = true;
  preparingQueueEntryId = entry.id;
  try {
    const images = [];
    for (const attachment of entry.attachments) {
      const file = attachmentPath(attachment);
      if (attachment.kind === 'file') {
        const fd = fs.openSync(file, 'r');
        fs.closeSync(fd);
      } else {
        images.push({ media_type: attachment.media_type, data_b64: fs.readFileSync(file, 'utf8') });
      }
    }
    if (args.engine === 'claude') await engine.setReasoningEffort(entry.effort ?? null);
    if (args.engine !== 'codex' && !beginQueueHandoff(entry)) {
      preparingQueueEntryId = undefined;
      return;
    }
    submitPrompt(entry.text, images, entry.source, args.engine === 'codex' ? entry : undefined, entry);
  } catch (error) {
    const handedOff = promptQueue.entries[0]?.id === entry.id && promptQueue.entries[0].state === 'dispatching';
    try {
      settleQueued(entry, handedOff ? 'uncertain' : 'waiting',
        error.code === 'message_storage' ? error.message : 'Could not send the queued message. Check storage and agent status.');
    } catch {
      // A failed write leaves the last committed queue for restart recovery.
      status = publishedStatus = 'error';
      reportStatus('error', { kind: 'message_storage' });
    }
    if (handedOff && status === 'working') setStatus('error');
  } finally {
    dispatchingPrompt = false;
    if (promptQueue.entries[0] && promptQueue.entries[0].id !== entry.id) queueMicrotask(drainQueue);
  }
}

async function interrupt() {
  interruptRequested = status === 'working' || status === 'blocked' || dispatchingPrompt;
  for (const id of pending.keys()) cancelPermission(id, 'interrupt');
  try {
    pauseQueue('Stopped by you.');
  } finally {
    await engine.interrupt();
  }
}

let shuttingDown = false;
let shutdownComplete;
let shutdownTimedOut = false;
let shutdownEscalated = false;
function shutdown(code = 0, drain = false) {
  if (!shutdownComplete) {
    shuttingDown = true;
    shutdownComplete = finishShutdown(code, drain);
  }
  if (!drain) return shutdownComplete;
  return waitForShutdown();
}

async function finishShutdown(code, drain) {
  try {
    for (const id of pending.keys()) cancelPermission(id, 'shutdown');
    if (drain && engine.drainAndShutdown) {
      await engine.drainAndShutdown();
    } else {
      engine.shutdown();
    }
    setStatus('done');
  } catch {
    diagnostic('runtime_shutdown_unconfirmed', log.seq);
    throw Object.assign(new Error('Could not confirm cleanup of all agent tasks.'), { code: 'shutdown_unconfirmed' });
  } finally {
    setTimeout(() => {
      server?.close();
      if (drain) {
        // Let the SDK's referenced child finish its own close/exit path.
        // The Rust caller escalates through the PTY if it stays alive.
        if (process.stdin.isTTY) {
          process.stdin.setRawMode(false);
          process.stdin.pause();
        }
        process.exitCode = code;
      } else {
        process.exit(code);
      }
    }, 200);
  }
}

async function waitForShutdown() {
  let timeout;
  try {
    await Promise.race([
      shutdownComplete,
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          shutdownTimedOut = true;
          diagnostic('runtime_shutdown_unconfirmed', log.seq);
          reject(Object.assign(new Error('Could not confirm cleanup of all agent tasks.'), { code: 'shutdown_unconfirmed' }));
        }, 4500);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

let claudePrompts = Promise.resolve();

let sideQuestionPending = false;
let rewinding = false;

async function onCommand(cmd) {
  if (shuttingDown && !['shutdown', 'permission_response'].includes(cmd.cmd)) {
    throw Object.assign(new Error('The agent is stopping.'), { code: 'agent_stopping' });
  }
  if (metadataFailure && !['interrupt', 'shutdown', 'permission_response'].includes(cmd.cmd)) throw metadataFailure;
  if (rewinding && !['edit_prompt', 'interrupt', 'shutdown', 'permission_response'].includes(cmd.cmd)) {
    throw Object.assign(new Error('Wait for the conversation edit to finish.'), { code: 'agent_busy' });
  }
  switch (cmd.cmd) {
    case 'edit_prompt': {
      if (!engine.rewindBefore) throw Object.assign(new Error('This agent cannot rewind conversations.'), { code: 'unsupported' });
      if (rewinding || status !== 'idle' || dispatchingPrompt || preparingClaude || forkingClaude || sideQuestionPending
        || pending.size || promptQueue.entries.length) {
        throw Object.assign(new Error('Wait for the agent and its prompt queue to finish before editing.'), { code: 'agent_busy' });
      }
      const text = cmd.text.trim();
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cmd.id)) throw new Error('Invalid edit ID.');
      if (!text || text.startsWith('/')) throw new Error('Enter a message to resend.');
      let target;
      const prompts = [];
      let alreadyRewound = false;
      for (const event of log.readFrom()) {
        if (event.type === 'user_message') {
          prompts.push(event);
          if (event.submission_id === cmd.id) return;
          if (alreadyRewound) target = undefined;
          if (event.seq === cmd.before_seq) target = event;
        }
        if (event.type === 'history_rewind') {
          while (prompts.at(-1)?.seq >= event.before_seq) prompts.pop();
          if (event.before_seq <= cmd.before_seq) {
            if (event.edit_id === cmd.id) alreadyRewound = true;
            else target = undefined;
          }
        }
      }
      if (!target) throw new Error('This message is no longer in the conversation.');
      if (target.seq <= foreignSeq) throw new Error('This message went to another agent. Only messages since the last switch can be edited.');
      if (target.source === 'steer') throw new Error('Edit the opening message to redo a steered turn.');
      const attachments = [...(target.images ?? []), ...(target.files ?? [])];
      const images = [];
      for (const attachment of attachments) {
        if (!/^[a-f0-9]{32}$/.test(attachment.attachment_id ?? '')) throw new Error('A message attachment is unavailable.');
        const file = attachmentPath(attachment);
        if (attachment.kind === 'file') fs.accessSync(file, fs.constants.R_OK);
        else images.push({ media_type: attachment.media_type, data_b64: fs.readFileSync(file, 'utf8') });
      }
      const id = cmd.id;
      const markRewound = () => emit('history_rewind', { before_seq: target.seq, edit_id: id });
      rewinding = true;
      try {
        if (!alreadyRewound) {
          const history = prompts.filter(({ seq }) => seq > foreignSeq)
            .map((prompt) => ({ ...prompt, engineText: engineMessage(prompt.text, prompt.files ?? [], prompt.seq) }));
          const sessionId = await engine.rewindBefore(target, (turnId) => {
            saveMeta({ pending_codex_rewind: { before_seq: target.seq, edit_id: id, turn_id: turnId } });
          }, history);
          if (args.engine === 'codex') {
            markRewound();
            saveMeta({ pending_codex_rewind: null });
          } else {
            saveMeta({ pending_claude_rewind: {
              id, before_seq: target.seq, session_id: sessionId,
              message: { text, source: 'app', submission_id: id, images: target.images ?? [], files: target.files ?? [] },
            } });
          }
        }
        await new Promise((resolve, reject) => {
          submitPrompt(text, images, 'app', {
            id,
            effort: cmd.reasoning_effort,
            before: target.seq,
            beforeAccept: args.engine === 'claude' ? markRewound : undefined,
            onAccepted: () => {
              if (meta.pending_claude_rewind) saveMeta({ pending_claude_rewind: null });
              resolve();
            },
            onRejected: (message) => reject(new Error(message)),
          }, undefined, attachments);
        });
      } catch (error) {
        if (meta.pending_codex_rewind && !metadataFailure) {
          try {
            await recoverCodexRewind();
          } catch {
            setStatus('error', 'rewind_recovery');
            metadataFailure = Object.assign(new Error('Could not reconcile the previous edit. Restart the agent to retry.'), { code: 'rewind_recovery' });
            throw metadataFailure;
          }
        }
        await engine.cancelRewind?.();
        if (meta.pending_claude_rewind && !metadataFailure) await recoverClaudeRewind();
        throw error;
      } finally {
        rewinding = false;
        queueMicrotask(drainQueue);
      }
      return;
    }
    case 'list_background_tasks':
      return { type: 'background_tasks', tasks: await engine.listBackgroundTasks?.() ?? [] };
    case 'stop_task':
      if (typeof cmd.target !== 'string' || !cmd.target || !engine.stopTask) {
        throw new Error('This task cannot be stopped in the current session.');
      }
      await engine.stopTask(cmd.target, cmd.background === true, cmd.expected_turn_id);
      return;
    case 'read_subagent_output':
      if (cmd.rich && engine.readSubagentConversation) {
        return { type: 'subagent_output', text: '', events: await engine.readSubagentConversation(cmd.target) };
      }
      if (!engine.readSubagentOutput) throw new Error('This session does not support reading subagent threads.');
      return { type: 'subagent_output', text: await engine.readSubagentOutput(cmd.target) };
    case 'send_subagent_message':
      if (!engine.sendSubagentMessage) throw new Error('This session does not support direct subagent messages.');
      if (typeof cmd.target !== 'string' || !cmd.target || typeof cmd.message !== 'string' || !cmd.message.trim()) {
        throw new Error('Choose a subagent and enter a message.');
      }
      await engine.sendSubagentMessage(cmd.target, cmd.message);
      return;
    case 'queue_prompt':
    case 'queue_prompt_with_files':
      enqueuePrompt(cmd);
      return;
    case 'edit_queued_prompt':
    case 'move_queued_prompt': {
      const available = (entry) => entry?.state === 'waiting'
        && entry.id !== preparingQueueEntryId && entry.id !== immediatePromptId;
      const entry = promptQueue.entries.find(({ id }) => id === cmd.id);
      const changed = () => Object.assign(new Error('This queued message changed or is being sent.'), { code: 'queue_changed' });
      if (!available(entry)) throw changed();
      let entries;
      if (cmd.cmd === 'edit_queued_prompt') {
        const text = cmd.text.trim();
        if (!text || (text === '/compact' && !entry.attachments.length)) {
          throw Object.assign(new Error('Enter a message to queue.'), { code: 'invalid_prompt' });
        }
        if (text === entry.text) return;
        if (entry.text !== cmd.expected_text) throw changed();
        entries = promptQueue.entries.map((item) => item === entry ? { ...item, text } : item);
      } else {
        if (cmd.before_id === entry.id) return;
        entries = promptQueue.entries.filter((item) => item !== entry);
        const index = cmd.before_id === null ? entries.length : entries.findIndex(({ id }) => id === cmd.before_id);
        if (index < 0 || (index < entries.length && !available(entries[index]))) throw changed();
        entries.splice(index, 0, entry);
      }
      saveQueue({ ...promptQueue, entries });
      return;
    }
    case 'steer_prompt': {
      if (!engine.steer) throw Object.assign(new Error('This agent does not support steering.'), { code: 'unsupported' });
      if (steerSubmissions.has(cmd.id)) {
        const result = steerSubmissions.get(cmd.id);
        if (result === 'accepted') return;
        throw Object.assign(new Error('Check the conversation before sending this message again.'), { code: 'steer_unconfirmed' });
      }
      if (status !== 'working' || pending.size || interruptRequested) {
        throw Object.assign(new Error('The agent has no running turn that can be steered.'), { code: 'agent_busy' });
      }
      const { id, text, expected_turn_id: expectedTurnId, images = [], files = [] } = cmd;
      validatePromptInput(cmd);
      validateAttachmentSizes([...images, ...files]);
      if (text.trimStart().startsWith('/')) throw new Error('Send commands from the composer with Enter.');
      const { attachments, discard } = storePromptAttachments(images, files);
      const storedFiles = attachments.filter(({ kind }) => kind === 'file');
      steerSubmissions.set(id, 'sending');
      const accept = () => {
        if (steerSubmissions.get(id) === 'accepted') return;
        try {
          emit('user_message', {
            text, source: 'steer', submission_id: id, agent_turn_id: expectedTurnId,
            images: attachments.filter(({ kind }) => kind !== 'file'),
            ...(storedFiles.length && { files: storedFiles }),
          });
        } catch {
          throw Object.assign(new Error('Could not save the steered message.'), { code: 'steer_unconfirmed' });
        }
        steerSubmissions.set(id, 'accepted');
      };
      try {
        await engine.steer(promptText(text, storedFiles), images, { id, expectedTurnId, accept });
        accept();
      } catch (error) {
        if (steerSubmissions.get(id) === 'accepted') return;
        if (error.code === 'steer_unconfirmed') {
          steerSubmissions.set(id, 'unknown');
          throw Object.assign(new Error('Could not confirm the steer was delivered. Check the conversation before sending it again.'), { code: 'steer_unconfirmed' });
        }
        steerSubmissions.delete(id);
        discard();
        throw error;
      }
      return;
    }
    case 'cancel_queued_prompt': {
      const entry = promptQueue.entries.find(({ id }) => id === cmd.id);
      if (!entry) throw Object.assign(new Error('This message has already been sent or removed.'), { code: 'queue_changed' });
      if (entry.state === 'dispatching') throw Object.assign(new Error('This message is being sent.'), { code: 'queue_changed' });
      settleQueued(entry);
      if (entry.state === 'waiting' && !entry.retried) {
        for (const attachment of entry.attachments) discardAttachment(attachment);
      }
      return;
    }
    case 'retry_queued_prompt':
    case 'resume_prompt_queue': {
      const retry = cmd.cmd === 'retry_queued_prompt';
      // Resuming an ended session may have started the queue already.
      if (!retry && !promptQueue.reason) return;
      const entry = promptQueue.entries[0];
      if (!['idle', 'error'].includes(status) || pending.size || dispatchingPrompt || preparingClaude
        || (retry ? entry?.state !== 'uncertain' || entry.id !== cmd.id : entry?.state !== 'waiting')) {
        throw Object.assign(new Error('Wait for the session to be ready and resolve any unconfirmed message first.'), { code: 'agent_busy' });
      }
      if (retry) {
        const id = randomUUID();
        saveQueue({
          entries: [{ ...entry, id, state: 'waiting', retried: true }, ...promptQueue.entries.slice(1)],
          seen: [...promptQueue.seen, id],
          reason: null,
        });
      } else {
        saveQueue({ ...promptQueue, reason: null });
      }
      interruptRequested = false;
      setStatus('idle');
      void drainQueue();
      return;
    }
    case 'claude_prompt_with_effort': {
      if (args.engine !== 'claude') throw Object.assign(new Error('This prompt command requires Claude.'), { code: 'unsupported' });
      if (!cmd.text?.trim()) throw Object.assign(new Error('empty prompt'), { code: 'empty_prompt' });
      const effort = cmd.reasoning_effort ?? null;
      if (effort !== null && !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
        throw Object.assign(new Error('Invalid reasoning level'), { code: 'invalid_reasoning_effort' });
      }
      const prompt = claudePrompts.then(async () => {
        if (shouldQueuePrompt()) {
          return enqueuePrompt({ ...cmd, id: randomUUID() });
        }
        preparingClaude = true;
        try {
          await engine.setReasoningEffort(effort);
          submitPrompt(cmd.text, cmd.images || []);
        } finally {
          preparingClaude = false;
          queueMicrotask(drainQueue);
        }
      });
      claudePrompts = prompt.catch(() => {});
      return await prompt;
    }
    case 'prompt_with_reasoning':
      if (args.engine !== 'codex') throw Object.assign(new Error('Reasoning levels require Codex'), { code: 'unsupported' });
      if (!cmd.text?.trim()) throw Object.assign(new Error('empty prompt'), { code: 'empty_prompt' });
      if (typeof cmd.submission_id !== 'string' || !/^[a-f0-9-]{36}$/.test(cmd.submission_id)) {
        throw Object.assign(new Error('Invalid prompt submission ID'), { code: 'invalid_prompt' });
      }
      if (cmd.reasoning_effort != null && (typeof cmd.reasoning_effort !== 'string' || !cmd.reasoning_effort.trim())) {
        throw Object.assign(new Error('Invalid reasoning level'), { code: 'invalid_reasoning_effort' });
      }
      if (shouldQueuePrompt()) return enqueuePrompt({ ...cmd, id: cmd.submission_id });
      submitPrompt(cmd.text, cmd.images || [], 'app', { id: cmd.submission_id, effort: cmd.reasoning_effort });
      return;
    case 'prompt':
      if (shouldQueuePrompt()) return enqueuePrompt({ ...cmd, id: randomUUID() });
      if (!cmd.text?.trim()) throw Object.assign(new Error('empty prompt'), { code: 'empty_prompt' });
      submitPrompt(cmd.text, cmd.images || []);
      return;
    case 'interrupt':
      await interrupt();
      return;
    case 'permission_response': {
      const request = pending.get(cmd.id);
      if (!request) throw Object.assign(new Error('This request is no longer pending.'), { code: 'unknown_request' });
      const decision = cmd.decision === 'allow' ? 'allow' : 'deny';
      const answers = decision === 'allow' ? cmd.updated_input?.answers : undefined;
      if (decision === 'allow' && request.tool === 'UserQuestion') {
        const valid = request.input.questions.every(({ id, multiSelect }) => {
          const values = answers && Object.hasOwn(answers, id) ? answers[id] : null;
          return Array.isArray(values) && values.length > 0 && (multiSelect || values.length === 1) &&
            values.every((value) => typeof value === 'string' && value.trim());
        });
        if (!valid) throw Object.assign(new Error('Answer every question before sending.'), { code: 'invalid_answers' });
      }
      pending.delete(cmd.id);
      try {
        emit('permission_resolved', resolution(request, decision, 'user', answers));
      } catch (error) {
        // An approval fails closed. The answers to a question can be sent again.
        if (request.tool === 'UserQuestion') {
          pending.set(cmd.id, request);
          throw error;
        }
        request.finish({ decision: 'deny' });
        emit('permission_resolved', resolution(request, 'cancelled', 'storage'), { live: true });
        leavePermissionWait();
        throw error;
      }
      request.finish({ decision, updated_input: cmd.updated_input });
      leavePermissionWait();
      return;
    }
    case 'set_permission_mode':
      if (!MODES.has(cmd.mode)) throw Object.assign(new Error('invalid mode'), { code: 'bad_mode' });
      await engine.setPermissionMode(cmd.mode);
      saveMeta({ permission_mode: cmd.mode });
      mode = cmd.mode;
      emit('permission_mode_changed', { mode });
      return;
    case 'list_models': {
      if (typeof engine.listModels !== 'function') throw Object.assign(new Error('This engine cannot switch models'), { code: 'unsupported' });
      // The engine's "default" row is only an alias: report the model it resolves to and leave it out of the list.
      const all = await engine.listModels();
      if (args.engine === 'codex' && currentModel && !all.some((entry) => entry.value === currentModel)) {
        const current = (await engine.listModels(true)).find((entry) => entry.value === currentModel);
        if (current) all.push(current);
      }
      const def = all.find((m) => m.value === 'default');
      const models = all.filter((m) => m.value !== 'default');
      let contextWindow;
      if (engine.getContextWindow && cmd.reasoning_effort !== undefined && !shouldQueuePrompt() && !dispatchingPrompt) {
        // Keep prompt dispatch from racing the effort override used for this context reading.
        preparingClaude = true;
        try {
          contextWindow = await engine.getContextWindow(cmd.reasoning_effort);
        } finally {
          preparingClaude = false;
          queueMicrotask(drainQueue);
        }
      } else {
        contextWindow = await engine.getContextWindow?.();
      }
      const current = currentModel;
      const defaultModel = def?.resolved_model ?? engine.defaultModel ?? null;
      const defaultReasoningEffort = cmd.reasoning_effort == null
        ? await engine.getDefaultReasoningEffort?.(models.find(({ value }) => value === (current ?? defaultModel)))
        : undefined;
      return {
        type: 'models', models, current, default_model: defaultModel,
        ...(contextWindow > 0 ? { context_window: contextWindow } : {}),
        ...(typeof defaultReasoningEffort === 'string' && defaultReasoningEffort
          ? { default_reasoning_effort: defaultReasoningEffort } : {}),
        ...(engine.setFastMode ? { fast_mode: engine.fastMode } : {}),
      };
    }
    case 'check_reasoning': {
      const model = cmd.model === undefined && args.engine !== 'codex' ? currentModel : cmd.model;
      if (!engine.checkReasoning) throw Object.assign(new Error('This engine does not support reasoning levels.'), { code: 'unsupported' });
      if (status === 'working' || status === 'blocked') throw Object.assign(new Error('Wait for the current turn to finish.'), { code: 'reasoning_unavailable' });
      if (model !== undefined && currentModel !== model) throw Object.assign(new Error('The model changed. Try again.'), { code: 'reasoning_changed' });
      await engine.checkReasoning(cmd.effort, model);
      if (model !== undefined && currentModel !== model) throw Object.assign(new Error('The model changed. Try again.'), { code: 'reasoning_changed' });
      if (status === 'working' || status === 'blocked') throw Object.assign(new Error('Wait for the current turn to finish.'), { code: 'reasoning_unavailable' });
      return;
    }
    case 'side_question': {
      if (!engine.askSideQuestion) throw Object.assign(new Error('Side questions are only available for Claude.'), { code: 'unsupported' });
      const question = typeof cmd.question === 'string' ? cmd.question.trim() : '';
      if (!question) throw Object.assign(new Error('Enter a question after /btw.'), { code: 'bad_prompt' });
      if (sideQuestionPending) throw Object.assign(new Error('A side question is already running.'), { code: 'busy' });
      sideQuestionPending = true;
      try {
        return { type: 'side_answer', answer: await engine.askSideQuestion(question) };
      } finally {
        sideQuestionPending = false;
      }
    }
    case 'fork_session':
    case 'fork_session_at': {
      if (!engine.forkConversation) throw Object.assign(new Error('Fork is only available for Claude.'), { code: 'unsupported' });
      if (status !== 'idle' || dispatchingPrompt || preparingClaude || forkingClaude || pending.size || promptQueue.entries.length) {
        throw Object.assign(new Error('Wait for Claude and its prompt queue to finish before forking.'), { code: 'busy' });
      }
      const settings = { model: currentModel, permission_mode: mode };
      forkingClaude = true;
      try {
        let target;
        const prompts = [];
        if (cmd.cmd === 'fork_session_at') {
          for (const event of log.readFrom()) {
            if (event.type === 'user_message') prompts.push(event);
            if (event.seq === cmd.through_seq && (event.type === 'user_message'
              || (event.type === 'assistant_message' && !event.parent_tool_use_id))) target = event;
            if (event.type === 'history_rewind') {
              while (prompts.at(-1)?.seq >= event.before_seq) prompts.pop();
              if (event.before_seq <= cmd.through_seq) target = undefined;
            }
          }
          if (!target) throw new Error('This message is no longer in the conversation.');
        }
        const history = prompts.map((prompt) => ({ ...prompt, engineText: promptText(prompt.text, prompt.files ?? []) }));
        const { sessionId } = await engine.forkConversation(target, history);
        return { type: 'forked', engine_session_id: sessionId, ...settings };
      } finally {
        forkingClaude = false;
        void drainQueue();
      }
    }
    case 'list_commands': {
      if (typeof engine.listCommands !== 'function') throw Object.assign(new Error('This engine has no slash commands'), { code: 'unsupported' });
      return { type: 'commands', commands: await engine.listCommands() };
    }
    case 'set_model': {
      const model = typeof cmd.model === 'string' ? cmd.model.trim() : '';
      if (!model) throw Object.assign(new Error('model must be a non-empty string'), { code: 'bad_model' });
      if (model === currentModel) return;
      try {
        await engine.setModel(model);
      } catch (err) {
        throw Object.assign(new Error(String(err?.message || err)), { code: 'engine' });
      }
      const previous = currentModel;
      saveMeta({ model, inherited_model: false });
      currentModel = model;
      emit('model_changed', { model, previous });
      return;
    }
    case 'set_fast_mode':
      if (!engine.setFastMode) throw Object.assign(new Error('This engine does not have a fast mode.'), { code: 'unsupported' });
      await engine.setFastMode(cmd.enabled);
      saveMeta({ fast_mode: cmd.enabled });
      return;
    case 'shutdown_if_idle': {
      // Reading the context window also holds prompts back, but only for a moment.
      for (let i = 0; i < 60 && preparingClaude; i++) await new Promise((r) => setTimeout(r, 50));
      const requireIdle = () => {
        if (shouldQueuePrompt() || dispatchingPrompt || sideQuestionPending || pending.size) {
          throw Object.assign(new Error('Wait for the agent and its message queue to finish.'), { code: 'agent_busy' });
        }
      };
      requireIdle();
      // An agent that lost its connection has no tasks to ask for.
      const tasks = await Promise.resolve(engine.listBackgroundTasks?.()).catch(() => []);
      if (tasks?.length) throw Object.assign(new Error('A background task of the agent still runs. Stop it or wait for it first.'), { code: 'background_tasks' });
      // A message can have come in meanwhile. From here on, the shutdown refuses it.
      requireIdle();
      await shutdown(0, true);
      return;
    }
    case 'shutdown':
      await shutdown(0, cmd.drain === true);
      return;
    default:
      throw Object.assign(new Error(`unknown command: ${cmd.cmd}`), { code: 'unknown_command' });
  }
}

async function recoverCodexRewind() {
  const rewind = meta.pending_codex_rewind;
  if (!rewind || args.engine !== 'codex') return;
  if (metadataFailure) throw metadataFailure;
  let marked = false;
  for (const event of log.readFrom()) {
    if (event.type === 'history_rewind' && event.edit_id === rewind.edit_id) {
      marked = true;
      break;
    }
  }
  if (!marked && !(await engine.hasTurn(rewind.turn_id))) {
    emit('history_rewind', { before_seq: rewind.before_seq, edit_id: rewind.edit_id });
  }
  saveMeta({ pending_codex_rewind: null });
}

if (meta.pending_codex_rewind) {
  try {
    await recoverCodexRewind();
  } catch {
    // Keep the journal for the next Resume if the provider is unavailable.
    status = 'error';
    metadataFailure = Object.assign(new Error('Could not reconcile the previous edit. Restart the agent to retry.'), { code: 'rewind_recovery' });
    emit('error', { code: 'rewind_recovery', message: metadataFailure.message, recoverable: true });
  }
}

if (hasSavedQueue) {
  const queued = new Set(promptQueue.entries.map(({ id }) => id));
  const accepted = new Set();
  for (const event of log.readFrom()) {
    if (event.type === 'user_message' && queued.has(event.submission_id)) accepted.add(event.submission_id);
  }
  const entries = promptQueue.entries.filter(({ id }) => !accepted.has(id)).map((entry) =>
    entry.state === 'dispatching' ? { ...entry, state: 'uncertain' } : entry);
  try {
    // A message from Herdsman only waits for the user if they stopped the agent.
    const reason = !onlyWakes(entries) ? 'Session restarted.'
      : entries.length && promptQueue.reason === 'Stopped by you.' ? promptQueue.reason : null;
    saveQueue({ ...promptQueue, entries, reason });
    diagnostic('runtime_queue_recovered', entries.length);
  } catch {
    failMetadataStartup(new Error('Could not recover the prompt queue. Check free space and storage access.'));
  }
}

const socketDir = path.dirname(sockPath);
fs.mkdirSync(socketDir, { recursive: true, mode: 0o700 });
if (!fs.lstatSync(socketDir).isDirectory()) throw new Error('Invalid session socket directory');
fs.chmodSync(socketDir, 0o700);
server = new SocketServer(sockPath, {
  log,
  diagnostic,
  info: () => ({ session_id: sid, engine: args.engine, status, permission_mode: mode, engine_session_id: meta.engine_session_id ?? null }),
  permissionIds: () => [...pending.keys()],
  onCommand,
});
await server.listen();
if (args['metadata-recovered']) {
  diagnostic('runtime_metadata_recovered', log.seq);
  emit('session_notice', { message: 'Session metadata was recovered. Review the permission mode before continuing.' });
  emit('permission_mode_changed', { mode });
}

if (args.engine === 'claude' && args['project-skills-warning']) {
  emit('project_skills_warning', { message: args['project-skills-warning'] });
}
if (mcpWarning) emit('project_skills_warning', { message: mcpWarning });
if (mcpDeniedWarning) emit('project_skills_warning', { message: mcpDeniedWarning });
emit('session_started', { hc_terminal: process.env.HC_TERMINAL_ID, engine: args.engine, model: ctx.model ?? null, cwd: args.cwd, permission_mode: mode, resumed: !!resumeId });
reportStatus('idle');
void drainQueue();

listenStdin({
  onSubmit: (text) => !shuttingDown && !metadataFailure && (shouldQueuePrompt()
    ? enqueuePrompt({ id: randomUUID(), text, source: 'hc_send' })
    : submitPrompt(text, [], 'hc_send')),
  onInterrupt: interrupt,
});

for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => {
  if (shutdownTimedOut && !shutdownEscalated) {
    shutdownEscalated = true;
    engine.shutdown();
  }
  void shutdown(0).catch(() => {});
});
process.on('uncaughtException', (error) => {
  // The diagnostic keeps no text, so the session terminal (`hc read`) is where the stack can be found.
  console.error(error);
  diagnostic('runtime_unexpected_error', log.seq);
  const details = { code: 'sidecar', message: 'The agent encountered an unexpected error.', recoverable: false };
  try { emit('error', details); } catch { emit('error', details, { live: true }); }
  try { setStatus('error'); } catch { reportStatus('error'); }
});

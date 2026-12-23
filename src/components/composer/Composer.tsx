import { TruncatedText } from '@/components/ui/truncated-text';
// Message box: send, paste/attach images, slash commands, interrupt a turn; permission mode.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Content as DialogContent } from '@radix-ui/react-dialog';
import { ArrowUp, FileIcon, FolderIcon, Gauge, GitFork, ImageIcon, Maximize2, Minimize2, Paperclip, Square, X } from 'lucide-react';
import { create } from 'zustand';
import { skipToken, useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errCode, errMsg, type PromptQueueAction } from '@/lib/api';
import { createWorkspaceSession } from '@/lib/actions';
import { qk } from '@/lib/queries';
import { COMPOSER, effectiveComposerHeight } from '@/lib/layout';
import { useViewportHeight } from '@/lib/useLayoutWidths';
import { useUiStore } from '@/stores/useUiStore';
import { useSessionStore } from '@/stores/useSessionStore';
import type { PermissionMode, Session, SessionStatus, SlashCommandInfo } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast';
import { ImagePreview, type ImageSelection } from '@/components/conversation/ImagePreview';
import { Markdown } from '@/components/conversation/Markdown';
import { MessageQuote } from '@/components/conversation/MessageQuote';
import { Dialog, DialogClose, DialogHeader } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { COLUMN, type ConversationQuote } from '@/components/conversation/MessageList';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import {
  Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription,
  AttachmentGroup, AttachmentMedia, AttachmentTitle, AttachmentTrigger,
} from '@/components/ui/attachment';
import { Badge } from '@/components/ui/badge';
import { ModeSwitcher } from './ModeSwitcher';
import { ModelSwitcher, useModelList } from './ModelSwitcher';
import { findModel } from '@/lib/model';
import { ReasoningSwitcher } from './ReasoningSwitcher';
import { PromptQueue } from './PromptQueue';
import { PromptInput, PromptInputTextarea, PromptInputFooter } from './PromptInput';
import { UsageIndicators } from './UsageIndicators';

interface SlashItem {
  /** Full command inserted into the message, e.g. `/herdsman-project:delivery`. */
  cmd: string;
  /** What the menu shows and matches, e.g. `/delivery`. Defaults to `cmd`. */
  label?: string;
  desc: string;
  hint?: string;
  source?: string;
}

/** Plugin Herdsman stages for project skills (src-tauri/src/project_skills.rs). */
const HERDSMAN_PLUGIN = 'herdsman-project';

/** Plugin namespace of `plugin:name`. Older agents send the name without a `plugin` field, so read it from the name. */
const namespaceOf = (c: SlashCommandInfo) => {
  if (c.plugin) return c.plugin;
  const cut = c.name.lastIndexOf(':');
  return cut > 0 ? c.name.slice(0, cut) : undefined;
};
const shortName = (c: SlashCommandInfo) => {
  const ns = namespaceOf(c);
  return ns ? c.name.slice(ns.length + 1) : c.name;
};

const CLAUDE_COMMANDS: SlashItem[] = [
  { cmd: '/btw', desc: 'Ask a side question about this conversation', hint: '<question>' },
  { cmd: '/fork', desc: 'Open a new session with this conversation’s history' },
];

type SideQuestionEntry = {
  id: number;
  question: string;
  pending: boolean;
  answer?: string;
  error?: string;
};

// Every /btw of a session, oldest first; `error` is a validation error for the latest attempt.
type SideQuestion = {
  entries: SideQuestionEntry[];
  hidden?: boolean;
  error?: string;
};

const SIDE_QUESTION_MIN = 120;
// Panel height in px shared by all sessions; null = half the chat.
const useSideQuestionHeight = create<{ height: number | null; set: (height: number | null) => void }>((set) => ({
  height: null,
  set: (height) => set({ height }),
}));
let sideQuestionSeq = 0;

const CLEAR: SlashItem = { cmd: '/clear', desc: 'Start a new conversation', hint: '[name]' };

// Fallback when the engine can't report its commands (old agent, echo engine without support, error).
const SLASH: SlashItem[] = [
  { cmd: '/compact', desc: 'Compact context' },
  CLEAR,
  { cmd: '/review', desc: 'Review current changes' },
  { cmd: '/init', desc: 'Create CLAUDE.md for the project' },
];

export const commandsKey = (sessionId: string) => ['commands', sessionId] as const;

const MIB = 1024 * 1024;
const NATIVE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

interface DraftAttachment {
  id: string;
  name: string;
  size: number;
  media_type: string;
  data_b64: string;
  url?: string;
}

async function readAttachment(f: File): Promise<DraftAttachment> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const isImage = NATIVE_IMAGE_TYPES.has(f.type) && f.size > 0;
  return {
    id: crypto.randomUUID(),
    name: f.name || (isImage ? 'image' : 'attachment'),
    size: f.size,
    media_type: f.type,
    data_b64: btoa(bin),
    url: isImage ? URL.createObjectURL(f) : undefined,
  };
}

function DraftAttachmentItem({ image, onSelect, onRemove }: {
  image: DraftAttachment;
  onSelect: (image: ImageSelection) => void;
  onRemove: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const { url, name } = image;
  return (
    <Attachment size="xs" state={failed ? 'error' : 'done'} className="max-w-[min(100%,16rem)] flex-nowrap">
      <AttachmentMedia variant={url && !failed ? 'image' : 'icon'}>
        {!url ? <FileIcon aria-hidden="true" /> : failed ? <ImageIcon aria-hidden="true" /> : <img src={url} alt="" onError={() => setFailed(true)} />}
      </AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{name}</AttachmentTitle>
        {failed && <AttachmentDescription>Image unavailable</AttachmentDescription>}
      </AttachmentContent>
      <AttachmentActions>
        <AttachmentAction aria-label={`Remove ${name}`} onClick={onRemove}>
          <X />
        </AttachmentAction>
      </AttachmentActions>
      {url && !failed && (
        <AttachmentTrigger
          aria-label={`View ${name}`}
          onClick={(event) => onSelect({ src: url, label: name, trigger: event.currentTarget })}
        />
      )}
    </Attachment>
  );
}

// Unsent drafts survive switching conversations and closing the New workspace dialog (in memory).
interface Draft {
  text: string;
  images: DraftAttachment[];
  quote?: ConversationQuote;
}

const emptyDraft: Draft = { text: '', images: [] };
const useDrafts = create<Map<string, Draft>>(() => new Map());

function updateDraft(sessionId: string, update: (draft: Draft) => Draft) {
  useDrafts.setState((drafts) => {
    const current = drafts.get(sessionId) ?? emptyDraft;
    const draft = update(current);
    if (draft === current) return drafts;
    const next = new Map(drafts);
    if (draft.text || draft.images.length || draft.quote) next.set(sessionId, draft);
    else next.delete(sessionId);
    return next;
  }, true);
}
export function setComposerDraft(sessionId: string, text: string) {
  updateDraft(sessionId, (current) => ({ ...current, text }));
}

export function appendComposerDraft(sessionId: string, text: string) {
  updateDraft(sessionId, (current) => ({
    ...current, text: current.text.trim() ? `${current.text}\n\n${text}` : text,
  }));
}

export function setComposerQuote(sessionId: string, quote: ConversationQuote) {
  updateDraft(sessionId, (current) => ({ ...current, quote }));
}

export function clearComposerDraft(key: string) {
  updateDraft(key, () => emptyDraft);
}

/** Moves the whole draft (text, attachments, quote) to another key, replacing its draft. */
export function moveComposerDraft(from: string, to: string) {
  const draft = useDrafts.getState().get(from);
  if (!draft) return;
  clearComposerDraft(from);
  updateDraft(to, () => draft);
}

function promptText(text: string, quote?: ConversationQuote) {
  if (!quote) return text;
  const lead = quote.kind === 'reply' ? 'Replying to' : 'Quoting';
  const excerpt = quote.excerpt.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
  return `${text}\n\n> ${lead} ${quote.author}:\n${excerpt}`;
}

// In a short window an open menu gives its room to the box first, down to its header (1.675rem), p-1 and two h-8 rows.
const menuFloor = (rows: number) => ({ minHeight: `calc(${2.125 + 1.8 * Math.min(rows, 2)}rem + 2px)` });

/** `@query` right before the caret: the file mention being typed. */
const MENTION = /(?:^|\s)@([^\s@]*)$/;

const SESSION_COMMAND = /^\/(btw|fork)(?:\s+([\s\S]*))?$/;
const forkRequests = new Map<string, string>();
const queuedDrafts = new Map<string, Draft & { id: string }>();
const unconfirmedSteers = new WeakSet<Draft>();

function UsageLimitBanner({ text, blocked, resetsAt }: { text: string; blocked: boolean; resetsAt?: number }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (resetsAt == null) return;
    const timer = window.setTimeout(() => setHidden(true), Math.max(0, resetsAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [resetsAt]);

  if (hidden || (resetsAt != null && resetsAt <= Date.now())) return null;
  return (
    <div className={cn('flex shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-xs',
      blocked ? 'border-destructive/40 bg-danger-bg text-destructive' : 'border-warn-border bg-warn-bg text-warn-fg')}>
      <Gauge aria-hidden="true" className="size-4 shrink-0" />
      <span role={blocked ? 'alert' : 'status'} className="min-w-0 flex-1 break-words">{text}</span>
      <Button size="icon-sm" variant="ghost" aria-label="Dismiss usage limit warning" onClick={() => setHidden(true)}>
        <X />
      </Button>
    </div>
  );
}

type WorkspaceLaunch = {
  controls: ReactNode;
  canCreate: boolean;
  /** Key of the draft in the draft store, so the prompt outlives the dialog. */
  draftKey: string;
  onCreate: (prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) => Promise<void>;
};

function promptAttachments(images: DraftAttachment[]) {
  const files = images.filter((file) => !file.url).map(({ name, data_b64 }) => ({ name, data_b64 }));
  return {
    images: images.filter((file) => file.url).map(({ name, media_type, data_b64 }) => ({ name, media_type, data_b64 })),
    ...(files.length > 0 && { files }),
  };
}

export function Composer({
  session,
  status = 'idle',
  mode = 'ask',
  visible = true,
  disabled,
  onNeedResume,
  onSend,
  agentName = 'Agent',
  firstPrompt,
  branch,
  forkRef,
  onJumpToQuote,
  launch,
  projectId,
}: ({
  session: Session;
  status: SessionStatus;
  mode: PermissionMode;
  launch?: never;
} | {
  session?: never;
  status?: never;
  mode?: never;
  launch: WorkspaceLaunch;
}) & {
  visible?: boolean;
  disabled?: boolean;
  onNeedResume?: () => Promise<void>;
  onSend?: () => void;
  agentName?: string;
  firstPrompt?: boolean;
  branch?: ReactNode;
  forkRef?: Ref<(throughSeq: number) => Promise<void>>;
  onJumpToQuote?: (rowKey: string) => void;
  /** Enables `@` file mentions from this project (and the session's workspace). */
  projectId?: string;
}) {
  const sessionId = session?.id ?? launch!.draftKey;
  const engine = session?.engine;
  const modelList = useModelList(sessionId, !!session).data;
  const reportedModel = useSessionStore((s) => s.sessions[sessionId]?.model);
  const model = (reportedModel === undefined ? session?.model : reportedModel) ?? modelList?.current ?? modelList?.default_model;
  const modelOption = findModel(model, modelList?.models);
  const listedModel = modelList?.current ?? modelList?.default_model ?? null;
  const currentWindow = model === listedModel || (modelOption && modelOption === findModel(listedModel, modelList?.models))
    ? modelList?.context_window : undefined;
  const contextWindow = currentWindow ?? modelOption?.context_window;
  const qc = useQueryClient();
  const draft = useDrafts((drafts) => drafts.get(sessionId) ?? emptyDraft);
  const { text, images, quote } = draft;
  const setText = (text: string) => updateDraft(sessionId, (current) => ({ ...current, text }));
  const removeQuote = () => updateDraft(sessionId, (current) => ({ ...current, quote: undefined }));
  const setImages = (update: (images: DraftAttachment[]) => DraftAttachment[]) =>
    updateDraft(sessionId, (current) => ({ ...current, images: update(current.images) }));
  const [preview, setPreview] = useState<ImageSelection | null>(null);
  const [sending, setSending] = useState(false);
  const [readingAttachments, setReadingAttachments] = useState(0);
  const [stopping, setStopping] = useState(false);
  const sendInFlight = useRef(false);
  const launchSubmission = useRef<{ draft: Draft; id: string } | null>(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashIdx, setSlashIdx] = useState(0);
  // taller editor for long prompts; UI-only, back to normal on session switch.
  const [expanded, setExpanded] = useState(false);
  // saved editor height (default 300px), clamped to what the window allows right now.
  const composerHeight = useUiStore((s) => s.composerHeight);
  const setComposerHeight = useUiStore((s) => s.setComposerHeight);
  const viewportHeight = useViewportHeight();
  const editorHeight = effectiveComposerHeight(composerHeight, viewportHeight);
  const editorMax = effectiveComposerHeight(COMPOSER.max, viewportHeight);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const working = status === 'working' || status === 'blocked';
  const queue = useSessionStore((state) => state.sessions[sessionId]?.promptQueue);
  const activeTurnId = useSessionStore((state) => {
    const view = state.sessions[sessionId];
    return view?.closed || view?.syncError ? undefined : view?.activeTurnId;
  });
  const steerable = !launch && !onNeedResume && status === 'working' && !!activeTurnId && (engine === 'codex' || engine === 'claude');
  const usageLimit = useSessionStore((state) => state.sessions[sessionId]?.usageLimit);
  const queueOnSend = working || !!queue?.entries.length;
  const [queueUpdating, setQueueUpdating] = useState(false);
  const outcomes = useSessionStore((state) => state.sessions[sessionId]?.submissions);
  const changingReasoning = useIsMutating({ mutationKey: ['reasoning-effort', sessionId] }) > 0;
  const typedSlash = !launch && text.startsWith('/') && !/\s/.test(text);
  const typedSkill = !launch && engine === 'codex' && text.startsWith('$') && !/\s/.test(text);
  const clearCommand = !launch && images.length === 0 && !/[\r\n]/.test(text)
    ? /^\/clear(?:\s+(.+))?$/.exec(text.trim())
    : null;
  useEffect(() => {
    setExpanded(false);
    setPreview(null);
  }, [sessionId]);
  useEffect(() => {
    if (quote && !ta.current?.closest('[inert]')) ta.current?.focus({ preventScroll: true });
  }, [quote]);
  useEffect(() => {
    const submitted = queuedDrafts.get(sessionId);
    if (sending || !submitted) return;
    if (!queue?.entries.some(({ id }) => id === submitted.id) && outcomes?.[submitted.id]?.status !== 'accepted') return;
    queuedDrafts.delete(sessionId);
    if (promptText(text.trim(), quote) === submitted.text && images === submitted.images) {
      updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      setExpanded(false);
    }
  }, [draft, images, outcomes, queue, quote, sending, sessionId, text]);
  // Engine-reported commands: built-ins plus the project's/user's skills and custom commands.
  const commands = useQuery({
    queryKey: commandsKey(sessionId),
    queryFn: () => api.sessionListCommands(sessionId),
    enabled: !!session,
    staleTime: 30_000,
    retry: (n, e) => errCode(e) !== 'unsupported' && n < 1,
  });
  const engineCommands = commands.data?.commands;
  const sessionCommand = launch ? null : SESSION_COMMAND.exec(text.trim());
  // Matches send(): /btw, /fork, /clear and a bare /compact run at once instead of joining the queue.
  const queuesOnSubmit = queueOnSend && !sessionCommand && !clearCommand && !(text.trim() === '/compact' && images.length === 0);
  const submitLabel = launch ? 'Create workspace' : queuesOnSubmit ? 'Queue message' : 'Send';
  const sideQuestionKey = ['side-question', sessionId] as const;
  const { data: sideQuestion } = useQuery<SideQuestion>({
    queryKey: sideQuestionKey,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const sideQuestionHeight = useSideQuestionHeight((state) => state.height);
  const setSideQuestionHeight = useSideQuestionHeight((state) => state.set);
  const sideQuestionScroll = useRef<HTMLDivElement>(null);
  const sideQuestionSheet = useRef<HTMLDivElement>(null);
  const sideQuestionCount = sideQuestion?.entries.length ?? 0;
  const sideQuestionOpen = visible && !!sideQuestion && !sideQuestion.hidden;
  // Switching to (or creating) a session tab puts the cursor in its chat box.
  // The box is disabled while a new session opens, so retry once it becomes usable.
  useEffect(() => {
    if (!visible || disabled) return;
    const id = requestAnimationFrame(() => {
      const el = ta.current;
      if (!el || el.closest('[inert]')) return;
      // Leave focus alone when the user is in a dialog or another text field.
      const current = document.activeElement as HTMLElement | null;
      if (current && current !== document.body && (current.closest('[role="dialog"],[role="alertdialog"]')
        || current.isContentEditable || current.matches('input, textarea, select'))) return;
      el.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [visible, disabled]);
  useEffect(() => {
    // Show the newest question when it is asked or the panel reopens.
    if (!sideQuestionOpen) return;
    const frame = requestAnimationFrame(() => {
      const box = sideQuestionScroll.current;
      box?.lastElementChild?.lastElementChild?.scrollIntoView?.({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [sideQuestionOpen, sideQuestionCount]);
  const available: SlashItem[] = engineCommands?.length
    ? [
        ...engineCommands
          // Project/user skills first: they're what people come to the menu for.
          .filter((c) => !['btw', 'fork'].includes(c.name) || (engine === 'codex' && !c.builtin))
          .filter((c) => c.name !== 'clear' || (engine === 'codex' && !c.builtin))
          .sort((a, b) => Number(a.builtin) - Number(b.builtin) || shortName(a).localeCompare(shortName(b)))
          .map((c) => ({
            cmd: (engine === 'codex' && !c.builtin ? '$' : '/') + c.name,
            label: namespaceOf(c) ? '/' + shortName(c) : undefined,
            // Claude prefixes plugin skill descriptions with "(plugin) "; the badge already says where it comes from.
            desc: namespaceOf(c) ? c.description.replace(`(${namespaceOf(c)}) `, '') : c.description,
            hint: c.argument_hint || undefined,
            source: namespaceOf(c) === HERDSMAN_PLUGIN ? 'Herdsman' : undefined,
          })),
        CLEAR,
      ]
    : SLASH;
  const all = engine === 'claude'
    ? [...available, ...CLAUDE_COMMANDS.filter(({ cmd }) => cmd !== '/fork' || !queueOnSend)]
    : available;
  const menuShown = typedSlash || typedSkill || slashOpen;
  const { refetch: refetchCommands } = commands;
  // Pick up skills added mid-session when the menu opens (cached for 30s).
  useEffect(() => {
    if (menuShown) refetchCommands();
  }, [menuShown, refetchCommands]);
  const slash = typedSlash || typedSkill ? all.filter((s) => {
    const prefix = typedSlash && s.cmd.startsWith('$') ? '$' + text.slice(1) : text;
    return s.cmd.startsWith(prefix) || !!s.label?.startsWith(text);
  }) : slashOpen ? all : [];
  // `@` file mentions: the token before the caret, searched in the workspace.
  const [caret, setCaret] = useState<number | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const mentionMatch = projectId && session && caret !== null ? MENTION.exec(text.slice(0, caret)) : null;
  const mentionQuery = mentionMatch && mentionDismissed !== text ? mentionMatch[1] : null;
  const mentionSearch = useQuery({
    queryKey: ['projectFilesSearch', projectId, session?.workspace_id, mentionQuery, 'mention'],
    queryFn: () => api.projectFilesSearch(projectId!, mentionQuery!, session!.workspace_id, true),
    enabled: mentionQuery !== null,
    staleTime: 10_000,
  });
  const mentions = mentionQuery !== null ? (mentionSearch.data ?? []).filter((f) => !f.ignored).slice(0, 20) : [];
  const mentionListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mentionListRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [mentionIdx, mentions.length]);
  // In a short window an open menu takes room from the box, which would hide the end of a long draft being typed.
  // shortcut: keeps only a caret at the end in view, measure the caret line if mentions typed mid-draft get hidden.
  useLayoutEffect(() => {
    const box = ta.current;
    const open = slash.length > 0 || mentions.length > 0;
    if (open && box && document.activeElement === box && box.selectionEnd === box.value.length) box.scrollTop = box.scrollHeight;
  }, [slash.length, mentions.length]);

  function pickMention(path: string, directory: boolean) {
    if (caret === null || mentionQuery === null) return;
    const start = caret - mentionQuery.length;
    const insert = directory ? `${path.replace(/\/+$/, '')}/` : `${path} `;
    const next = text.slice(0, start) + insert + text.slice(caret);
    const pos = start + insert.length;
    setText(next);
    setCaret(pos);
    setMentionIdx(0);
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(pos, pos);
    });
  }

  const slashListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    slashListRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [slashIdx, slash.length]);

  async function askSideQuestion(question: string) {
    const current = qc.getQueryData<SideQuestion>(sideQuestionKey);
    const entries = current?.entries ?? [];
    if (entries.some((entry) => entry.pending)) {
      toast('A side question is already running.', 'error');
      return;
    }
    if (!question && entries.length && !images.length) {
      // A bare /btw reopens this session's earlier side questions.
      qc.setQueryData<SideQuestion>(sideQuestionKey, { entries });
      updateDraft(sessionId, (value) => value === draft ? emptyDraft : value);
      return;
    }
    if (!question || images.length) {
      qc.setQueryData<SideQuestion>(sideQuestionKey, {
        entries,
        error: images.length ? 'Remove attachments before asking a side question.' : 'Enter a question after /btw.',
      });
      return;
    }
    const id = ++sideQuestionSeq;
    const patch = (change: Partial<SideQuestionEntry>) => qc.setQueryData<SideQuestion>(sideQuestionKey, (value) => value && {
      ...value,
      entries: value.entries.map((entry) => entry.id === id ? { ...entry, ...change } : entry),
    });
    qc.setQueryData<SideQuestion>(sideQuestionKey, { entries: [...entries, { id, question, pending: true }] });
    try {
      if (onNeedResume) await onNeedResume();
      const answer = await api.sessionSideQuestion(sessionId, question);
      patch({ answer, pending: false });
      updateDraft(sessionId, (value) => value === draft ? emptyDraft : value);
    } catch (error) {
      patch({ error: errMsg(error), pending: false });
    }
  }

  async function forkSession(source: Session, forkKey: string, throughSeq?: number, draftText?: string) {
    if (onNeedResume) await onNeedResume();
    const requestId = forkRequests.get(forkKey) ?? crypto.randomUUID();
    forkRequests.set(forkKey, requestId);
    const next = throughSeq === undefined
      ? await api.sessionFork(source.id, requestId)
      : await api.sessionFork(source.id, requestId, throughSeq);
    forkRequests.delete(forkKey);
    if (draftText) setComposerDraft(next.id, draftText);
    qc.setQueryData<Session[]>(qk.sessions(source.workspace_id), (old) =>
      [next, ...(old ?? []).filter((item) => item.id !== next.id)]);
    void qc.invalidateQueries({ queryKey: qk.sessions(source.workspace_id) });
    const ui = useUiStore.getState();
    if (ui.workspaceId === source.workspace_id && ui.sessionByWorkspace[source.workspace_id] === source.id) {
      ui.addTempTab(source.workspace_id, next.id);
      ui.selectSession(source.workspace_id, next.id);
    }
  }

  async function forkSideQuestion(entry: SideQuestionEntry) {
    if (!session || !entry.answer || disabled || queueOnSend || sendInFlight.current) return;
    sendInFlight.current = true;
    setSending(true);
    try {
      await forkSession(session, `${sessionId}:side-question:${entry.id}`, undefined,
        `Side question:\n${entry.question}\n\nClaude's answer:\n${entry.answer}`);
      qc.setQueryData<SideQuestion>(sideQuestionKey, (current) => current && { ...current, hidden: true });
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  async function send(compact = false, throughSeq?: number) {
    const forkFromMessage = throughSeq !== undefined;
    const body = forkFromMessage ? '/fork' : compact ? '/compact' : text.trim();
    const command = forkFromMessage ? SESSION_COMMAND.exec(body) : sessionCommand;
    if (!body || disabled || launch?.canCreate === false || sendInFlight.current || (!compact && (changingReasoning || readingAttachments))) return;
    if (!forkFromMessage && !compact && unconfirmedSteers.has(draft)) {
      toast('Check the conversation for the steered message before editing and sending this draft again.', 'error');
      return;
    }
    if (!compact && command && engine !== 'claude') {
      toast('This command is only available for Claude sessions.', 'error');
      return;
    }
    if (!compact && command?.[1] === 'btw') {
      await askSideQuestion(command[2] ?? '');
      return;
    }
    const forking = !compact && command?.[1] === 'fork';
    const invalidForkDraft = !forkFromMessage && (command?.[2] || images.length);
    if (forking && (invalidForkDraft || working || !!queue?.entries.length)) {
      toast(invalidForkDraft
        ? 'Use /fork without a prompt or attachments.'
        : 'Wait for Claude and its prompt queue to finish before forking.', 'error');
      return;
    }
    if (!forking && !compact && !clearCommand &&
        (images.length > 100 || images.reduce((total, file) => total + file.size, 0) > 20 * MIB)) {
      toast('A message supports up to 100 attachments and 20 MiB in total.', 'error');
      return;
    }
    sendInFlight.current = true;
    setSending(true);
    if (launch) {
      try {
        const id = launchSubmission.current?.draft === draft ? launchSubmission.current.id : crypto.randomUUID();
        launchSubmission.current = { draft, id };
        await launch.onCreate({ kind: 'enqueue', message_id: id, text: body, ...promptAttachments(images) });
      } finally {
        sendInFlight.current = false;
        setSending(false);
        ta.current?.focus();
      }
      return;
    }
    const directCompact = body === '/compact' && (compact || images.length === 0);
    const queued = !forking && !(clearCommand && !compact) && !directCompact;
    const outgoingText = queued ? promptText(body, quote) : body;
    const previous = queuedDrafts.get(sessionId);
    const id = queued
      ? previous?.text === outgoingText && previous.images === images ? previous.id : crypto.randomUUID()
      : undefined;
    const { startSendingPrompt, finishSendingPrompt } = useSessionStore.getState();
    if (id && !queueOnSend && !useSessionStore.getState().sendingPrompts[sessionId]) {
      startSendingPrompt(sessionId, {
        id, text: outgoingText, attachments: images.map(({ name, media_type, url }) => ({
          name, media_type, ...(url ? {} : { kind: 'file' }),
        })),
      });
    }
    try {
      if (id) onSend?.();
      if (forking) {
        await forkSession(session, throughSeq === undefined ? sessionId : `${sessionId}:${throughSeq}`, throughSeq);
      } else if (clearCommand && !compact) {
        const workspaceId = session.workspace_id;
        const key = qk.sessions(workspaceId);
        const next = await createWorkspaceSession(qc, workspaceId, session.engine, clearCommand[1]);
        try {
          await api.sessionClose(sessionId);
          await api.sessionSetPinned(sessionId, false);
          qc.setQueryData<Session[]>(key, (items) => items?.map((item) =>
            item.id === sessionId ? { ...item, pinned_tab: false } : item));
          useUiStore.setState((ui) => ({
            tempTabs: { ...ui.tempTabs, [workspaceId]: (ui.tempTabs[workspaceId] ?? []).filter((id) => id !== sessionId) },
            sessionByWorkspace: ui.sessionByWorkspace[workspaceId] === sessionId
              ? { ...ui.sessionByWorkspace, [workspaceId]: next.id }
              : ui.sessionByWorkspace,
          }));
        } finally {
          void qc.invalidateQueries({ queryKey: key });
        }
      } else {
        if (onNeedResume) await onNeedResume();
        const attachments = promptAttachments(compact ? [] : images);
        if (directCompact) {
          await api.sessionPrompt(sessionId, body, attachments.images);
        } else if (id) {
          queuedDrafts.set(sessionId, { text: outgoingText, images, id });
          await api.sessionPromptQueue(sessionId, {
            kind: 'enqueue', message_id: id, text: outgoingText, ...attachments,
          });
          queuedDrafts.delete(sessionId);
          if (!useSessionStore.getState().sessions[sessionId]) finishSendingPrompt(sessionId, id);
        }
        qc.invalidateQueries({ queryKey: qk.sessions(session.workspace_id) });
        qc.invalidateQueries({ queryKey: ['workspaces'] });
      }
      if (!forkFromMessage && !compact && useDrafts.getState().get(sessionId) === draft) {
        updateDraft(sessionId, () => emptyDraft);
        if (ta.current?.id === `composer-${sessionId}`) setExpanded(false);
      }
    } catch (e) {
      if (id) finishSendingPrompt(sessionId, id);
      toast(errMsg(e), 'error');
    } finally {
      sendInFlight.current = false;
      setSending(false);
      if (!forkFromMessage) ta.current?.focus();
    }
  }

  useImperativeHandle(forkRef, () => (throughSeq) => send(false, throughSeq));

  async function steer() {
    if (disabled || stopping || sendInFlight.current || readingAttachments) return;
    const body = text.trim();
    if (!body) return;
    if (!steerable || body.startsWith('/')) {
      toast('This message cannot steer the current turn. Use Enter to queue it.', 'error');
      return;
    }
    if (unconfirmedSteers.has(draft)) {
      toast('Check the conversation for the steered message before editing and sending this draft again.', 'error');
      return;
    }
    const queued = queuedDrafts.get(sessionId);
    if (queued?.text === body && queued.images === images) {
      toast('Wait for the previous send to be confirmed before steering.', 'error');
      return;
    }
    const id = crypto.randomUUID();
    sendInFlight.current = true;
    setSending(true);
    onSend?.();
    try {
      await api.sessionPromptQueue(sessionId, {
        kind: 'steer', message_id: id, expected_turn_id: activeTurnId, text: promptText(body, quote), ...promptAttachments(images),
      });
      updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
    } catch (error) {
      const code = errCode(error);
      if (useSessionStore.getState().sessions[sessionId]?.submissions[id]?.status === 'accepted') {
        updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      } else if (code === 'steer_unconfirmed' || code === 'timeout' || code === 'sidecar_closed') {
        unconfirmedSteers.add(draft);
        toast('Steer delivery is unconfirmed. Check the conversation before sending this draft again.', 'error');
      } else {
        toast(errMsg(error), 'error');
      }
    } finally {
      sendInFlight.current = false;
      setSending(false);
      ta.current?.focus();
    }
  }

  async function updateQueue(action: PromptQueueAction) {
    setQueueUpdating(true);
    try {
      if (onNeedResume) await onNeedResume();
      await api.sessionPromptQueue(sessionId, action);
      return true;
    } catch (error) {
      toast(errMsg(error), 'error');
      return false;
    } finally {
      setQueueUpdating(false);
    }
  }

  function toggleExpanded() {
    setExpanded((x) => !x);
    ta.current?.focus();
  }

  async function interrupt() {
    if (disabled || stopping) return;
    setStopping(true);
    try {
      await api.sessionInterrupt(sessionId);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setStopping(false);
    }
  }

  async function addFiles(files: File[]) {
    if (disabled) return;
    setReadingAttachments((count) => count + 1);
    try {
      for (const file of files) {
        if (file.size > 15 * MIB) {
          toast(`${file.name} exceeds the 15 MiB attachment limit.`, 'error');
          continue;
        }
        try {
          const attachment = await readAttachment(file);
          setImages((current) => [...current, attachment]);
        } catch {
          toast(`Could not read ${file.name || 'the attachment'}.`, 'error');
        }
      }
    } finally {
      setReadingAttachments((count) => count - 1);
    }
  }

  function pickSlash(cmd: string) {
    const insert = cmd + ' ';
    // Text after /clear names the new session and /fork takes none, so those still replace the draft.
    const keepDraft = slashOpen && !typedSlash && !typedSkill && cmd !== CLEAR.cmd && cmd !== '/fork';
    setText(keepDraft ? insert + text : insert);
    setSlashOpen(false);
    ta.current?.focus();
    if (!keepDraft) return;
    setCaret(insert.length);
    requestAnimationFrame(() => ta.current?.setSelectionRange(insert.length, insert.length));
  }

  const placeholder = launch ? 'What do you want to work on?' : status === 'blocked'
    ? `${agentName} is waiting for your answer — your message will be queued…`
    : working
      ? `${agentName} is working — your message will be queued…`
      : firstPrompt
        ? 'First prompt for this workspace…'
        : `Message ${agentName}… type / for commands${projectId ? ', @ for files' : ''}`;

  const showStop = working && !text.trim();

  return (
    // Collapsed, it shrinks after the requests and the task roster above, so a short window still shows the toolbar.
    <div className={cn('flex min-h-0 flex-col gap-1.5', !launch && COLUMN, !launch && (branch ? 'pb-2' : 'pb-6'), expanded ? 'shrink' : launch ? 'shrink-0' : 'shrink-[0.0001]')}>
      <Dialog open={sideQuestionOpen} onOpenChange={(open) => {
        if (!open) qc.setQueryData<SideQuestion>(sideQuestionKey, (current) => current && { ...current, hidden: true });
      }}>
        {visible && sideQuestion && (
          <div className="pointer-events-none absolute inset-0 z-30 overflow-clip">
            <DialogContent
              ref={sideQuestionSheet}
              style={sideQuestionHeight === null ? undefined : { height: sideQuestionHeight }}
              className="task-sheet pointer-events-auto absolute inset-x-4 bottom-2 flex h-1/2 max-h-[calc(100%-1rem)] flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-lg outline-none"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!ta.current?.closest('[inert]')) ta.current?.focus();
              }}>
              <ResizeHandle side="left" orientation="horizontal" label="Resize side question"
                value={sideQuestionHeight ?? sideQuestionSheet.current?.offsetHeight ?? SIDE_QUESTION_MIN} min={SIDE_QUESTION_MIN} max={Math.max(SIDE_QUESTION_MIN, viewportHeight - 80)}
                onChange={setSideQuestionHeight} onReset={() => setSideQuestionHeight(null)} />
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-4">
                <DialogHeader title="Side question" />
                <DialogClose asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button>
                </DialogClose>
              </div>
              <div ref={sideQuestionScroll} role="region" aria-label="Side question response" tabIndex={0}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <div className="flex flex-col gap-4">
                  {sideQuestion.entries.map((entry, i) => (
                    <section key={entry.id} aria-label={`Side question ${i + 1}`}
                      className={cn('flex flex-col gap-2', i > 0 && 'border-t border-border pt-4')}>
                      <p className="whitespace-pre-wrap text-sm font-medium text-muted-foreground">{entry.question}</p>
                      {entry.pending && (
                        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                          <span aria-hidden="true"><Spinner /></span> Asking Claude…
                        </div>
                      )}
                      {entry.error && <p role="alert" className="text-sm text-destructive">{entry.error}</p>}
                      {entry.answer && (
                        <>
                          <Markdown text={entry.answer} />
                          <Button type="button" variant="outline" size="sm" className="self-start"
                            disabled={disabled || queueOnSend || sending}
                            title={queueOnSend ? 'Wait for Claude and its prompt queue to finish before forking.' : undefined}
                            onClick={() => void forkSideQuestion(entry)}>
                            <GitFork /> Fork to new session
                          </Button>
                        </>
                      )}
                    </section>
                  ))}
                  {sideQuestion.error && <p role="alert" className="text-sm text-destructive">{sideQuestion.error}</p>}
                </div>
              </div>
            </DialogContent>
          </div>
        )}
      </Dialog>
      {!!queue?.entries.length && (
        <PromptQueue key={sessionId} queue={queue} sessionId={sessionId}
          blocked={working || stopping || queueUpdating} updating={queueUpdating} ended={!!onNeedResume}
          updateQueue={updateQueue} onSelect={setPreview} />
      )}
      {slash.length ? (
        <div className="flex max-h-72 shrink-[100] flex-col rounded-lg border border-border bg-surface p-1" style={menuFloor(slash.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">Commands</span>
          <div ref={slashListRef} role="listbox" aria-label="Slash commands" className="flex min-h-0 flex-col overflow-y-auto">
            {slash.map((s, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === slashIdx}
                key={s.cmd}
                title={s.label ? `${s.cmd}\n${s.desc}` : s.desc}
                className={cn('flex h-8 shrink-0 items-center gap-3 rounded px-2 text-left', i === slashIdx ? 'bg-accent' : 'hover:bg-accent')}
                onMouseMove={() => setSlashIdx(i)}
                onClick={() => pickSlash(s.cmd)}
              >
                <span className="shrink-0 font-mono text-xs">
                  {s.label ?? s.cmd}
                  {s.hint ? <span className="ml-1.5 text-muted-foreground">{s.hint}</span> : null}
                </span>
                {s.source ? <Badge variant="outline" className="shrink-0 px-1.5 py-0">{s.source}</Badge> : null}
                <TruncatedText className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{s.desc}</TruncatedText>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {mentions.length ? (
        <div className="flex max-h-72 shrink-[100] flex-col rounded-lg border border-border bg-surface p-1" style={menuFloor(mentions.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">Files</span>
          <div ref={mentionListRef} role="listbox" aria-label="File mentions" className="flex min-h-0 flex-col overflow-y-auto">
            {mentions.map((f, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === mentionIdx}
                key={f.path}
                title={f.path}
                className={cn('flex h-8 shrink-0 items-center gap-2 rounded px-2 text-left', i === mentionIdx ? 'bg-accent' : 'hover:bg-accent')}
                onMouseMove={() => setMentionIdx(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickMention(f.path, f.directory)}
              >
                {f.directory ? <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /> : <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
                <span className="shrink-0 text-xs">{f.name}</span>
                <TruncatedText className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{f.path}</TruncatedText>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {usageLimit && <UsageLimitBanner key={JSON.stringify([sessionId, usageLimit.text, usageLimit.blocked, usageLimit.resetsAt])} {...usageLimit} />}
      <PromptInput
        onSubmit={(event) => { event.preventDefault(); void send(); }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
        }}
        onDrop={(event) => {
          const transfer = event.dataTransfer;
          if (!transfer.files.length && !transfer.types.includes('Files')) return;
          event.preventDefault();
          if (disabled) return;
          if (transfer.items?.length) {
            const files: File[] = [];
            for (const item of Array.from(transfer.items)) {
              if (item.kind !== 'file') continue;
              const entry = item.webkitGetAsEntry?.();
              if (entry?.isDirectory) {
                toast(`Could not attach ${entry.name}. Choose individual files.`, 'error');
                continue;
              }
              const file = item.getAsFile();
              if (file) files.push(file);
            }
            void addFiles(files);
          } else {
            void addFiles(Array.from(transfer.files));
          }
        }}
      >
        {expanded ? (
          <ResizeHandle
            orientation="horizontal"
            side="left"
            label="Resize editor"
            value={editorHeight}
            min={COMPOSER.min}
            max={editorMax}
            onChange={setComposerHeight}
            onReset={() => setComposerHeight(COMPOSER.def)}
          />
        ) : null}
        {!launch && <UsageIndicators sessionId={sessionId} contextWindow={contextWindow}
          onCompact={engine === 'claude' || engine === 'codex' ? () => void send(true) : undefined}
          compactDisabled={disabled || working || sending} />}
        {quote && (
          <MessageQuote
            attribution={`${quote.kind === 'reply' ? 'Replying to' : 'Quoting'} ${quote.author}`}
            onJump={() => onJumpToQuote?.(quote.rowKey)}
            onRemove={() => {
              removeQuote();
              ta.current?.focus({ preventScroll: true });
            }}
          >
            <TruncatedText className="block w-full truncate text-xs font-normal">{quote.excerpt}</TruncatedText>
          </MessageQuote>
        )}
        {images.length ? (
          <AttachmentGroup aria-label="Attachments" role="group">
            {images.map((img) => (
              <DraftAttachmentItem
                key={img.id}
                image={img}
                onSelect={setPreview}
                onRemove={() => setImages((current) => current.filter((item) => item !== img))}
              />
            ))}
          </AttachmentGroup>
        ) : null}
        <ImagePreview image={preview} onClose={() => setPreview(null)} />
        <label htmlFor={`composer-${sessionId}`} className="sr-only">
          {launch ? 'First prompt' : 'Message the agent'}
        </label>
        <PromptInputTextarea
          id={`composer-${sessionId}`}
          ref={ta}
          rows={launch ? 6 : 2}
          autoFocus={!!launch}
          value={text}
          disabled={disabled || (!!launch && sending)}
          onChange={(e) => {
            setText(e.target.value);
            setSlashIdx(0);
            setCaret(e.target.selectionStart);
            setMentionIdx(0);
            setMentionDismissed(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.some((f) => f.type.startsWith('image/'))) {
              e.preventDefault();
              addFiles(files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.nativeEvent.isComposing && working && !launch) {
              e.preventDefault();
              void steer();
              return;
            }
            if (mentions.length && !e.nativeEvent.isComposing) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setMentionIdx((i) => (e.key === 'ArrowDown' ? Math.min(mentions.length - 1, i + 1) : Math.max(0, i - 1)));
                return;
              }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault();
                const f = mentions[Math.min(mentionIdx, mentions.length - 1)];
                pickMention(f.path, f.directory);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setMentionDismissed(text);
                return;
              }
            }
            if (slash.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              setSlashIdx((i) => (e.key === 'ArrowDown' ? Math.min(slash.length - 1, i + 1) : Math.max(0, i - 1)));
              return;
            }
            const completeCommand = (typedSlash && !clearCommand) || (typedSkill && !slash.some((s) => s.cmd === text));
            if (slash.length && (e.key === 'Tab' || (e.key === 'Enter' && completeCommand && !e.shiftKey && !e.nativeEvent.isComposing))) {
              e.preventDefault();
              pickSlash(slash[Math.min(slashIdx, slash.length - 1)].cmd);
              return;
            }
            if (e.key === 'Escape') {
              if (slash.length) {
                setSlashOpen(false);
                if (typedSlash || typedSkill) setText('');
              } else if (quote) {
                e.preventDefault();
                removeQuote();
              } else if (expanded) setExpanded(false);
              else if (working) interrupt();
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={placeholder}
          className={cn(
            'block min-h-[40px] w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent px-0.5 text-content placeholder:text-muted-foreground focus:outline-none',
            // Expanded: saved height, but shrink when the pane is short so the toolbar stays on screen.
            launch ? 'h-[clamp(7rem,28vh,14rem)] p-1 py-2' : expanded ? 'shrink' : 'max-h-60 field-sizing-content',
          )}
          style={expanded ? { height: editorHeight } : undefined}
        />
        <PromptInputFooter className={launch ? 'items-end' : undefined}>
          <div className={cn('-my-1 -ml-1 flex min-w-0 flex-1 items-center gap-0.5 px-1 py-1',
            launch ? 'flex-wrap' : 'overflow-x-auto [scrollbar-width:none]')}>
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                addFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <Tooltip content="Attach files, drop files, or paste an image">
              <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label="Attach files" onClick={() => fileRef.current?.click()} disabled={disabled || (!!launch && sending)}>
                <Paperclip />
              </Button>
            </Tooltip>
            {session ? <>
              <Tooltip content={expanded ? 'Collapse editor (Esc)' : 'Expand editor'}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0"
                  aria-label={expanded ? 'Collapse editor' : 'Expand editor'}
                  aria-pressed={expanded}
                  onClick={toggleExpanded}
                  disabled={disabled}
                >
                  {expanded ? <Minimize2 /> : <Maximize2 />}
                </Button>
              </Tooltip>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Slash commands"
                aria-expanded={slash.length > 0}
                className={cn('shrink-0 font-mono text-sm font-normal', slashOpen && 'bg-accent')}
                onClick={() => setSlashOpen((o) => !o)}
              >
                /
              </Button>
              <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border @max-[34rem]/composer:hidden" />
              <ModeSwitcher session={session} mode={mode} />
              <ModelSwitcher session={session} disabled={disabled || !!onNeedResume} />
              {(engine === 'codex' || engine === 'claude') && <ReasoningSwitcher session={session} disabled={!!disabled || !!onNeedResume || working || sending} />}
            </> : launch.controls}
          </div>
          {steerable && !!text.trim() && !text.trimStart().startsWith('/') && (
            <Button size="sm" type="button" variant="outline" className="shrink-0"
              disabled={disabled || sending || stopping || readingAttachments > 0} onClick={() => void steer()}
              title="Steer the running turn (Cmd/Ctrl+Enter)">
              Steer
            </Button>
          )}
          {working && (
            <Tooltip content="Stop (Esc)">
              <Button size="icon-sm" className="shrink-0" variant="destructive" type="button"
                onClick={() => { void interrupt(); ta.current?.focus(); }} disabled={disabled || stopping}
                aria-label="Stop" aria-keyshortcuts="Escape">
                <Square aria-hidden="true" fill="currentColor" />
              </Button>
            </Tooltip>
          )}
          {!showStop && (
            <Button
              size={launch ? 'sm' : 'icon-sm'}
              className="shrink-0"
              type="submit"
              disabled={disabled || launch?.canCreate === false || !text.trim() || sending || changingReasoning || readingAttachments > 0}
              aria-label={submitLabel}
              title={submitLabel}
            >
              {launch ? (sending ? 'Creating…' : 'Create workspace') : <ArrowUp aria-hidden="true" />}
            </Button>
          )}
        </PromptInputFooter>
      </PromptInput>
      {branch && (
        <div className="flex min-w-0 shrink-0 items-center px-1 text-xs text-muted-foreground">
          {branch}
        </div>
      )}
    </div>
  );
}

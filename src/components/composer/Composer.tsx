import { TruncatedText } from '@/components/ui/truncated-text';
// Message box: send, paste/attach images, slash commands, interrupt a turn; permission mode.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ArrowRightToLine, ArrowUp, FileIcon, FolderIcon, Gauge, ImageIcon, Maximize2, Minimize2, Paperclip, Slash, Square, X } from 'lucide-react';
import { motion } from 'motion/react';
import { create } from 'zustand';
import { useIsMutating, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { api, errCode, errMsg, type PromptQueueAction } from '@/lib/api';
import { closeSession, createSession, listSession, openSideChat } from '@/lib/actions';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { qk } from '@/lib/queries';
import { changedAgent, sessionFolder } from '@/lib/sessions';
import { COMPOSER, effectiveComposerHeight } from '@/lib/layout';
import { useViewportHeight } from '@/lib/useLayoutWidths';
import { isUnsaved, usePanelStore } from '@/stores/usePanelStore';
import { isAsleep, useUiStore } from '@/stores/useUiStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { useProvider } from '@/stores/useProviderStore';
import type { Engine, Folder, PermissionMode, Session, SessionStatus, SlashCommandInfo } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button, Kbd } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast';
import { ImagePreview, type ImageSelection } from '@/components/conversation/ImagePreview';
import { CitationChip } from './CitationChip';
import { COLUMN } from '@/components/conversation/MessageList';
import { sameCitation, withCitations, type Citation } from '@/lib/citations';
import { imageMark, numberImages } from '@/lib/imageMarks';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { QuestionPanel } from '@/components/permission/QuestionPanel';
import {
  Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription,
  AttachmentGroup, AttachmentMedia, AttachmentTitle, AttachmentTrigger,
} from '@/components/ui/attachment';
import { Badge } from '@/components/ui/badge';
import { useModelCatalog } from './ModelPicker';
import { ModelSwitcher, useModelList } from './ModelSwitcher';
import { findModel } from '@/lib/model';
import { PromptQueue } from './PromptQueue';
import { PromptInput, PromptInputFooter } from './PromptInput';
import { insertAtCaret, MarkdownInput, setCaret as moveCaret, setCaretAt, showEnd } from './MarkdownInput';
import { tokenFormat, UsageIndicators } from './UsageIndicators';
import { useBoxQuestion } from './useBoxQuestion';
import { t, translated, type Text } from '@/lib/i18n';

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

/** A command of Herdsman itself. The texts of the others come from the agent. */
interface OwnItem extends SlashItem { desc: Text }

const SIDE_CHAT_COMMANDS: OwnItem[] = [
  { cmd: '/side', desc: 'Ask in a new side chat', hint: '<question>' },
  { cmd: '/btw', desc: 'Same as /side', hint: '<question>' },
];
const FORK: OwnItem = { cmd: '/fork', desc: 'Open a new thread with this conversation’s history' };

const CLEAR: OwnItem = { cmd: '/clear', desc: 'Start a new conversation', hint: '[name]' };

// Fallback when the engine can't report its commands (old agent, echo engine without support, error).
const SLASH: OwnItem[] = [
  { cmd: '/compact', desc: 'Compact context' },
  CLEAR,
  { cmd: '/review', desc: 'Review current changes' },
  { cmd: '/init', desc: 'Create CLAUDE.md for the project' },
];

/** How long Claude keeps what it has read of a conversation. After that, it reads everything again. */
const CACHE_MS = 60 * 60_000;
/** From this many tokens on, a conversation is compacted before it is read again. */
const LARGE_CONTEXT = 200_000;
const MIB = 1024 * 1024;
const NATIVE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

interface DraftAttachment {
  id: string;
  name: string;
  size: number;
  media_type: string;
  data_b64: string;
  /** Only an image has these two: where it can be seen, and what stands for it in the text. */
  url?: string;
  mark?: string;
}

// Counts on through all drafts, so that two of them can be put together.
let imageCount = 0;

/** Every picture from the clipboard is an `image.png`, and the text tells them apart by their names. */
function freeName(name: string, images: readonly DraftAttachment[]) {
  const [, stem, extension] = /^(.+?)(\.[^.]*)?$/s.exec(name)!;
  let free = name;
  for (let n = 2; images.some((image) => image.name === free); n++) free = `${stem}-${n}${extension ?? ''}`;
  return free;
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
    ...(isImage && { url: URL.createObjectURL(f), mark: imageMark(++imageCount) }),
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
        {failed && <AttachmentDescription>{t('Image unavailable')}</AttachmentDescription>}
      </AttachmentContent>
      <AttachmentActions>
        <AttachmentAction aria-label={t('Remove {name}', { name })} onClick={onRemove}>
          <X />
        </AttachmentAction>
      </AttachmentActions>
      {url && !failed && (
        <AttachmentTrigger
          aria-label={t('View {name}', { name })}
          onClick={(event) => onSelect({ src: url, label: name, trigger: event.currentTarget })}
        />
      )}
    </Attachment>
  );
}

// Unsent drafts survive switching conversations (in memory). Each new session chat has one too.
export interface Draft {
  text: string;
  images: DraftAttachment[];
  citations: Citation[];
  /** The citation whose comment field is open. */
  editing?: string;
}

const emptyDraft: Draft = { text: '', images: [], citations: [] };
export const useDrafts = create<Map<string, Draft>>(() => new Map());

function updateDraft(sessionId: string, update: (draft: Draft) => Draft) {
  useDrafts.setState((drafts) => {
    const current = drafts.get(sessionId) ?? emptyDraft;
    const draft = update(current);
    if (draft === current) return drafts;
    const next = new Map(drafts);
    if (draft.text || draft.images.length || draft.citations.length) next.set(sessionId, draft);
    else next.delete(sessionId);
    return next;
  }, true);
}

/** A draft as the agent gets it, with the images counted in the order of the text. */
function outgoing({ text, images, citations }: Draft) {
  const numbered = numberImages(text.trim(), images);
  const apart = images.filter((image) => !numbered.images.includes(image));
  // The number of an image is its place among the images, so those that the text names come first.
  return { text: withCitations(numbered.text, citations), attachments: [...numbered.images, ...apart] };
}

export function setComposerDraft(sessionId: string, text: string) {
  updateDraft(sessionId, (current) => ({ ...current, text }));
}

export function appendComposerDraft(sessionId: string, text: string) {
  updateDraft(sessionId, (current) => ({
    ...current, text: current.text.trim() ? `${current.text}\n\n${text}` : text,
  }));
}

/** Adds a citation unless the draft has the same passage. `comment` opens the comment field of that citation. */
export function addComposerCitation(sessionId: string, citation: Omit<Citation, 'id'>, { comment = false } = {}) {
  updateDraft(sessionId, (current) => {
    const existing = current.citations.find((item) => sameCitation(item, citation));
    const added = existing ?? { ...citation, id: crypto.randomUUID() };
    const citations = existing ? current.citations : [...current.citations, added];
    return { ...current, citations, editing: comment ? added.id : current.editing };
  });
}

/** Puts what was written elsewhere into the message box of a session. */
export function giveComposerDraft(sessionId: string, draft: Partial<Draft>) {
  updateDraft(sessionId, (current) => ({ ...current, ...draft }));
}

export function clearComposerDraft(key: string) {
  updateDraft(key, () => emptyDraft);
}

/** Moves an unsent draft to the session it was for. Sent from there unchanged, it keeps its message ID. */
export function moveComposerDraft(from: string, sessionId: string, messageId: string) {
  const draft = useDrafts.getState().get(from);
  if (!draft) return;
  clearComposerDraft(from);
  updateDraft(sessionId, () => draft);
  queuedDrafts.set(sessionId, { ...draft, text: outgoing(draft).text, id: messageId });
}

// In a short window an open menu gives its room to the box first, down to its header (1.675rem), p-1 and two h-8 rows.
const menuFloor = (rows: number) => ({ minHeight: `calc(${2.125 + 1.8 * Math.min(rows, 2)}rem + 3px)` });

/** `@query` right before the caret: the file mention being typed. */
const MENTION = /(?:^|\s)@([^\s@]*)$/;

const SESSION_COMMAND = /^\/(side|btw|fork)(?:\s+([\s\S]*))?$/;
const forkRequests = new Map<string, string>();
const queuedDrafts = new Map<string, Draft & { id: string }>();
const unconfirmedSteers = new WeakSet<Draft>();

function UsageLimitBanner({ text, blocked, resetsAt, account }: { text: string; blocked: boolean; resetsAt?: number; account?: string }) {
  // The first sentence names the limit; the percentage after it changes within one usage window.
  // Warnings that were dismissed before there were added accounts have no account in their name.
  const limit = [account, text.split('.')[0]].filter(Boolean).join(': ');
  const dismissed = useUiStore((s) => resetsAt != null && s.dismissedLimits[limit] === resetsAt);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (resetsAt == null) return;
    const timer = window.setTimeout(() => setHidden(true), Math.max(0, resetsAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [resetsAt]);

  if (hidden || dismissed || (resetsAt != null && resetsAt <= Date.now())) return null;
  return (
    <div className="glass shrink-0 rounded-3xl text-xs">
      <div className={cn('flex items-center gap-2 rounded-[inherit] py-1.5 pr-2 pl-4', blocked && 'bg-failed/15')}>
        <Gauge aria-hidden="true" className={cn('size-4 shrink-0', blocked ? 'text-st-error' : 'text-muted-foreground')} />
        <span role={blocked ? 'alert' : 'status'} className="min-w-0 flex-1 break-words">{text}</span>
        <Button size="icon-sm" variant="muted" aria-label={t('Dismiss usage limit warning')}
          onClick={() => resetsAt == null ? setHidden(true) : useUiStore.getState().dismissLimit(limit, resetsAt)}>
          <X />
        </Button>
      </div>
    </div>
  );
}

/** The message box of a session that does not exist yet. */
type Launch = {
  controls: ReactNode;
  draftKey: string;
  engine: Engine;
  /** Where the agent will work, or the project folder when that is a worktree that does not exist yet. */
  folder: Folder & { worktree?: string };
  /** Has the commands that the agent will have. */
  catalog: UseQueryResult<{ commands?: SlashCommandInfo[] }>;
  /** Ends the start, while that is still possible. */
  onCancel?: () => void;
  /** Takes over the draft. Missing while nothing can be sent. */
  onSend?: (prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) => void;
};

/** Resolves once the conversation shows the message behind its compaction, or no longer has it. */
function compactionShows(sessionId: string, id: string) {
  const { showWaitingPrompt } = useSessionStore.getState();
  return new Promise<void>((resolve) => {
    const settled = () => {
      const sending = useSessionStore.getState().sendingPrompts[sessionId];
      return sending?.id !== id || !!sending.waits?.shown;
    };
    if (settled()) return resolve();
    // Claude seldom takes this long to say that it compacts.
    const timer = setTimeout(() => showWaitingPrompt(sessionId, id), 1500);
    const stop = useSessionStore.subscribe(() => {
      if (!settled()) return;
      clearTimeout(timer);
      stop();
      resolve();
    });
  });
}

function promptAttachments(images: DraftAttachment[]) {
  const files = images.filter((file) => !file.url).map(({ name, data_b64 }) => ({ name, data_b64 }));
  return {
    images: images.filter((file) => file.url).map(({ name, media_type, data_b64 }) => ({ name, media_type, data_b64 })),
    ...(files.length > 0 && { files }),
  };
}

/** The attachments as the message shows them while it is on its way. */
const sendingAttachments = (images: DraftAttachment[]) => images.map(({ name, media_type, url }) => ({
  name, media_type, ...(url ? {} : { kind: 'file' as const }),
}));

export function Composer({
  session,
  status = 'idle',
  mode = 'ask',
  visible = true,
  disabled,
  onNeedResume,
  onSend,
  agentName = t('Agent'),
  place,
  forkRef,
  onJumpToCitation,
  launch,
  unavailable,
  ended,
  onSwitched,
  sendNow,
  resending,
  askedBeside,
}: ({
  session: Session;
  status: SessionStatus;
  mode: PermissionMode;
  launch?: never;
} | {
  session?: never;
  status?: never;
  mode?: never;
  launch: Launch;
}) & {
  visible?: boolean;
  disabled?: boolean;
  onNeedResume?: () => Promise<void>;
  onSend?: () => void;
  agentName?: string;
  /** Where the agent works. */
  place?: ReactNode;
  forkRef?: Ref<(throughSeq: number) => Promise<void>>;
  onJumpToCitation?: (citation: Citation) => void;
  /** Why nothing can be sent. The box shows it in place of its hint. */
  unavailable?: string;
  /** The agent does not run, so it is not asked for its models. */
  ended?: boolean;
  /** Set when the agent has ended and another provider can go on. Called once the session has one. */
  onSwitched?: () => void;
  /** Sends the draft without the user, who has sent it elsewhere. */
  sendNow?: boolean;
  /** Until the agent has an edited message, it takes no other. */
  resending?: boolean;
  /** The session beside this one shows what the agent waits for. */
  askedBeside?: boolean;
}) {
  const sessionId = session?.id ?? launch!.draftKey;
  const engine = session?.engine ?? launch!.engine;
  // A sleeping agent is not asked for its lists: that would wake it for nothing.
  const asleep = useUiStore((s) => !!session && isAsleep(session, s.statuses[session.id]));
  const modelList = useModelList(sessionId, !!session && !ended && !asleep).data;
  const reportedModel = useSessionStore((s) => s.sessions[sessionId]?.model);
  const model = (reportedModel === undefined ? session?.model : reportedModel) ?? modelList?.current ?? modelList?.default_model;
  const modelOption = findModel(model, modelList?.models);
  const listedModel = modelList?.current ?? modelList?.default_model ?? null;
  const currentWindow = model === listedModel || (modelOption && modelOption === findModel(listedModel, modelList?.models))
    ? modelList?.context_window : undefined;
  const contextWindow = currentWindow ?? modelOption?.context_window;
  const qc = useQueryClient();
  const starting = !!launch && !!disabled;
  // A sent message shows in the conversation. Its draft stays until the session has it, and comes back when the start fails.
  const draft = useDrafts((drafts) => (!starting && drafts.get(sessionId)) || emptyDraft);
  const ta = useRef<HTMLElement>(null);
  const typedAt = useRef(0);
  const questionEndedAt = useRef(0);
  const sideAnswer = useRef<{ text: string; id: string }>();
  const asking = useBoxQuestion(sessionId, ta, {
    canSend: !disabled, askedBeside, typedAt, endedAt: questionEndedAt, sendMessage: sendAnswer, keepText: (text) => appendComposerDraft(sessionId, text),
  });
  // An Enter that was meant for the answer must not send the message that has just come back.
  const justAnswered = () => Date.now() - questionEndedAt.current < 1000;
  // The box holds either the message or an answer. The message waits unchanged while the user answers.
  const { text, images, citations } = asking ? { ...emptyDraft, text: asking.text } : draft;
  const answering = useRef(false);
  answering.current = !!asking;
  const hasMessage = !!text.trim() || citations.length > 0;
  const setText = (text: string) => {
    typedAt.current = Date.now();
    if (asking) return asking.type(text);
    questionEndedAt.current = 0;
    updateDraft(sessionId, (current) => ({ ...current, text }));
  };
  // A field closed by a click on Cite must leave the field of the new citation open.
  const updateCitation = (id: string, update: (citation: Citation) => Citation | null) =>
    updateDraft(sessionId, (current) => ({
      ...current,
      citations: current.citations.flatMap((citation) => citation.id === id ? update(citation) ?? [] : [citation]),
      editing: current.editing === id ? undefined : current.editing,
    }));
  const closeComment = (id: string) => updateDraft(sessionId, (current) => current.editing === id ? { ...current, editing: undefined } : current);
  // Cmd/Ctrl+Enter in a comment field sends once the saved comment has rendered.
  const [sendAfterComment, setSendAfterComment] = useState(0);
  const setImages = (update: (images: DraftAttachment[]) => DraftAttachment[]) =>
    updateDraft(sessionId, (current) => ({ ...current, images: update(current.images) }));
  const [preview, setPreview] = useState<ImageSelection | null>(null);
  const [sendingDraft, setSending] = useState(false);
  const sending = sendingDraft || !!resending;
  const [waits, setWaits] = useState(false);
  const [readingAttachments, setReadingAttachments] = useState(0);
  const [stopping, setStopping] = useState(false);
  const sendInFlight = useRef(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashIdx, setSlashIdx] = useState(0);
  // taller editor for long prompts; UI-only, back to normal on session switch.
  const [expandedEditor, setExpanded] = useState(false);
  const expanded = expandedEditor && !asking;
  // saved editor height (default 300px), clamped to what the window allows right now.
  const composerHeight = useUiStore((s) => s.composerHeight);
  const setComposerHeight = useUiStore((s) => s.setComposerHeight);
  const viewportHeight = useViewportHeight();
  const editorHeight = effectiveComposerHeight(composerHeight, viewportHeight);
  const editorMax = effectiveComposerHeight(COMPOSER.max, viewportHeight);
  const fileRef = useRef<HTMLInputElement>(null);
  const working = status === 'working' || status === 'blocked';
  const queue = useSessionStore((state) => state.sessions[sessionId]?.promptQueue);
  const activeTurnId = useSessionStore((state) => {
    const view = state.sessions[sessionId];
    return view?.closed || view?.syncError ? undefined : view?.activeTurnId;
  });
  const steerable = !launch && !onNeedResume && status === 'working' && !!activeTurnId && (engine === 'codex' || engine === 'claude');
  /** The turn is over and only its background commands go on, so a message does not have to wait. */
  const waiting = useSessionStore((state) => status === 'working' && !!state.sessions[sessionId]?.waiting);
  const usageLimit = useSessionStore((state) => state.sessions[sessionId]?.usageLimit);
  const provider = useProvider(session?.provider_id, engine);
  const compactsIdle = provider.compact_idle;
  const contextUsed = useSessionStore((state) => state.sessions[sessionId]?.contextTokens?.used) ?? 0;
  const turnEndedAt = useSessionStore((state) => state.sessions[sessionId]?.turnEndedAt);
  /** The choice of the user for the next message. */
  const [keepHistory, setKeepHistory] = useState(false);
  const queueOnSend = working || !!queue?.entries.length;
  const suggested = useSessionStore((state) => state.sessions[sessionId]?.suggestion);
  const suggestion = asking || text || disabled || unavailable || sending || queueOnSend ? undefined : suggested;
  const [queueUpdating, setQueueUpdating] = useState(false);
  const outcomes = useSessionStore((state) => state.sessions[sessionId]?.submissions);
  const changingReasoning = useIsMutating({ mutationKey: ['reasoning-effort', sessionId] }) > 0;
  /** The message is on its way into a new session, so the menus must not change it. */
  const typedSlash = text.startsWith('/') && !/\s/.test(text);
  const typedSkill = engine === 'codex' && text.startsWith('$') && !/\s/.test(text);
  const clearCommand = images.length === 0 && !/[\r\n]/.test(text)
    ? /^\/clear(?:\s+(.+))?$/.exec(text.trim())
    : null;
  useEffect(() => {
    setExpanded(false);
    setPreview(null);
  }, [sessionId]);
  const lastCitation = draft.citations[draft.citations.length - 1]?.id;
  useEffect(() => {
    if (lastCitation && !draft.editing && !ta.current?.closest('[inert]')) ta.current?.focus({ preventScroll: true });
  }, [lastCitation]);
  useEffect(() => {
    if (sendAfterComment) submit();
  }, [sendAfterComment]);
  useEffect(() => {
    const submitted = queuedDrafts.get(sessionId);
    if (sending || asking || !submitted) return;
    if (!queue?.entries.some(({ id }) => id === submitted.id) && outcomes?.[submitted.id]?.status !== 'accepted') return;
    queuedDrafts.delete(sessionId);
    if (outgoing(draft).text === submitted.text && images === submitted.images) {
      updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      setExpanded(false);
    }
  }, [asking, draft, images, outcomes, queue, sending, sessionId]);
  // Engine-reported commands: built-ins plus the project's/user's skills and custom commands.
  const agentCommands = useQuery({
    queryKey: qk.sessionCommands(sessionId),
    queryFn: () => api.sessionListCommands(sessionId),
    enabled: !!session && !asleep,
    staleTime: 30_000,
    retry: (n, e) => errCode(e) !== 'unsupported' && n < 1,
  });
  const menuWanted = typedSlash || typedSkill || slashOpen;
  // To open the menu is no reason to wake an agent.
  const sleepingCommands = useModelCatalog(session?.project_id ?? null, provider, asleep && menuWanted);
  const commands = launch?.catalog ?? (asleep ? sleepingCommands : agentCommands);
  const engineCommands = commands.data?.commands;
  const sessionCommand = SESSION_COMMAND.exec(text.trim());
  /** Whether the user can open side chats from here. */
  const opensSideChats = engine === 'claude' && !!session && !session.side_of;
  // The user can want to know more before answering.
  const asksAside = !!asking && opensSideChats && !!sessionCommand && sessionCommand[1] !== 'fork';
  // Matches send(): /side, /btw, /fork, /clear and a bare /compact run at once instead of joining the queue.
  const runsAtOnce = !!sessionCommand || !!clearCommand || (text.trim() === '/compact' && images.length === 0);
  const queuesOnSubmit = queueOnSend && !runsAtOnce;
  // A command or a skill of Codex starts a turn of its own, so it waits in the queue.
  const steersOnSubmit = queuesOnSubmit && steerable && !text.trimStart().startsWith('/') && !(engine === 'codex' && text.trimStart().startsWith('$'));
  // shortcut: the time is read when the box renders, as it does while the user types. A draft that waits past the hour is sent as its
  // button says, so without a compaction. Add a timer if that matters.
  const canCompactFirst = engine === 'claude' && compactsIdle && !queueOnSend && !runsAtOnce && contextUsed >= LARGE_CONTEXT
    && !!turnEndedAt && Date.now() - turnEndedAt >= CACHE_MS;
  const compactsFirst = canCompactFirst && !keepHistory;
  const waitingId = useSessionStore((s) => s.sendingPrompts[sessionId]?.waits && s.sendingPrompts[sessionId]?.id);
  const submitLabel = steersOnSubmit ? t('Steer') : queuesOnSubmit && (!waiting || queue?.entries.length) ? t('Queue message') : compactsFirst ? t('Compact and send') : t('Send');
  // The session that comes on view takes the focus in its message box.
  // The box is disabled while a new session opens, so retry once it becomes usable.
  useEffect(() => {
    if (!visible || disabled) return;
    const id = requestAnimationFrame(() => {
      const el = ta.current;
      if (!el || el.closest('[inert]')) return;
      const current = document.activeElement as HTMLElement | null;
      // A side chat only takes it from its own panel, and the others leave that alone.
      const panel = el.closest('[data-panel-tabs]');
      if (panel && !panel.contains(current)) return;
      // Leave focus alone when the user is in a dialog or another text field.
      if (current && current !== document.body && (current.closest('[role="dialog"],[role="alertdialog"]') || (!panel && current.closest('[data-panel-tabs]'))
        || current.isContentEditable || current.matches('input, textarea, select, .terminal-viewport'))) return;
      el.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [visible, disabled]);
  const available: SlashItem[] = engineCommands?.length
    ? [
        ...engineCommands
          // Project/user skills first: they're what people come to the menu for.
          .filter((c) => !['side', 'btw', 'fork'].includes(c.name) || (engine === 'codex' && !c.builtin))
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
    : launch ? [] : SLASH;
  const sideCommands = opensSideChats ? SIDE_CHAT_COMMANDS : [];
  // A side chat goes on from its session, so it cannot start anew. A new session has nothing to clear or to compact yet.
  const leftOut = launch ? ['/clear', '/compact'] : session?.side_of ? ['/clear'] : [];
  const all = asking ? sideCommands : [
    ...available.filter(({ cmd }) => !leftOut.includes(cmd)),
    ...sideCommands,
    ...engine === 'claude' && !queueOnSend && session && !changedAgent(session) ? [FORK] : [],
  ];
  const menuShown = !starting && menuWanted;
  const { refetch: refetchCommands } = commands;
  // Pick up skills added mid-session when the menu opens (cached for 30s).
  // A CLI has to start to answer for a new session or a sleeping agent, so there an answer counts until it is stale.
  useEffect(() => {
    if (menuShown && !asleep && !(launch && !commands.isStale)) void refetchCommands({ cancelRefetch: false });
  }, [asleep, menuShown, refetchCommands]);
  const slash = starting ? [] : typedSlash || typedSkill ? all.filter((s) => {
    const prefix = typedSlash && s.cmd.startsWith('$') ? '$' + text.slice(1) : text;
    return s.cmd.startsWith(prefix) || !!s.label?.startsWith(text);
  }) : slashOpen && !asking ? all : [];
  // `@` file mentions: the token before the caret, searched where the agent works.
  const folder = session ? sessionFolder(session) : launch!.folder;
  const [caret, setCaret] = useState<number | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const mentionMatch = !starting && caret !== null ? MENTION.exec(text.slice(0, caret)) : null;
  const mentionQuery = mentionMatch && mentionDismissed !== text ? mentionMatch[1] : null;
  const mentionSearch = useQuery({
    queryKey: ['projectFilesSearch', folder.path, mentionQuery, 'mention'],
    queryFn: () => api.projectFilesSearch(folder, mentionQuery!, true),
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
    if (open && box && document.activeElement === box) showEnd(box);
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
      if (ta.current) moveCaret(ta.current, pos);
    });
  }

  const slashListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    slashListRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [slashIdx, slash.length]);

  /** False when no side chat was opened, and then the question stays where the user wrote it. */
  async function openAside(question: string, attached?: Pick<Draft, 'images' | 'citations'>) {
    if (!session || sendInFlight.current) return false;
    sendInFlight.current = true;
    setSending(true);
    try {
      return await openSideChat(qc, session, { text: question, ...attached }, !!question);
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  async function forkSession(source: Session, forkKey: string, throughSeq?: number) {
    if (onNeedResume) await onNeedResume();
    const requestId = forkRequests.get(forkKey) ?? crypto.randomUUID();
    forkRequests.set(forkKey, requestId);
    const next = throughSeq === undefined
      ? await api.sessionFork(source.id, requestId)
      : await api.sessionFork(source.id, requestId, throughSeq);
    forkRequests.delete(forkKey);
    await listSession(qc, next);
    replaceOnView(next.id);
  }

  /** Unless the user went to another session meanwhile. */
  function replaceOnView(next: string) {
    const ui = useUiStore.getState();
    if (session && ui.sessionByProject[session.project_id] === (session.side_of ?? session.id)) ui.setSessionOnView(session.project_id, next);
  }

  async function send(compact = false, throughSeq?: number) {
    const forkFromMessage = throughSeq !== undefined;
    const body = forkFromMessage ? '/fork' : compact ? '/compact' : text.trim();
    const command = forkFromMessage ? SESSION_COMMAND.exec(body) : sessionCommand;
    if ((!body && !citations.length) || disabled || (launch && !launch.onSend) || resending || sendInFlight.current || (!compact && (changingReasoning || readingAttachments))) return;
    if (!forkFromMessage && !compact && unconfirmedSteers.has(draft)) {
      toast(t('Check the conversation for the steered message before editing and sending this draft again.'), 'error');
      return;
    }
    if (launch && runsAtOnce) {
      toast(t('This command needs a conversation. Send a message first.'), 'error');
      return;
    }
    if (!compact && command && engine !== 'claude') {
      toast(t('This command is only available for Claude threads.'), 'error');
      return;
    }
    if (!compact && command && command[1] !== 'fork') {
      if (session?.side_of) toast(t('Open another side chat from the main chat, or with + above.'), 'error');
      else if (await openAside(command[2]?.trim() ?? '', { images, citations })) updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      return;
    }
    if (!compact && clearCommand && session?.side_of) {
      toast(t('A side chat cannot be cleared. Open another one with + above.'), 'error');
      return;
    }
    const forking = !compact && command?.[1] === 'fork';
    const invalidForkDraft = !forkFromMessage && (command?.[2] || images.length);
    if (forking && (invalidForkDraft || working || !!queue?.entries.length)) {
      toast(invalidForkDraft
        ? t('Use /fork without a prompt or attachments.')
        : t('Wait for Claude and its prompt queue to finish before forking.'), 'error');
      return;
    }
    if (!forking && !compact && !clearCommand &&
        (images.length > 100 || images.reduce((total, file) => total + file.size, 0) > 20 * MIB)) {
      toast(t('A message supports up to 100 attachments and 20 MiB in total.'), 'error');
      return;
    }
    const message = outgoing(draft);
    if (launch) {
      const id = crypto.randomUUID();
      useSessionStore.getState().startSendingPrompt(sessionId, { id, text: message.text, attachments: sendingAttachments(message.attachments) });
      launch.onSend?.({ kind: 'enqueue', message_id: id, text: message.text, ...promptAttachments(message.attachments) });
      return;
    }
    // /clear closes this session, and its tabs with it.
    if (!forking && !compact && clearCommand && usePanelStore.getState().panels[sessionId]?.tabs.some(isUnsaved)) {
      usePanelStore.getState().leave(sessionId, () => void send());
      return;
    }
    sendInFlight.current = true;
    setSending(true);
    const directCompact = body === '/compact' && (compact || images.length === 0);
    const queued = !forking && !(clearCommand && !compact) && !directCompact;
    const outgoingText = queued ? message.text : body;
    const previous = queuedDrafts.get(sessionId);
    const id = queued
      ? previous?.text === outgoingText && previous.images === images ? previous.id : crypto.randomUUID()
      : undefined;
    const { startSendingPrompt, finishSendingPrompt } = useSessionStore.getState();
    const prompt = { text: outgoingText, attachments: sendingAttachments(message.attachments) };
    if (id && !queueOnSend && !compactsFirst && !useSessionStore.getState().sendingPrompts[sessionId]) startSendingPrompt(sessionId, { id, ...prompt });
    // While a sleeping agent starts, the next message can be written.
    const sentAhead = asleep && !!onNeedResume && !!id && !compactsFirst;
    // Behind a compaction, the message stays in the box until the conversation shows that Claude compacts.
    setWaits(!!id && compactsFirst);
    if (sentAhead) {
      updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      setExpanded(false);
    }
    try {
      if (id) onSend?.();
      if (forking) {
        await forkSession(session, throughSeq === undefined ? sessionId : `${sessionId}:${throughSeq}`, throughSeq);
      } else if (clearCommand && !compact) {
        // A deleted worktree is made again when its session is continued.
        const current = session.worktree && session.folder_missing && await api.sessionRestoresWorktree(sessionId)
          ? await api.sessionResume(sessionId) : session;
        const { project_id: projectId, provider_id: provider, worktree, folder_missing, work_dir: path } = current;
        const place = worktree && !folder_missing ? { kind: 'worktree', path } as const : { kind: 'project' } as const;
        const next = await createSession(qc, { projectId, place, provider, title: clearCommand[1] });
        replaceOnView(next.id);
        if (current.listed) await closeSession(qc, current, { keep_children: true });
      } else {
        if (onNeedResume) await onNeedResume();
        const attachments = promptAttachments(compact ? [] : message.attachments);
        if (directCompact) {
          await api.sessionPrompt(sessionId, body, attachments.images);
        } else if (id) {
          // The agent works on it before this returns, so the message waits until the compaction ends.
          if (compactsFirst) {
            startSendingPrompt(sessionId, { id, ...prompt, waits: {} });
            await api.sessionPrompt(sessionId, '/compact', []);
          }
          queuedDrafts.set(sessionId, { text: outgoingText, images, citations, id });
          await api.sessionPromptQueue(sessionId, {
            kind: 'enqueue', message_id: id, text: outgoingText, ...attachments,
          });
          queuedDrafts.delete(sessionId);
          setKeepHistory(false);
          if (compactsFirst) await compactionShows(sessionId, id);
          if (!useSessionStore.getState().sessions[sessionId]) finishSendingPrompt(sessionId, id);
        }
        void qc.invalidateQueries({ queryKey: qk.allSessions });
      }
      if (!forkFromMessage && !compact && useDrafts.getState().get(sessionId) === draft) {
        updateDraft(sessionId, () => emptyDraft);
        if (ta.current?.id === `composer-${sessionId}`) setExpanded(false);
      }
    } catch (e) {
      if (id) finishSendingPrompt(sessionId, id);
      // It goes back in front of what was written since.
      if (sentAhead) updateDraft(sessionId, (current) => current === emptyDraft ? draft : {
        ...current, text: [draft.text, current.text].filter(Boolean).join('\n\n'),
        images: [...draft.images, ...current.images], citations: [...draft.citations, ...current.citations],
      });
      toast(errMsg(e), 'error');
    } finally {
      sendInFlight.current = false;
      setSending(false);
      setWaits(false);
      if (!forkFromMessage) ta.current?.focus();
    }
  }

  useImperativeHandle(forkRef, () => (throughSeq) => send(false, throughSeq));
  useEffect(() => {
    if (sendNow) void send();
  }, [sendNow]);

  function submit() {
    if (resending) return;
    if (asksAside) {
      // Cleared at once: a pick or a skip would set the text of the answer field aside into the message.
      asking.type('');
      void openAside(sessionCommand[2]?.trim() ?? '').then((opened) => { if (!opened) asking.type(text); });
    } else if (asking) asking.next();
    else if (!justAnswered()) void (steersOnSubmit ? steer() : send());
  }

  /** For a question that the agent does not wait for. The running turn gets the answer when it can take a message. */
  async function sendAnswer(text: string) {
    // The same answer keeps its ID, so that trying again cannot deliver it twice.
    if (sideAnswer.current?.text !== text) sideAnswer.current = { text, id: crypto.randomUUID() };
    if (onNeedResume) await onNeedResume();
    const message = { message_id: sideAnswer.current.id, text, images: [] };
    // A question can start with a path, and the running turn takes no text that starts like a command.
    await api.sessionPromptQueue(sessionId, steerable && activeTurnId && !text.trimStart().startsWith('/')
      ? { kind: 'steer', expected_turn_id: activeTurnId, ...message } : { kind: 'enqueue', ...message });
    // A later question with the same answer is a new message.
    sideAnswer.current = undefined;
    onSend?.();
  }

  async function steer() {
    if (disabled || stopping || sendInFlight.current || changingReasoning || readingAttachments) return;
    if (unconfirmedSteers.has(draft)) {
      toast(t('Check the conversation for the steered message before editing and sending this draft again.'), 'error');
      return;
    }
    const { text: outgoingText, attachments } = outgoing(draft);
    const queued = queuedDrafts.get(sessionId);
    // The queue may have it from an earlier try, and knows it by its ID.
    if (queued?.text === outgoingText && queued.images === images) return send();
    const id = crypto.randomUUID();
    const message = { message_id: id, text: outgoingText, ...promptAttachments(attachments) };
    const { startSendingPrompt, finishSendingPrompt } = useSessionStore.getState();
    sendInFlight.current = true;
    setSending(true);
    startSendingPrompt(sessionId, { id, text: outgoingText, attachments: sendingAttachments(attachments), source: 'steer' });
    // The agent can take seconds to confirm it, and the user can write the next message meanwhile.
    updateDraft(sessionId, () => emptyDraft);
    setExpanded(false);
    ta.current?.focus();
    onSend?.();
    /** Puts the message back, before what the user has written since. */
    const restore = () => updateDraft(sessionId, (current) => current === emptyDraft ? draft : {
      ...current,
      text: [draft.text, current.text].filter(Boolean).join('\n\n'),
      images: [...draft.images, ...current.images],
      citations: [...draft.citations, ...current.citations],
    });
    try {
      await api.sessionPromptQueue(sessionId, { kind: 'steer', expected_turn_id: activeTurnId!, ...message });
      if (!useSessionStore.getState().sessions[sessionId]) finishSendingPrompt(sessionId, id);
    } catch (error) {
      if (useSessionStore.getState().sessions[sessionId]?.submissions[id]?.status === 'accepted') return;
      finishSendingPrompt(sessionId, id);
      // The user took it back.
      if (errCode(error) === 'steer_cancelled') return;
      if (['steer_unconfirmed', 'timeout', 'sidecar_closed'].includes(errCode(error) ?? '')) {
        restore();
        unconfirmedSteers.add(useDrafts.getState().get(sessionId)!);
        toast(t('Steer delivery is unconfirmed. Check the conversation before sending this draft again.'), 'error');
        return;
      }
      // The turn has ended or cannot take a message now, so it waits like any other.
      try {
        queuedDrafts.set(sessionId, { ...draft, text: outgoingText, id });
        await api.sessionPromptQueue(sessionId, { kind: 'enqueue', ...message });
        queuedDrafts.delete(sessionId);
      } catch (queueError) {
        restore();
        toast(errMsg(queueError), 'error');
      }
    } finally {
      sendInFlight.current = false;
      setSending(false);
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
    if (asking) {
      toast(t('An answer cannot hold attachments.'), 'error');
      return;
    }
    setReadingAttachments((count) => count + 1);
    try {
      for (const file of files) {
        if (file.size > 15 * MIB) {
          toast(t('{name} exceeds the 15 MiB attachment limit.', { name: file.name }), 'error');
          continue;
        }
        try {
          const attachment = await readAttachment(file);
          const { mark } = attachment;
          const box = ta.current?.id === `composer-${sessionId}` && !answering.current ? ta.current : null;
          setImages((current) => [...current, mark ? { ...attachment, name: freeName(attachment.name, current) } : attachment]);
          if (mark && box) insertAtCaret(box, mark);
          // The box shows something else by now.
          else if (mark) updateDraft(sessionId, (current) => ({ ...current, text: [current.text, mark].filter(Boolean).join(' ') }));
        } catch {
          toast(file.name ? t('Could not read {name}.', { name: file.name }) : t('Could not read the attachment.'), 'error');
        }
      }
    } finally {
      setReadingAttachments((count) => count - 1);
    }
  }

  /** Its name goes out of the text with it, and one of the two spaces around that. */
  function removeAttachment(file: DraftAttachment) {
    updateDraft(sessionId, (current) => ({
      ...current, images: current.images.filter((item) => item !== file),
      text: file.mark ? current.text.replaceAll(`${file.mark} `, '').replaceAll(file.mark, '') : current.text,
    }));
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
    requestAnimationFrame(() => { if (ta.current) moveCaret(ta.current, insert.length); });
  }

  function takeSuggestion() {
    setText(suggestion!);
    ta.current?.focus();
  }

  // Not seen while there is a suggestion: it keeps room for the text and its key over the box, and tells a screen reader of the key.
  const placeholder = suggestion ? t('{suggestion} (Tab to use)', { suggestion }) : asking ? (asking.question.options.length ? t('Pick an option, or type your own answer…') : t('Type your answer…'))
    : unavailable ?? (starting ? t('{agentName} is starting…', { agentName }) : launch ? t('Describe a task… type / for commands, @ for files') : status === 'blocked'
    ? t('{agentName} is waiting for your answer — your message will be queued…', { agentName })
    : waiting ? (queue?.entries.length ? t('{agentName} is waiting for a background task — your message will be queued…', { agentName })
      : t('{agentName} is waiting for a background task — your message will be sent right away…', { agentName }))
    : working
      ? (steerable ? t('{agentName} is working — your message will steer it…', { agentName }) : t('{agentName} is working — your message will be queued…', { agentName }))
      : t('Message {agentName}… type / for commands, @ for files', { agentName }));

  const showStop = (working || starting) && !hasMessage;
  const reducedMotion = useReduceInterfaceMotion();

  return (
    // Collapsed, it shrinks after the requests above, so a short window still shows the toolbar.
    // With a question it shares the room with them, because the question can scroll as well.
    <div className={cn('flex min-h-0 flex-col gap-1.5', COLUMN, place ? 'pb-2' : 'pb-6', expanded || asking ? 'shrink' : 'shrink-[0.0001]')}>
      {!!queue?.entries.length && (
        <PromptQueue key={sessionId} queue={queue} shown={waitingId} sessionId={sessionId}
          blocked={working || stopping || queueUpdating || !!unavailable} updating={queueUpdating || !!unavailable} ended={!!onNeedResume}
          updateQueue={updateQueue} onSelect={setPreview} />
      )}
      {slash.length ? (
        <div className="glass flex max-h-72 shrink-[100] flex-col rounded-2xl p-1.5" style={menuFloor(slash.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">{t('Commands')}</span>
          <div ref={slashListRef} role="listbox" aria-label={t('Slash commands')} className="flex min-h-0 flex-col overflow-y-auto">
            {slash.map((s, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === slashIdx}
                key={s.cmd}
                title={s.label ? `${s.cmd}\n${translated(s.desc)}` : translated(s.desc)}
                className={cn('flex h-8 shrink-0 items-center gap-3 rounded-lg px-2 text-left hover:bg-accent', i === slashIdx && 'bg-selected hover:bg-selected')}
                onMouseMove={() => setSlashIdx(i)}
                onClick={() => pickSlash(s.cmd)}
              >
                <span className="shrink-0 font-mono text-xs">
                  {s.label ?? s.cmd}
                  {s.hint ? <span className="ml-1.5 text-muted-foreground">{s.hint}</span> : null}
                </span>
                {s.source ? <Badge className="px-1.5">{s.source}</Badge> : null}
                <TruncatedText className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{translated(s.desc)}</TruncatedText>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {(launch || asleep) && menuShown && commands.isLoading && (
        <p role="status" className="glass shrink-0 rounded-2xl px-4 py-2 text-xs text-muted-foreground">{t('Loading commands…')}</p>
      )}
      {mentions.length ? (
        <div className="glass flex max-h-72 shrink-[100] flex-col rounded-2xl p-1.5" style={menuFloor(mentions.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">{t('Files')}</span>
          <div ref={mentionListRef} role="listbox" aria-label={t('File mentions')} className="flex min-h-0 flex-col overflow-y-auto">
            {mentions.map((f, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === mentionIdx}
                key={f.path}
                title={f.path}
                className={cn('flex h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-left hover:bg-accent', i === mentionIdx && 'bg-selected hover:bg-selected')}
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
      {usageLimit && <UsageLimitBanner key={JSON.stringify([sessionId, usageLimit.text, usageLimit.blocked, usageLimit.resetsAt])} {...usageLimit}
        account={session && session.provider_id !== session.engine ? session.provider_id : undefined} />}
      <PromptInput
        onSubmit={(event) => { event.preventDefault(); submit(); }}
        // The system rounds all corners of its glass, also where `overflow` cuts it. So the glass goes on below the panel, and a clip path cuts it.
        top={asking && <QuestionPanel answers={asking} agentName={agentName} keys={visible}
          className="mx-6 shrink-[100] overflow-visible rounded-t-2xl [clip-path:inset(-4rem_-4rem_0)] before:-bottom-6 after:-bottom-6" />}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
        }}
        // Before the text field, which would put the contents of a file into the text.
        onDropCapture={(event) => {
          const transfer = event.dataTransfer;
          if (!transfer.files.length && !transfer.types.includes('Files')) return;
          event.preventDefault();
          if (disabled) return;
          if (ta.current?.contains(event.target as Node)) setCaretAt(ta.current, event);
          if (transfer.items?.length) {
            const files: File[] = [];
            for (const item of Array.from(transfer.items)) {
              if (item.kind !== 'file') continue;
              const entry = item.webkitGetAsEntry?.();
              if (entry?.isDirectory) {
                toast(t('Could not attach {name}. Choose individual files.', { name: entry.name }), 'error');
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
            label={t('Resize editor')}
            value={editorHeight}
            min={COMPOSER.min}
            max={editorMax}
            onChange={setComposerHeight}
            onReset={() => setComposerHeight(COMPOSER.def)}
            className="top-grip"
          />
        ) : null}
        {(!launch || starting) && <UsageIndicators sessionId={sessionId} contextWindow={contextWindow}
          onCompact={engine === 'claude' || engine === 'codex' ? () => void send(true) : undefined}
          compactDisabled={disabled || working || sending} />}
        {citations.length > 0 && (
          <ul aria-label={t('Citations')} className="flex shrink-0 flex-wrap gap-1">
            {citations.map((citation) => (
              <CitationChip key={citation.id} citation={citation}
                open={visible && draft.editing === citation.id}
                onOpen={() => updateDraft(sessionId, (current) => ({ ...current, editing: citation.id }))}
                onSave={(comment) => updateCitation(citation.id, ({ comment: _, ...rest }) => comment.trim() ? { ...rest, comment: comment.trim() } : rest)}
                onClose={() => closeComment(citation.id)}
                onRemove={() => {
                  updateCitation(citation.id, () => null);
                  ta.current?.focus({ preventScroll: true });
                }}
                onJump={onJumpToCitation && citation.source ? () => onJumpToCitation(citation) : undefined}
                onSend={() => setSendAfterComment((count) => count + 1)}
                sendLabel={steersOnSubmit ? t('Steer') : queuesOnSubmit ? t('Queue') : t('Send')}
                canSend={!disabled && !(launch && !launch.onSend) && !sending}
                focusText={() => ta.current?.focus({ preventScroll: true })} />
            ))}
          </ul>
        )}
        {images.length ? (
          <AttachmentGroup className="shrink-0" aria-label={t('Attachments')} role="group">
            {images.map((img) => (
              <DraftAttachmentItem
                key={img.id}
                image={img}
                onSelect={setPreview}
                onRemove={() => removeAttachment(img)}
              />
            ))}
          </AttachmentGroup>
        ) : null}
        <ImagePreview image={preview} onClose={() => setPreview(null)} />
        {!launch && <p id={`question-${sessionId}`} role="status" className="sr-only">{asking && t('{agentName} asks: {question}', { agentName, question: asking.question.question })}</p>}
        <div className="relative flex min-h-[40px] flex-col">
          <MarkdownInput
            id={`composer-${sessionId}`}
            ref={ta}
            label={asking ? t('Your answer') : launch ? t('First message') : t('Message the agent')}
            value={text}
            images={images}
            disabled={asking || starting ? false : disabled}
            readOnly={asking?.sending || starting || waits}
            describedBy={asking ? `question-${sessionId}` : undefined}
            onChange={(text, caret) => {
              setText(text);
              setSlashIdx(0);
              setCaret(caret);
              setMentionIdx(0);
              setMentionDismissed(null);
            }}
            onCaret={setCaret}
            onPaste={(e) => {
              if (starting || waits) return;
              const files = [...e.clipboardData.files];
              if (files.some((f) => f.type.startsWith('image/'))) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.nativeEvent.isComposing && working && !launch && !asking) {
                e.preventDefault();
                if (!justAnswered()) void send();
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
              if (suggestion && (e.key === 'Tab' || e.key === 'ArrowRight') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                takeSuggestion();
                return;
              }
              if (e.key === 'Escape') {
                if (slash.length) {
                  setSlashOpen(false);
                  if (typedSlash || typedSkill) setText('');
                } else if (expanded) setExpanded(false);
                // The answers would be lost with the turn that asked for them.
                else if (working && !asking) interrupt();
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!e.repeat) submit();
              }
            }}
            placeholder={placeholder}
            className={cn(
              'min-h-[40px] w-full text-content',
              suggestion && '[&_.cm-placeholder]:text-transparent!',
              // Expanded: saved height, but shrink when the pane is short so the toolbar stays on screen.
              expanded ? 'shrink' : 'max-h-60',
            )}
            style={expanded ? { height: editorHeight } : undefined}
          />
          {suggestion && (
            <div className="pointer-events-none absolute inset-x-0 top-0 whitespace-pre-wrap break-words px-1 text-content text-muted-foreground appear">
              <span aria-hidden="true" className="mr-2">{suggestion}</span>
              <Tooltip content={t('Use the suggestion (Tab or →)')}>
                <button type="button" aria-label={t('Use the suggestion (Tab)')} className="pointer-events-auto rounded-sm align-middle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onMouseDown={(event) => event.preventDefault()} onClick={takeSuggestion}>
                  <Kbd aria-hidden="true" className="gap-1 hover:bg-selected"><ArrowRightToLine className="size-3" />{t('Tab')}</Kbd>
                </button>
              </Tooltip>
            </div>
          )}
        </div>
        <PromptInputFooter>
          <div className="-my-1 -ml-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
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
            {!asking && <Tooltip content={t('Attach files, drop files, or paste an image')}>
              <Button variant="muted" size="icon-sm" className="shrink-0" aria-label={t('Attach files')} onClick={() => fileRef.current?.click()} disabled={disabled}>
                <Paperclip />
              </Button>
            </Tooltip>}
            {!asking && <><Tooltip content={expanded ? t('Collapse editor (Esc)') : t('Expand editor')}>
              <Button
                variant={expanded ? 'secondary' : 'muted'}
                size="icon-sm"
                className="shrink-0"
                aria-label={expanded ? t('Collapse editor') : t('Expand editor')}
                aria-pressed={expanded}
                onClick={toggleExpanded}
                disabled={disabled}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </Button>
            </Tooltip>
            <Button
              variant={slashOpen ? 'secondary' : 'muted'}
              size="icon-sm"
              aria-label={t('Slash commands')}
              aria-expanded={slash.length > 0}
              className="shrink-0"
              disabled={starting || (launch && !commands.isLoading && !all.length)}
              onClick={() => setSlashOpen((o) => !o)}
            >
              <Slash />
            </Button></>}
            {session ? (
              <ModelSwitcher session={session} mode={mode} disabled={!onSwitched && (disabled || (!!onNeedResume && !asleep))} busy={working || sending}
                ended={ended} onSwitched={onSwitched} asleep={asleep} onWake={asleep ? onNeedResume : undefined} />
            ) : launch.controls}
          </div>
          {asking && asking.index > 0 && (
            <Button size="sm" variant="outline" className="shrink-0" disabled={asking.sending}
              onMouseDown={(event) => event.preventDefault()} onClick={asking.back}>
              {t('Back')}
            </Button>
          )}
          {!asking && steersOnSubmit && hasMessage && (
            <Button size="sm" type="button" variant="outline" className="shrink-0 appear"
              disabled={disabled || sending || changingReasoning || readingAttachments > 0} onClick={() => void send()}
              title={t('Send after this turn (Cmd/Ctrl+Enter)')}>
              {t('Queue')}
            </Button>
          )}
          {canCompactFirst && (
            <Tooltip contentClassName="max-w-72" content={keepHistory
              ? t('This conversation holds {tokens} tokens. After this long break, Claude would have to read all of them again. Click to compact them first.', { tokens: tokenFormat.format(contextUsed) })
              : t('This conversation holds {tokens} tokens. After this long break, Claude would have to read all of them again, so it compacts them first. Click to keep the full history.', { tokens: tokenFormat.format(contextUsed) })}>
              <Button size="sm" variant={keepHistory ? 'muted' : 'secondary'} className="shrink-0 appear" aria-pressed={!keepHistory} disabled={disabled || sending}
                onMouseDown={(event) => event.preventDefault()} onClick={() => setKeepHistory(!keepHistory)}>
                {t('Compact first')}
              </Button>
            </Tooltip>
          )}
          {(working || starting) && (
            // It makes room for the button that sends as soon as there is a message.
            <motion.div layout="position" layoutDependency={showStop} transition={interfaceTransition(reducedMotion)} className="shrink-0">
              <Tooltip content={asking || starting ? t('Stop') : t('Stop (Esc)')}>
                {/* It takes the place of the button that sends, and starts with the look that one had. */}
                <Button size="icon" className="starting:bg-surface starting:bg-none starting:text-muted-foreground starting:shadow-none" type="button"
                  onClick={() => { if (starting) return launch?.onCancel?.(); void interrupt(); ta.current?.focus(); }}
                  disabled={starting ? !launch?.onCancel : disabled || stopping}
                  aria-label={t('Stop')} aria-keyshortcuts={asking || starting ? undefined : 'Escape'}>
                  <Square aria-hidden="true" fill="currentColor" />
                </Button>
              </Tooltip>
            </motion.div>
          )}
          {asking ? (
            <Button size="sm" type="submit" className="shrink-0" disabled={!asking.ready || asking.sending}
              onMouseDown={(event) => event.preventDefault()}>
              {asksAside ? t('Ask') : asking.action}
            </Button>
          ) : !showStop && (
            <Button
              size="icon"
              className="shrink-0 appear"
              type="submit"
              disabled={disabled || (launch && !launch.onSend) || !hasMessage || sending || changingReasoning || readingAttachments > 0}
              aria-label={submitLabel}
              title={submitLabel}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
          )}
        </PromptInputFooter>
      </PromptInput>
      {place && (
        <div className="flex h-6 min-w-0 shrink-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          {place}
        </div>
      )}
    </div>
  );
}

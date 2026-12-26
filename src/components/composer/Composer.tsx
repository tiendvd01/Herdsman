import { TruncatedText } from '@/components/ui/truncated-text';
// Message box: send, paste/attach images, slash commands, interrupt a turn; permission mode.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Content as DialogContent } from '@radix-ui/react-dialog';
import { ArrowUp, FileIcon, FolderIcon, Gauge, GitFork, ImageIcon, Maximize2, Minimize2, Paperclip, Slash, Square, X } from 'lucide-react';
import { create } from 'zustand';
import { skipToken, useIsMutating, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, errCode, errMsg, type PromptQueueAction } from '@/lib/api';
import { closeSession, createSession, listSession } from '@/lib/actions';
import { qk } from '@/lib/queries';
import { changedAgent, sessionFolder } from '@/lib/sessions';
import { COMPOSER, effectiveComposerHeight } from '@/lib/layout';
import { useViewportHeight } from '@/lib/useLayoutWidths';
import { isUnsaved, usePanelStore } from '@/stores/usePanelStore';
import { isAsleep, useUiStore } from '@/stores/useUiStore';
import { useSessionStore } from '@/stores/useSessionStore';
import type { PermissionMode, Session, SessionStatus, SlashCommandInfo } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast';
import { ImagePreview, type ImageSelection } from '@/components/conversation/ImagePreview';
import { Markdown } from '@/components/conversation/Markdown';
import { CitationCard } from '@/components/conversation/CitationCard';
import { CitationChip } from './CitationChip';
import { Dialog, DialogClose, DialogHeader } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { COLUMN } from '@/components/conversation/MessageList';
import { citationsPlainText, sameCitation, withCitations, type Citation } from '@/lib/citations';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { QuestionPanel } from '@/components/permission/QuestionPanel';
import {
  Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription,
  AttachmentGroup, AttachmentMedia, AttachmentTitle, AttachmentTrigger,
} from '@/components/ui/attachment';
import { Badge } from '@/components/ui/badge';
import { ModelSwitcher, useModelList } from './ModelSwitcher';
import { findModel } from '@/lib/model';
import { PromptQueue } from './PromptQueue';
import { PromptInput, PromptInputTextarea, PromptInputFooter } from './PromptInput';
import { UsageIndicators } from './UsageIndicators';
import { useBoxQuestion } from './useBoxQuestion';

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

const BTW: SlashItem = { cmd: '/btw', desc: 'Ask a side question about this conversation', hint: '<question>' };
const CLAUDE_COMMANDS: SlashItem[] = [
  BTW,
  { cmd: '/fork', desc: 'Open a new session with this conversation’s history' },
];

type SideQuestionEntry = {
  id: number;
  question: string;
  /** The passage that it is about. */
  citation?: Citation;
  pending: boolean;
  answer?: string;
  error?: string;
};

// Every /btw of a session, oldest first; `error` is a validation error for the latest attempt.
type SideQuestion = {
  entries: SideQuestionEntry[];
  /** The passage that the next question is about. */
  citation?: Citation;
  hidden?: boolean;
  error?: string;
};

const sideQuestionKeyOf = (sessionId: string) => ['side-question', sessionId] as const;

/** Opens the panel of the side questions to ask about a passage. */
export function askAboutPassage(qc: QueryClient, sessionId: string, citation: Omit<Citation, 'id'>) {
  qc.setQueryData<SideQuestion>(sideQuestionKeyOf(sessionId), (current) => ({
    entries: current?.entries ?? [], citation: { ...citation, id: crypto.randomUUID() },
  }));
}

const withCitation = (text: string, citation?: Citation) => withCitations(text, citation ? [citation] : []);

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

// Unsent drafts survive switching conversations (in memory). Each new session chat has one too.
interface Draft {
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

export function clearComposerDraft(key: string) {
  updateDraft(key, () => emptyDraft);
}

/** Moves an unsent draft to the session it was for. Sent from there unchanged, it keeps its message ID. */
export function moveComposerDraft(from: string, sessionId: string, messageId: string) {
  const draft = useDrafts.getState().get(from);
  if (!draft) return;
  clearComposerDraft(from);
  updateDraft(sessionId, () => draft);
  queuedDrafts.set(sessionId, { ...draft, text: withCitations(draft.text.trim(), draft.citations), id: messageId });
}

// In a short window an open menu gives its room to the box first, down to its header (1.675rem), p-1 and two h-8 rows.
const menuFloor = (rows: number) => ({ minHeight: `calc(${2.125 + 1.8 * Math.min(rows, 2)}rem + 3px)` });

/** `@query` right before the caret: the file mention being typed. */
const MENTION = /(?:^|\s)@([^\s@]*)$/;

const SESSION_COMMAND = /^\/(btw|fork)(?:\s+([\s\S]*))?$/;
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
    <div className={cn('flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-xs',
      blocked ? 'border-[1.5px] border-edge bg-failed text-failed-foreground' : 'border border-border bg-surface')}>
      <Gauge aria-hidden="true" className="size-4 shrink-0" />
      <span role={blocked ? 'alert' : 'status'} className="min-w-0 flex-1 break-words">{text}</span>
      <Button size="icon-sm" variant="ghost" className="text-current hover:bg-current/10 hover:text-current active:bg-current/20 focus-visible:ring-current focus-visible:ring-offset-0"
        aria-label="Dismiss usage limit warning"
        onClick={() => resetsAt == null ? setHidden(true) : useUiStore.getState().dismissLimit(limit, resetsAt)}>
        <X />
      </Button>
    </div>
  );
}

/** The message box of a session that does not exist yet. */
type Launch = {
  controls: ReactNode;
  draftKey: string;
  /** Takes over the draft. Missing while nothing can be sent. */
  onSend?: (prompt: Extract<PromptQueueAction, { kind: 'enqueue' }>) => void;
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
  branch,
  forkRef,
  onJumpToCitation,
  launch,
  unavailable,
  ended,
  onSwitched,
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
  branch?: ReactNode;
  forkRef?: Ref<(throughSeq: number) => Promise<void>>;
  onJumpToCitation?: (citation: Citation) => void;
  /** Why nothing can be sent. The box shows it in place of its hint. */
  unavailable?: string;
  /** The agent does not run, so it is not asked for its models. */
  ended?: boolean;
  /** Set when the agent has ended and another provider can go on. Called once the session has one. */
  onSwitched?: () => void;
}) {
  const sessionId = session?.id ?? launch!.draftKey;
  const engine = session?.engine;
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
  const draft = useDrafts((drafts) => drafts.get(sessionId) ?? emptyDraft);
  const ta = useRef<HTMLTextAreaElement>(null);
  const typedAt = useRef(0);
  const questionEndedAt = useRef(0);
  const sideAnswer = useRef<{ text: string; id: string }>();
  const asking = useBoxQuestion(sessionId, ta, {
    canSend: !disabled, typedAt, endedAt: questionEndedAt, sendMessage: sendAnswer, keepText: (text) => appendComposerDraft(sessionId, text),
  });
  // An Enter that was meant for the answer must not send the message that has just come back.
  const justAnswered = () => Date.now() - questionEndedAt.current < 1000;
  // The box holds either the message or an answer. The message waits unchanged while the user answers.
  const { text, images, citations } = asking ? { ...emptyDraft, text: asking.text } : draft;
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
  const [sending, setSending] = useState(false);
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
    if (withCitations(text.trim(), citations) === submitted.text && images === submitted.images) {
      updateDraft(sessionId, (current) => current === draft ? emptyDraft : current);
      setExpanded(false);
    }
  }, [asking, citations, draft, images, outcomes, queue, sending, sessionId, text]);
  // Engine-reported commands: built-ins plus the project's/user's skills and custom commands.
  const commands = useQuery({
    queryKey: qk.sessionCommands(sessionId),
    queryFn: () => api.sessionListCommands(sessionId),
    enabled: !!session && !asleep,
    staleTime: 30_000,
    retry: (n, e) => errCode(e) !== 'unsupported' && n < 1,
  });
  const engineCommands = commands.data?.commands;
  const sessionCommand = launch ? null : SESSION_COMMAND.exec(text.trim());
  // The user can want to know more before answering.
  const asksAside = !!asking && engine === 'claude' && sessionCommand?.[1] === 'btw';
  // Matches send(): /btw, /fork, /clear and a bare /compact run at once instead of joining the queue.
  const queuesOnSubmit = queueOnSend && !sessionCommand && !clearCommand && !(text.trim() === '/compact' && images.length === 0);
  const submitLabel = queuesOnSubmit ? 'Queue message' : 'Send';
  const sideQuestionKey = sideQuestionKeyOf(sessionId);
  const { data: sideQuestion } = useQuery<SideQuestion>({
    queryKey: sideQuestionKey,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const sideQuestionHeight = useSideQuestionHeight((state) => state.height);
  const setSideQuestionHeight = useSideQuestionHeight((state) => state.set);
  const [aside, setAside] = useState('');
  const asideInput = useRef<HTMLTextAreaElement>(null);
  const askingAside = !!sideQuestion?.entries.some((entry) => entry.pending);
  const sideQuestionScroll = useRef<HTMLDivElement>(null);
  const sideQuestionSheet = useRef<HTMLDivElement>(null);
  const sideQuestionCount = sideQuestion?.entries.length ?? 0;
  const sideQuestionOpen = visible && !!sideQuestion && !sideQuestion.hidden;
  // The session that comes on view takes the focus in its message box.
  // The box is disabled while a new session opens, so retry once it becomes usable.
  useEffect(() => {
    if (!visible || disabled) return;
    const id = requestAnimationFrame(() => {
      const el = ta.current;
      if (!el || el.closest('[inert]')) return;
      // Leave focus alone when the user is in a dialog, the side panel or another text field.
      const current = document.activeElement as HTMLElement | null;
      if (current && current !== document.body && (current.closest('[role="dialog"],[role="alertdialog"],[data-panel-tabs]')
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
  const all = asking ? (engine === 'claude' ? [BTW] : []) : engine === 'claude'
    ? [...available, ...CLAUDE_COMMANDS.filter(({ cmd }) => cmd !== '/fork' || (!queueOnSend && !!session && !changedAgent(session)))]
    : available;
  const menuShown = typedSlash || typedSkill || slashOpen;
  const { refetch: refetchCommands } = commands;
  const wake = useRef(onNeedResume);
  wake.current = onNeedResume;
  // Pick up skills added mid-session when the menu opens (cached for 30s). A sleeping agent wakes for them.
  useEffect(() => {
    if (!menuShown) return;
    if (!asleep) void refetchCommands();
    else void wake.current?.().catch((error) => toast(errMsg(error), 'error'));
  }, [asleep, menuShown, refetchCommands]);
  const slash = typedSlash || typedSkill ? all.filter((s) => {
    const prefix = typedSlash && s.cmd.startsWith('$') ? '$' + text.slice(1) : text;
    return s.cmd.startsWith(prefix) || !!s.label?.startsWith(text);
  }) : slashOpen && !asking ? all : [];
  // `@` file mentions: the token before the caret, searched in the folder of the session.
  const [caret, setCaret] = useState<number | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const mentionMatch = session && caret !== null ? MENTION.exec(text.slice(0, caret)) : null;
  const mentionQuery = mentionMatch && mentionDismissed !== text ? mentionMatch[1] : null;
  const mentionSearch = useQuery({
    queryKey: ['projectFilesSearch', session?.work_dir, mentionQuery, 'mention'],
    queryFn: () => api.projectFilesSearch(sessionFolder(session!), mentionQuery!, true),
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

  async function askSideQuestion(question: string, clear = () => updateDraft(sessionId, (value) => value === draft ? emptyDraft : value), clearNow = false) {
    const current = qc.getQueryData<SideQuestion>(sideQuestionKey);
    const entries = current?.entries ?? [];
    if (entries.some((entry) => entry.pending)) {
      toast('A side question is already running.', 'error');
      return;
    }
    if (!question && entries.length && !images.length) {
      // A bare /btw reopens this session's earlier side questions.
      qc.setQueryData<SideQuestion>(sideQuestionKey, { entries });
      clear();
      return;
    }
    if (!question || images.length) {
      qc.setQueryData<SideQuestion>(sideQuestionKey, {
        entries,
        error: images.length ? 'Remove attachments before asking a side question.' : 'Enter a question after /btw.',
      });
      return;
    }
    if (clearNow) clear();
    if (await runSideQuestion(question) && !clearNow) clear();
  }

  /** `prompt`: what the agent gets, which can hold more than the question that shows. Whether it was answered. */
  async function runSideQuestion(question: string, prompt = question, citation?: Citation) {
    const id = ++sideQuestionSeq;
    const patch = (change: Partial<SideQuestionEntry>) => qc.setQueryData<SideQuestion>(sideQuestionKey, (value) => value && {
      ...value,
      entries: value.entries.map((entry) => entry.id === id ? { ...entry, ...change } : entry),
    });
    qc.setQueryData<SideQuestion>(sideQuestionKey, (value) => ({ entries: [...value?.entries ?? [], { id, question, citation, pending: true }] }));
    try {
      if (onNeedResume) await onNeedResume();
      const answer = await api.sessionSideQuestion(sessionId, prompt);
      patch({ answer, pending: false });
      return true;
    } catch (error) {
      patch({ error: errMsg(error), pending: false });
      return false;
    }
  }

  async function askInPanel() {
    const question = aside.trim();
    if (!question || askingAside || !sideQuestion) return;
    const { entries, citation } = sideQuestion;
    // Claude keeps nothing of a side question, so a further one brings the last answers along.
    const earlier = entries.flatMap(({ question, citation, answer }) =>
      answer ? [`${withCitation(question, citation)}\n\nYour answer:\n${answer}`] : []).slice(-5);
    const prompt = [...(earlier.length ? ['Earlier side questions of the user, with your answers:', ...earlier, 'The side question now:'] : []),
      withCitation(question, citation)].join('\n\n');
    setAside('');
    if (await runSideQuestion(question, prompt, citation)) return;
    setAside((text) => text || question);
    qc.setQueryData<SideQuestion>(sideQuestionKey, (value) => value && { ...value, citation: value.citation ?? citation });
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
    await listSession(qc, next);
    replaceOnView(next.id);
  }

  /** Unless the user went to another session meanwhile. */
  function replaceOnView(next: string) {
    const ui = useUiStore.getState();
    if (session && ui.sessionByProject[session.project_id] === session.id) ui.setSessionOnView(session.project_id, next);
  }

  async function forkSideQuestion(entry: SideQuestionEntry) {
    if (!session || !entry.answer || disabled || queueOnSend || sendInFlight.current) return;
    sendInFlight.current = true;
    setSending(true);
    try {
      await forkSession(session, `${sessionId}:side-question:${entry.id}`, undefined,
        `Side question:\n${citationsPlainText(entry.question, entry.citation ? [entry.citation] : [])}\n\nClaude's answer:\n${entry.answer}`);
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
    if ((!body && !citations.length) || disabled || (launch && !launch.onSend) || sendInFlight.current || (!compact && (changingReasoning || readingAttachments))) return;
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
    if (launch) {
      launch.onSend?.({ kind: 'enqueue', message_id: crypto.randomUUID(), text: withCitations(body, citations), ...promptAttachments(images) });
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
    const outgoingText = queued ? withCitations(body, citations) : body;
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
        const attachments = promptAttachments(compact ? [] : images);
        if (directCompact) {
          await api.sessionPrompt(sessionId, body, attachments.images);
        } else if (id) {
          queuedDrafts.set(sessionId, { text: outgoingText, images, citations, id });
          await api.sessionPromptQueue(sessionId, {
            kind: 'enqueue', message_id: id, text: outgoingText, ...attachments,
          });
          queuedDrafts.delete(sessionId);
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
      toast(errMsg(e), 'error');
    } finally {
      sendInFlight.current = false;
      setSending(false);
      if (!forkFromMessage) ta.current?.focus();
    }
  }

  useImperativeHandle(forkRef, () => (throughSeq) => send(false, throughSeq));

  function submit() {
    // A pick or a skip would set the text of the answer field aside into the message.
    if (asksAside) void askSideQuestion(sessionCommand?.[2] ?? '', () => asking.type(''), true);
    else if (asking) asking.next();
    else if (!justAnswered()) void send();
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
    if (disabled || stopping || sendInFlight.current || readingAttachments || justAnswered()) return;
    const body = text.trim();
    if (!hasMessage) return;
    if (!steerable || body.startsWith('/')) {
      toast('This message cannot steer the current turn. Use Enter to queue it.', 'error');
      return;
    }
    if (unconfirmedSteers.has(draft)) {
      toast('Check the conversation for the steered message before editing and sending this draft again.', 'error');
      return;
    }
    const queued = queuedDrafts.get(sessionId);
    const outgoing = withCitations(body, citations);
    if (queued?.text === outgoing && queued.images === images) {
      toast('Wait for the previous send to be confirmed before steering.', 'error');
      return;
    }
    const id = crypto.randomUUID();
    sendInFlight.current = true;
    setSending(true);
    onSend?.();
    try {
      await api.sessionPromptQueue(sessionId, {
        kind: 'steer', message_id: id, expected_turn_id: activeTurnId, text: outgoing, ...promptAttachments(images),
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
    if (asking) {
      toast('An answer cannot hold attachments.', 'error');
      return;
    }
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

  const placeholder = asking ? (asking.question.options.length ? 'Pick an option, or type your own answer…' : 'Type your answer…')
    : unavailable ?? (launch ? 'Describe the task…' : status === 'blocked'
    ? `${agentName} is waiting for your answer — your message will be queued…`
    : working
      ? `${agentName} is working — your message will be queued…`
      : `Message ${agentName}… type / for commands, @ for files`);

  const showStop = working && !hasMessage;

  return (
    // Collapsed, it shrinks after the requests and the task roster above, so a short window still shows the toolbar.
    // With a question it shares the room with them, because the question can scroll as well.
    <div className={cn('flex min-h-0 flex-col gap-1.5', COLUMN, branch ? 'pb-2' : 'pb-6', expanded || asking ? 'shrink' : 'shrink-[0.0001]')}>
      <Dialog open={sideQuestionOpen} onOpenChange={(open) => {
        if (!open) qc.setQueryData<SideQuestion>(sideQuestionKey, (current) => current && { ...current, hidden: true });
      }}>
        {visible && sideQuestion && (
          <div className="pointer-events-none absolute inset-0 z-30 overflow-clip">
            <DialogContent
              ref={sideQuestionSheet}
              style={sideQuestionHeight === null ? undefined : { height: sideQuestionHeight }}
              className="task-sheet pointer-events-auto absolute inset-x-4 bottom-2 flex h-1/2 max-h-[calc(100%-1rem)] flex-col rounded-lg border-[1.5px] border-edge bg-popover text-popover-foreground outline-none"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                asideInput.current?.focus();
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!ta.current?.closest('[inert]')) ta.current?.focus();
              }}>
              <ResizeHandle side="left" orientation="horizontal" label="Resize side question"
                value={sideQuestionHeight ?? sideQuestionSheet.current?.offsetHeight ?? SIDE_QUESTION_MIN} min={SIDE_QUESTION_MIN} max={Math.max(SIDE_QUESTION_MIN, viewportHeight - 80)}
                onChange={setSideQuestionHeight} onReset={() => setSideQuestionHeight(null)} className="task-sheet-handle h-3!" />
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-4">
                <DialogHeader title="Side question" />
                <DialogClose asChild>
                  <Button variant="muted" size="icon-sm" aria-label="Close"><X /></Button>
                </DialogClose>
              </div>
              <div ref={sideQuestionScroll} role="region" aria-label="Side question response" tabIndex={0}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <div className="flex flex-col gap-4">
                  {!sideQuestion.entries.length && (
                    <p className="text-sm text-muted-foreground">Claude answers from this conversation, and nothing is added to it.</p>
                  )}
                  {sideQuestion.entries.map((entry, i) => (
                    <section key={entry.id} aria-label={`Side question ${i + 1}`}
                      className={cn('flex flex-col gap-2', i > 0 && 'border-t border-border pt-4')}>
                      {entry.citation && <CitationCard citation={entry.citation} />}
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
              <form className="flex shrink-0 flex-col gap-2 border-t border-border p-3" onSubmit={(event) => {
                event.preventDefault();
                void askInPanel();
              }}>
                {sideQuestion.citation && (
                  <div className="flex items-start gap-1 text-sm">
                    <CitationCard citation={sideQuestion.citation} className="min-w-0 flex-1" />
                    <Button variant="muted" size="icon-sm" aria-label="Remove passage" className="shrink-0"
                      onClick={() => qc.setQueryData<SideQuestion>(sideQuestionKey, (current) => current && { ...current, citation: undefined })}><X /></Button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <textarea ref={asideInput} aria-label="Side question" rows={1} value={aside}
                    placeholder={sideQuestion.citation ? 'Ask about this passage…' : 'Ask another side question…'}
                    className="field-sizing-content max-h-32 min-h-8 flex-1 resize-none rounded-md border-[1.5px] border-input bg-code px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => setAside(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      void askInPanel();
                    }} />
                  <Button type="submit" size="icon" className="shrink-0" aria-label="Ask" disabled={disabled || askingAside || !aside.trim()}>
                    <ArrowUp aria-hidden="true" />
                  </Button>
                </div>
              </form>
            </DialogContent>
          </div>
        )}
      </Dialog>
      {!!queue?.entries.length && (
        <PromptQueue key={sessionId} queue={queue} sessionId={sessionId}
          blocked={working || stopping || queueUpdating || !!unavailable} updating={queueUpdating || !!unavailable} ended={!!onNeedResume}
          updateQueue={updateQueue} onSelect={setPreview} />
      )}
      {slash.length ? (
        <div className="flex max-h-72 shrink-[100] flex-col rounded-lg border-[1.5px] border-edge bg-popover p-1 shadow-sm" style={menuFloor(slash.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">Commands</span>
          <div ref={slashListRef} role="listbox" aria-label="Slash commands" className="flex min-h-0 flex-col overflow-y-auto">
            {slash.map((s, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === slashIdx}
                key={s.cmd}
                title={s.label ? `${s.cmd}\n${s.desc}` : s.desc}
                className={cn('flex h-8 shrink-0 items-center gap-3 rounded-sm border-[1.5px] border-transparent px-2 text-left hover:bg-accent', i === slashIdx && 'border-edge bg-selected hover:bg-selected')}
                onMouseMove={() => setSlashIdx(i)}
                onClick={() => pickSlash(s.cmd)}
              >
                <span className="shrink-0 font-mono text-xs">
                  {s.label ?? s.cmd}
                  {s.hint ? <span className="ml-1.5 text-muted-foreground">{s.hint}</span> : null}
                </span>
                {s.source ? <Badge className="px-1.5">{s.source}</Badge> : null}
                <TruncatedText className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{s.desc}</TruncatedText>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {mentions.length ? (
        <div className="flex max-h-72 shrink-[100] flex-col rounded-lg border-[1.5px] border-edge bg-popover p-1 shadow-sm" style={menuFloor(mentions.length)}>
          <span className="shrink-0 px-2 py-1.5 text-xs font-medium text-muted-foreground">Files</span>
          <div ref={mentionListRef} role="listbox" aria-label="File mentions" className="flex min-h-0 flex-col overflow-y-auto">
            {mentions.map((f, i) => (
              <button
                type="button"
                role="option"
                aria-selected={i === mentionIdx}
                key={f.path}
                title={f.path}
                className={cn('flex h-8 shrink-0 items-center gap-2 rounded-sm border-[1.5px] border-transparent px-2 text-left hover:bg-accent', i === mentionIdx && 'border-edge bg-selected hover:bg-selected')}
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
        top={asking && <QuestionPanel answers={asking} agentName={agentName} keys={visible} className="mx-3 shrink-[100] rounded-t-lg border-b-0" />}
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
            className="task-sheet-handle"
          />
        ) : null}
        {!launch && <UsageIndicators sessionId={sessionId} contextWindow={contextWindow}
          onCompact={engine === 'claude' || engine === 'codex' ? () => void send(true) : undefined}
          compactDisabled={disabled || working || sending} />}
        {citations.length > 0 && (
          <ul aria-label="Citations" className="flex shrink-0 flex-wrap gap-1">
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
                sendLabel={queuesOnSubmit ? 'Queue' : 'Send'}
                canSend={!disabled && !(launch && !launch.onSend) && !sending}
                focusText={() => ta.current?.focus({ preventScroll: true })} />
            ))}
          </ul>
        )}
        {images.length ? (
          <AttachmentGroup className="shrink-0" aria-label="Attachments" role="group">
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
          {asking ? 'Your answer' : launch ? 'First message' : 'Message the agent'}
        </label>
        {!launch && <p id={`question-${sessionId}`} role="status" className="sr-only">{asking && `${agentName} asks: ${asking.question.question}`}</p>}
        <PromptInputTextarea
          id={`composer-${sessionId}`}
          ref={ta}
          rows={2}
          value={text}
          disabled={asking ? false : disabled}
          readOnly={asking?.sending}
          aria-describedby={asking && `question-${sessionId}`}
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
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.nativeEvent.isComposing && working && !launch && !asking) {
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
            'block min-h-[40px] w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent px-1 text-content placeholder:text-muted-foreground focus:outline-none',
            // Expanded: saved height, but shrink when the pane is short so the toolbar stays on screen.
            expanded ? 'shrink' : 'max-h-60 field-sizing-content',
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
            {!asking && <Tooltip content="Attach files, drop files, or paste an image">
              <Button variant="muted" size="icon-sm" className="shrink-0" aria-label="Attach files" onClick={() => fileRef.current?.click()} disabled={disabled}>
                <Paperclip />
              </Button>
            </Tooltip>}
            {session ? <>
              {!asking && <><Tooltip content={expanded ? 'Collapse editor (Esc)' : 'Expand editor'}>
                <Button
                  variant={expanded ? 'secondary' : 'muted'}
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
                variant={slashOpen ? 'secondary' : 'muted'}
                size="icon-sm"
                aria-label="Slash commands"
                aria-expanded={slash.length > 0}
                className="shrink-0"
                onClick={() => setSlashOpen((o) => !o)}
              >
                <Slash />
              </Button></>}
              <ModelSwitcher session={session} mode={mode} disabled={!onSwitched && (disabled || (!!onNeedResume && !asleep))} busy={working || sending}
                ended={ended} onSwitched={onSwitched} onWake={asleep ? onNeedResume : undefined} />
            </> : launch.controls}
          </div>
          {asking && asking.index > 0 && (
            <Button size="sm" variant="outline" className="shrink-0" disabled={asking.sending}
              onMouseDown={(event) => event.preventDefault()} onClick={asking.back}>
              Back
            </Button>
          )}
          {!asking && steerable && hasMessage && !text.trimStart().startsWith('/') && (
            <Button size="sm" type="button" variant="outline" className="shrink-0"
              disabled={disabled || sending || stopping || readingAttachments > 0} onClick={() => void steer()}
              title="Steer the running turn (Cmd/Ctrl+Enter)">
              Steer
            </Button>
          )}
          {working && (
            <Tooltip content={asking ? 'Stop' : 'Stop (Esc)'}>
              <Button size="icon" className="shrink-0" type="button"
                onClick={() => { void interrupt(); ta.current?.focus(); }} disabled={disabled || stopping}
                aria-label="Stop" aria-keyshortcuts={asking ? undefined : 'Escape'}>
                <Square aria-hidden="true" fill="currentColor" />
              </Button>
            </Tooltip>
          )}
          {asking ? (
            <Button size="sm" type="submit" className="shrink-0" disabled={!asking.ready || asking.sending}
              onMouseDown={(event) => event.preventDefault()}>
              {asksAside ? 'Ask' : asking.action}
            </Button>
          ) : !showStop && (
            <Button
              size="icon"
              className="shrink-0"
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
      {branch && (
        <div className="flex min-w-0 shrink-0 items-center px-1 text-xs text-muted-foreground">
          {branch}
        </div>
      )}
    </div>
  );
}

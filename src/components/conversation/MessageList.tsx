import { findText, renderedMatches, reveal } from '@/lib/renderedFind';
// Long conversations use a virtual list; each row subscribes on its own so deltas only re-render the live part.
import { Fragment, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { motion } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { ActivityTrace, activityStatusLabel, stepStatus, waitingCalls, type Disclosure } from './ActivityTrace';
import { compactionStatus, conversationRows, type ActivityRow, type ItemPosition } from './conversationRows';
import { skipToken, useQuery } from '@tanstack/react-query';
import { observeElementRect, useVirtualizer } from '@tanstack/react-virtual';
import { saveSessionScroll, sessionScroll } from '@/lib/sessionScroll';
import { Activity, AlertCircle, Bot, Check, ChevronDown, ChevronRight, Clock, Copy, CornerDownRight, FileIcon, GitFork, Info, ListTodo, Minimize2, MessageCircleQuestionMark, MessageSquarePlus, MessagesSquare, NotebookPen, Pencil, Quote, Reply, SquareTerminal, Terminal, TriangleAlert, X } from 'lucide-react';
import { ENGINE_LABEL, findProvider, useProviderStore } from '@/stores/useProviderStore';
import { selectSendingPrompt, useSessionStore, type Item, type SessionView } from '@/stores/useSessionStore';
import { api, errMsg } from '@/lib/api';
import { formatElapsed, useElapsed } from '@/lib/elapsed';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { toast } from '@/components/ui/toast';
import { Attachment, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle } from '@/components/ui/attachment';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Message, MessageContent, MessageFooter } from '@/components/ui/message';
import { CitationCard } from './CitationCard';
import { CopyButton } from './CopyButton';
import { Fold } from './Fold';
import { HcOutput } from './HcOutput';
import { IMAGE_NAME, imageMark, splitImageMarks, withoutImageMarks } from '@/lib/imageMarks';
import { CITATION_CONTEXT, CITATION_TEXT_MAX, citationsPlainText, readCitations, type Citation } from '@/lib/citations';
import { covered, MessageScroller, MessageScrollerButton, MessageScrollerViewport, useMessageScroller } from './MessageScroller';
import { Reasoning } from './Reasoning';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipProvider } from '@/components/ui/tooltip';
import { FindBar } from '@/components/ui/find-bar';
import { useFindInView } from '@/lib/findInView';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { isHcShell } from '@/lib/hcShell';
import { clockTime, cn } from '@/lib/utils';
import type { ActivityStatus, ChatAttachment, OrchestrationWorker, Provider } from '@/lib/types';
import { ImagePreview, ImageThumbnail, UnavailableImage, type ImageSelection } from './ImagePreview';
import { Markdown } from './Markdown';
import { hasPictures, SelectImage, ToolImages } from './SessionImages';
import { AgentPage } from './AgentPage';
import { ConversationLink } from './ConversationLink';
import { shownMessage, shownPage } from './shownByAgent';
import { splitWebLinks } from './WebLink';
import { FileLink, fileParts, fileReference, type OpenFile } from './fileLinks';
import { commandTitle, ToolCard } from './ToolCard';
import { WorkerActivity } from './WorkerActivity';
import { StartSteps, type Starting } from '@/components/session/StartSteps';
import { Kept } from '@/components/ui/kept';
import { TurnChanges } from './TurnChanges';
import { AgentStatus, hcSubagentStatus, SubagentTrace } from '@/components/panels/SubagentTrace';
import { language, t } from '@/lib/i18n';

export const COLUMN = 'mx-auto w-full max-w-[1368px] px-6';
/** COLUMN less the scrollbar gutters of the viewport, so that messages line up with the cards below them. */
const ROW_COLUMN = 'mx-auto w-full max-w-[1352px] px-4';
function attachmentCountLabel(attachments: ChatAttachment[]) {
  const count = attachments.length;
  if (attachments.some(({ kind }) => kind === 'file')) return count === 1 ? t('1 attachment') : t('{count} attachments', { count });
  return count === 1 ? t('1 image') : t('{count} images', { count });
}

export type ConversationTranscript = Pick<SessionView, 'items' | 'streaming'>;

/** Adds a citation to the message box; `comment` opens its comment field. */
export type CiteMessage = (citation: Omit<Citation, 'id'>, options: { comment: boolean }) => void;
type JumpToCitation = (source: string, text: string) => void;

function quoteExcerpt(text: string) {
  const excerpt = text.trim();
  if (excerpt.length <= 420) return excerpt;
  return excerpt.slice(0, 420).trimEnd().replace(/[\uD800-\uDBFF]$/, '') + '…';
}

type UserItem = Extract<Item, { kind: 'user' }>;

/** The images that a message can have in its text. They come before its files. */
const messageImages = ({ images }: UserItem) => images.filter(({ kind }) => kind !== 'file');

/** A user's message as Find reads it: the comments of its citations, then its text, in the order they show. */
function findableText(item: UserItem) {
  const { text, citations } = readCitations(item.text);
  return [...citations.flatMap(({ comment }) => comment ? [comment] : []), withoutImageMarks(text, messageImages(item).length)].join('\n');
}

const planText = ({ sections }: Extract<Item, { kind: 'activity' }>) => sections.filter(Boolean).join('\n\n');

type SelectionAction = { citation: Omit<Citation, 'id'>; message: HTMLElement; left: number; top: number };

function switchLine({ from, to }: Extract<Item, { kind: 'switch' }>, providers: Provider[]) {
  const name = ({ engine, provider }: typeof from) => findProvider(providers, provider, engine).name;
  return t('Switched from {from} to {to}', { from: name(from), to: name(to) });
}

const estimatedRowHeight = 120;

/** The part of the viewport that nothing floats over. */
function openFrame(viewport: HTMLElement) {
  const { top, bottom } = viewport.getBoundingClientRect();
  const { above, below } = covered(viewport);
  return { top: top + above, bottom: bottom - below };
}

/** Scrolls a passage to the middle when it is out of sight. */
function showRange(viewport: HTMLElement, range: Range) {
  const bounds = range.getBoundingClientRect?.();
  const frame = openFrame(viewport);
  if (bounds?.height && (bounds.top < frame.top || bounds.bottom > frame.bottom)) {
    viewport.scrollTop += bounds.top - (frame.top + frame.bottom) / 2;
  }
}

export function MessageList({ sessionId, panelView = sessionId, visible = true, besideDetails, projectId, provider, workDir, working, agentName, transcript, workers, background, starting, sendCount, onCancelSending, onEditMessage, onFork, onCite, onAsk, onAddToChat, onNote, jumpToCitationRef }: {
  sessionId: string;
  /** Whose side panel shows the files that the conversation names. */
  panelView?: string;
  visible?: boolean;
  /** The details lie to the right of it, and its scroll bar beyond them. */
  besideDetails?: boolean;
  /** Set for the conversation of a session, whose reading position is kept. */
  projectId?: string;
  /** The ID of the provider that the session has. */
  provider?: string;
  workDir?: string;
  working: boolean;
  agentName: string;
  transcript?: ConversationTranscript;
  workers?: OrchestrationWorker[];
  /** The commands in the background, at the end of the status line, or on a line of their own when `idle`. */
  background?: (idle: boolean) => ReactNode;
  starting?: Starting;
  sendCount?: number;
  /** Takes back the message that is on its way. Missing when that is not possible. */
  onCancelSending?: (messageId: string) => Promise<void>;
  onEditMessage?: (text: string, seq: number) => void;
  onFork?: (throughSeq: number) => Promise<void>;
  onCite?: CiteMessage;
  /** Takes a passage to a side chat. */
  onAsk?: (citation: Omit<Citation, 'id'>) => void;
  /** Takes an answer of this side chat to the message box of its session. */
  onAddToChat?: (text: string) => void;
  /** Has Claude write notes about an answer, or about a passage of `message`. */
  onNote?: (passage: string, message?: string) => void;
  /** Shows the passage of a citation; false when its message is gone. */
  jumpToCitationRef?: Ref<(source: string, text: string) => boolean>;
}) {
  const allItems = useSessionStore((s) => transcript ? transcript.items : s.sessions[sessionId]?.items);
  const sending = useSessionStore((s) => transcript ? undefined : selectSendingPrompt(s, sessionId));
  const replaces = sending && 'replaces' in sending ? sending.replaces : undefined;
  const items = useMemo(() => {
    const cut = replaces === undefined ? -1 : allItems?.findIndex((item) => item.kind === 'user' && item.seq === replaces) ?? -1;
    return cut < 0 ? allItems : allItems?.slice(0, cut);
  }, [allItems, replaces]);
  const { rows: history } = useMemo(() => conversationRows(items, workers, provider), [items, workers, provider]);
  const providers = useProviderStore((s) => s.providers);
  const [disclosures, setDisclosures] = useState<Map<string, boolean>>(() => new Map());
  useEffect(() => setDisclosures(new Map()), [sessionId]);
  const conversation = useMemo(
    () => history.filter((row) => !row.foldKey || disclosures.get(row.foldKey)), [disclosures, history]);
  const count = conversation.length;
  const streamIndex = count + Number(!!sending);
  const lastRow = conversation[count - 1];
  /** The status line stands right below a message of the user, or at the top. */
  const afterMessage = !!sending || !lastRow || (lastRow.kind === 'message' && items?.[lastRow.index]?.kind === 'user');
  const setOpen = useCallback((key: string, open: boolean) => {
    setDisclosures((previous) => previous.get(key) === open ? previous : new Map(previous).set(key, open));
  }, []);
  // The steps of a turn fade in when the user opens it, but not when they scroll into view later.
  const openedTurn = useRef<string>();
  const toggleTurn = (key: string) => {
    openedTurn.current = key;
    window.setTimeout(() => { openedTurn.current = undefined; }, 200);
    setOpen(key, !disclosures.get(key));
  };
  const lockedSeq = useSessionStore((s) => s.sessions[sessionId]?.lockedSeq ?? 0);
  const hasStream = useSessionStore((s) => !!(transcript ? transcript.streaming : s.sessions[sessionId]?.streaming));
  const hasStreamText = useSessionStore((s) => !!(transcript ? transcript.streaming : s.sessions[sessionId]?.streaming)?.text);
  const reducedMotion = useReduceInterfaceMotion();
  const previousConversation = useRef({ sessionId, rows: conversation, hasStreamText });
  const lastConversation = previousConversation.current;
  const previousCount = lastConversation.rows.length;
  const appended = lastConversation.sessionId === sessionId && count > previousCount
    && conversation[previousCount - 1]?.key === lastConversation.rows[previousCount - 1]?.key;
  useLayoutEffect(() => {
    previousConversation.current = { sessionId, rows: conversation, hasStreamText };
  }, [sessionId, conversation, hasStreamText]);
  const parentRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const { stick, awayFromLatest, updateScroll, followLatest, restoreScroll } = useMessageScroller();
  const [selection, setSelection] = useState<ImageSelection | null>(null);
  const fileRequest = useRef(0);
  useEffect(() => () => { fileRequest.current += 1; }, [sessionId]);
  const openFile = useCallback<OpenFile>((path, position) => {
    const request = ++fileRequest.current;
    const isCurrent = () => request === fileRequest.current;
    void usePanelStore.getState().openSessionFile(sessionId, path, isCurrent, position, panelView).catch((error) => {
      if (isCurrent()) toast(t('Could not open file: {error}', { error: errMsg(error) }), 'error');
    });
  }, [panelView, sessionId]);
  const previewScrollTop = useRef<number | null>(null);
  function closeImage() {
    const el = parentRef.current;
    if (el && previewScrollTop.current !== null) {
      el.scrollTop = previewScrollTop.current;
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    }
    previewScrollTop.current = null;
    setSelection(null);
  }
  const total = streamIndex + 1; // +1: streaming row / running indicator
  const getItemKey = (index: number) => conversation[index]?.key
    ?? (sending && index === count ? `prompt:${sending.id}` : `${sessionId}:stream`);
  const [savedScroll] = useState(() => projectId ? sessionScroll.get(sessionId)?.position : undefined);
  const [initialOffset] = useState(() => {
    if (!savedScroll) return undefined;
    // Rebuild the anchor's offset using the same row sizes as the virtualizer.
    const heights = new Map(savedScroll.measurements.map(({ key, size }) => [key, size]));
    let start = 0;
    for (let index = 0; index < total; index++) {
      const key = getItemKey(index);
      if (key === savedScroll.key) return start + savedScroll.offset;
      start += heights.get(key) ?? estimatedRowHeight;
    }
    return undefined;
  });
  // Keep the restored row steady as lazy content settles, until the reader navigates.
  const readingAnchor = useRef(initialOffset === undefined ? undefined : savedScroll);
  const releaseReadingAnchor = () => { readingAnchor.current = undefined; };
  const preserveScrollOnFileOpen = useCallback(() => {
    readingAnchor.current = undefined;
    const viewport = parentRef.current;
    if (viewport) restoreScroll(viewport);
  }, [restoreScroll]);
  const selectImage = useCallback((image: ImageSelection) => {
    readingAnchor.current = undefined;
    previewScrollTop.current = parentRef.current?.scrollTop ?? 0;
    stick.current = false;
    setSelection(image);
  }, []);

  const pinRef = useRef<() => void>();
  const measuredHeight = useRef(0);
  const v = useVirtualizer({
    // A row that grows moves the rows below it in the same frame, without a render.
    directDomUpdates: true,
    onChange: (list) => {
      const height = list.getTotalSize();
      if (height !== measuredHeight.current) pinRef.current?.();
      measuredHeight.current = height;
    },
    count: total,
    getItemKey,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimatedRowHeight,
    // A long conversation starts past its end, or it renders its first rows before the last ones. A short one renders nearly all of its rows anyway,
    // and when it has nothing to scroll no event would correct the offset.
    initialOffset: initialOffset ?? (projectId && total > 20 ? total * estimatedRowHeight : 0),
    initialMeasurementsCache: initialOffset === undefined ? undefined : savedScroll?.measurements,
    // It counts with what the user sees, so that a row in the middle is not below the message box. The rows there and below the title are overscan.
    observeElementRect: (instance, onChange) => observeElementRect(instance, ({ width, height }) => {
      const { above, below } = covered(instance.scrollElement!);
      onChange({ width, height: height - above - below });
    }),
    overscan: 10,
  });

  const contentRef = useCallback((node: HTMLDivElement | null) => {
    innerRef.current = node;
    v.containerRef(node);
  }, [v]);

  const alignReadingAnchor = useCallback(() => {
    const anchor = readingAnchor.current;
    const viewport = parentRef.current;
    if (!anchor || !viewport?.clientHeight) return;
    const item = v.getVirtualItems().find(({ key }) => key === anchor.key);
    if (!item) return;
    const row = innerRef.current?.querySelector<HTMLElement>(`:scope > [data-index="${item.index}"]`);
    if (!row) return;
    const frameTop = openFrame(viewport).top;
    const rect = row.getBoundingClientRect();
    const offset = Math.min(anchor.offset, Math.max(0, rect.height - 1));
    const delta = rect.top - frameTop + offset;
    if (Math.abs(delta) >= 1) viewport.scrollTop += delta;
    restoreScroll(viewport);
  }, [restoreScroll, v]);

  useLayoutEffect(() => {
    const viewport = parentRef.current;
    const content = innerRef.current;
    if (!projectId || !viewport || !content) return;
    const entry = {};
    sessionScroll.set(sessionId, entry);
    if (initialOffset !== undefined) restoreScroll(viewport);
    return () => {
      // Closing a session can finish before React unmounts it.
      if (sessionScroll.get(sessionId) !== entry) return;
      const ui = useUiStore.getState();
      const onView = ui.projectId === projectId && ui.sessionByProject[projectId] === sessionId;
      if (onView || stick.current) {
        sessionScroll.delete(sessionId);
        return;
      }
      const top = Math.max(0, previewScrollTop.current ?? viewport.scrollTop);
      const frameTop = openFrame(viewport).top;
      if (previewScrollTop.current === null) {
        for (const row of content.children) {
          const rect = row.getBoundingClientRect();
          if (rect.bottom <= frameTop) continue;
          if (rect.top >= frameTop + viewport.clientHeight) break;
          saveSessionScroll(sessionId, {
            key: v.options.getItemKey(Number(row.getAttribute('data-index'))),
            offset: Math.max(0, frameTop - rect.top),
            measurements: v.takeSnapshot(),
          });
          return;
        }
      }
      const row = v.getVirtualItemForOffset(top);
      if (row) {
        saveSessionScroll(sessionId, { key: row.key, offset: top - row.start, measurements: v.takeSnapshot() });
      } else {
        sessionScroll.delete(sessionId);
      }
    };
  }, [initialOffset, restoreScroll, sessionId, stick, v, projectId]);
  useLayoutEffect(alignReadingAnchor);

  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);
  const findScope = useFindInView<HTMLDivElement>(() => {
    setFinding(true);
    findInput.current?.focus();
    findInput.current?.select();
  });
  const pendingJump = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (pendingJump.current === undefined) return;
    const index = conversation.findIndex((row) => row.key === pendingJump.current);
    pendingJump.current = undefined;
    if (index !== -1) v.scrollToIndex(index, { align: 'center' });
  }, [conversation, v]);
  // The passage to highlight once its row is on screen.
  const [cited, setCited] = useState<{ rowKey: string; text: string }>();
  const jump = useRef<(source: string, text: string) => boolean>(() => false);
  useLayoutEffect(() => {
    jump.current = (rowKey, text) => {
      const row = history.find((row) => row.key === rowKey);
      if (!row) return false;
      readingAnchor.current = undefined;
      stick.current = false;
      parentRef.current?.focus({ preventScroll: true });
      setCited({ rowKey, text });
      setOpen(rowKey, true);
      const index = conversation.indexOf(row);
      if (index !== -1) v.scrollToIndex(index, { align: 'center' });
      else if (row.foldKey) {
        pendingJump.current = rowKey;
        setOpen(row.foldKey, true);
      }
      return true;
    };
  });
  useImperativeHandle(jumpToCitationRef, () => (source, text) => jump.current(source, text), []);
  const jumpFromCard = useCallback<JumpToCitation>((source, text) => {
    if (!jump.current(source, text)) toast(t('The cited message is no longer in this conversation.'), 'error');
  }, []);

  const [selectionAction, setSelectionAction] = useState<SelectionAction>();
  useEffect(() => {
    const viewport = parentRef.current;
    const scope = findScope.current;
    if (!(onCite || onAsk || onNote) || !viewport || !scope) return;
    function updateSelection() {
      const selection = window.getSelection();
      const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
      const contentOf = (node: Node) => {
        const element = node instanceof Element ? node : node.parentElement;
        return element?.closest('button, [role="button"], [data-find-ignore]') ? null : element?.closest<HTMLElement>('[data-cite-row]');
      };
      const content = range && contentOf(range.startContainer);
      if (!range || !content || content !== contentOf(range.endContainer) || !viewport?.contains(content)
        || content.closest('[hidden], [inert]')) {
        setSelectionAction(undefined);
        return;
      }
      const text = selection?.toString().trim() ?? '';
      const source = content.dataset.citeRow;
      const author = content.dataset.citeAuthor;
      const bounds = range.getBoundingClientRect();
      const frame = openFrame(viewport);
      if (!scope || !text || !source || !author || bounds.bottom < frame.top || bounds.top > frame.bottom) {
        setSelectionAction(undefined);
        return;
      }
      // The words around the passage, as the message shows them.
      const around = (edge: 'start' | 'end') => {
        const part = document.createRange();
        part.selectNodeContents(content);
        if (edge === 'start') part.setEnd(range.startContainer, range.startOffset);
        else part.setStart(range.endContainer, range.endOffset);
        return part.toString().replace(/\s+/g, ' ');
      };
      const before = around('start').slice(-CITATION_CONTEXT).trimStart();
      const after = around('end').slice(0, CITATION_CONTEXT).trimEnd();
      const anchor = scope.getBoundingClientRect();
      setSelectionAction({
        citation: { source, author, text, ...(before.trim() && { before }), ...(after.trim() && { after }) },
        message: content,
        left: Math.max(8, Math.min(bounds.left - anchor.left, anchor.width - (text.length > CITATION_TEXT_MAX ? 320 : onAsk ? 280 : 176))),
        top: Math.max(frame.top - anchor.top, Math.min(bounds.top - 32, frame.bottom - 32) - anchor.top),
      });
    }
    updateSelection();
    document.addEventListener('selectionchange', updateSelection);
    viewport.addEventListener('scroll', updateSelection);
    window.addEventListener('resize', updateSelection);
    return () => {
      document.removeEventListener('selectionchange', updateSelection);
      viewport.removeEventListener('scroll', updateSelection);
      window.removeEventListener('resize', updateSelection);
    };
  }, [findScope, onAsk, onCite, onNote, sessionId]);
  const tooLong = !!selectionAction && selectionAction.citation.text.length > CITATION_TEXT_MAX;
  const canAsk = !!onAsk && !tooLong;
  function takeSelection(use: (citation: Omit<Citation, 'id'>) => void) {
    if (selectionAction) use(selectionAction.citation);
    window.getSelection()?.removeAllRanges();
    setSelectionAction(undefined);
  }
  const needle = finding ? query.trim() : '';
  const streamingText = useSessionStore((s) => needle
    ? (transcript ? transcript.streaming : s.sessions[sessionId]?.streaming)?.text ?? ''
    : '');
  const historyMatches = useMemo(() => {
    if (!needle) return [];
    const found: { key?: string; foldKey?: string; occurrence: number }[] = [];
    history.forEach((row) => {
      if (row.kind !== 'message') return;
      const item = items?.[row.index];
      const text = item?.kind === 'assistant'
        ? item.blocks.slice(row.blockStart, row.blockEnd).map((block) => block.text).join('')
        : item?.kind === 'question' ? item.questions.flatMap(({ question, answers = [] }) => [question, ...answers]).join('\n')
        : item?.kind === 'user' ? findableText(item)
        : item?.kind === 'activity' ? planText(item)
        : item?.kind === 'tool' ? shownMessage(item) ?? shownPage(item)?.title ?? ''
        : item?.kind === 'notice' ? item.text : item?.kind === 'switch' ? switchLine(item, providers) : '';
      findText(text, needle).forEach((_, occurrence) => found.push({ key: row.key, foldKey: row.foldKey, occurrence }));
    });
    return found;
  }, [history, items, needle, providers]);
  const matches = useMemo(() => streamingText
    ? historyMatches.concat(findText(streamingText, needle).map((_, occurrence) => ({ occurrence })))
    : historyMatches, [historyMatches, needle, streamingText]);
  const currentMatch = Math.min(matchIndex, matches.length - 1);
  const match = matches[currentMatch];
  const matchKey = match?.key;
  const matchFold = match?.foldKey;
  const matchRow = matchKey ? conversation.findIndex((row) => row.key === matchKey) : match ? streamIndex : -1;
  const occurrence = match?.occurrence;
  useLayoutEffect(() => {
    if (matchFold) setOpen(matchFold, true);
    // The match can be in the part of a long message that is cut off.
    if (matchKey) setOpen(matchKey, true);
  }, [matchFold, matchKey, occurrence, query, setOpen]);
  useLayoutEffect(() => {
    if (matchRow < 0) return;
    readingAnchor.current = undefined;
    stick.current = false;
    v.scrollToIndex(matchRow, { align: 'center' });
  }, [matchRow, query, stick, v]);

  const previousSendCount = useRef(sendCount);
  // Follow new sends and structural changes. Live text growth is handled by measurement below.
  const transcriptStreamLength = transcript?.streaming?.text.length;
  const pinToLatest = useCallback(() => {
    const viewport = parentRef.current;
    if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight > 1) v.scrollToEnd();
  }, [v]);
  useLayoutEffect(() => {
    pinRef.current = () => { if (stick.current && projectId) pinToLatest(); };
  }, [pinToLatest, projectId, stick]);
  useEffect(() => {
    if (sendCount !== previousSendCount.current) {
      previousSendCount.current = sendCount;
      readingAnchor.current = undefined;
      followLatest();
    }
    if (!stick.current) return;
    if (projectId) pinToLatest();
    else v.scrollToIndex(total - 1, { align: 'end' });
  }, [sendCount, followLatest, total, transcriptStreamLength, pinToLatest, stick, v, projectId]);
  // Lazy content can change the geometry after the initial virtualizer estimates.
  useEffect(() => {
    const inner = innerRef.current;
    const el = parentRef.current;
    if (!inner || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current) {
        if (projectId) pinToLatest();
        else el.scrollTop = el.scrollHeight;
      } else {
        alignReadingAnchor();
      }
    });
    ro.observe(inner);
    ro.observe(el);
    return () => ro.disconnect();
  }, [alignReadingAnchor, pinToLatest, stick, projectId]);

  const rows = v.getVirtualItems();
  const matchMounted = rows.some((row) => row.index === matchRow);
  const matchedStreamText = matchRow === streamIndex ? streamingText : undefined;
  useLayoutEffect(() => {
    if (!matchMounted || occurrence === undefined || typeof Highlight === 'undefined' || !CSS.highlights) return;
    const viewport = parentRef.current;
    const row = innerRef.current?.querySelector<HTMLElement>(`[data-index="${matchRow}"]`);
    if (!row || !viewport || row.closest('[inert], [hidden]')) return;
    const range = renderedMatches(row, query.trim(), occurrence)[0];
    if (!range) return;
    reveal(range);
    const name = 'conversation-find';
    const highlight = CSS.highlights.get(name) ?? new Highlight();
    highlight.add(range);
    CSS.highlights.set(name, highlight);
    showRange(viewport, range);
    return () => { highlight.delete(range); };
  }, [items, matchMounted, matchRow, matchedStreamText, occurrence, query]);
  const citedRow = cited ? conversation.findIndex((row) => row.key === cited.rowKey) : -1;
  const citedMounted = rows.some((row) => row.index === citedRow);
  useLayoutEffect(() => {
    if (!cited || !citedMounted) return;
    const viewport = parentRef.current;
    const row = innerRef.current?.querySelector<HTMLElement>(`[data-index="${citedRow}"]`);
    // A reply cites the start of a long message, cut with an ellipsis.
    const range = row && typeof Highlight !== 'undefined' && CSS.highlights
      ? renderedMatches(row, cited.text.replace(/…$/u, ''), 0, { loose: true })[0] : undefined;
    if (!range || !viewport) {
      setCited(undefined);
      return;
    }
    reveal(range);
    const name = 'conversation-citation';
    const highlights = CSS.highlights;
    const highlight = new Highlight();
    highlight.add(range);
    highlights.set(name, highlight);
    showRange(viewport, range);
    const timer = window.setTimeout(() => setCited(undefined), 2000);
    return () => {
      window.clearTimeout(timer);
      if (highlights.get(name) === highlight) highlights.delete(name);
    };
  }, [cited, citedMounted, citedRow]);

  return (
    <MessageScroller ref={findScope} data-find-in-view="">
      {finding && (
        <div className="glass z-10 mx-6 shrink-0 rounded-3xl *:border-0">
          <FindBar input={findInput} label={t('Find in conversation')} query={query}
            status={matches.length ? t('{currentMatch} of {count} matches', { currentMatch: currentMatch + 1, count: matches.length }) : query.trim() ? t('No matches') : ''}
            canNavigate={matches.length > 0}
            onChange={(value) => { setQuery(value); setMatchIndex(0); }}
            onMove={(direction) => setMatchIndex((currentMatch + direction + matches.length) % matches.length)}
            onClose={() => { setFinding(false); parentRef.current?.focus({ preventScroll: true }); }} />
        </div>
      )}
      <MessageScrollerViewport
        ref={parentRef}
        besideDetails={besideDetails}
        aria-label={transcript ? t('Subagent conversation') : t('Conversation')}
        onWheel={releaseReadingAnchor}
        onPointerDown={releaseReadingAnchor}
        onKeyDown={releaseReadingAnchor}
        onScroll={(e) => {
          if (readingAnchor.current) restoreScroll(e.currentTarget);
          // Out of view only a change of its size scrolls it, which must not end that it follows the latest message.
          if (visible && previewScrollTop.current === null) updateScroll(e.currentTarget);
        }}
      >
        <SelectImage.Provider value={selectImage}>
          <div ref={contentRef} style={{ position: 'relative' }}>
            {rows.map((row) => {
              const entry = conversation[row.index];
              const previous = conversation[row.index - 1];
              const previousKind = previous?.kind === 'message' ? items?.[previous.index]?.kind : previous?.kind;
              const startsReply = previousKind === undefined || previousKind === 'user';
              const kind = entry?.kind === 'message' ? items?.[entry.index]?.kind : undefined;
              const animateIn = !reducedMotion && stick.current && appended && row.index >= previousCount
                && (kind === 'user' || (kind === 'assistant' && !lastConversation.hasStreamText) || (entry?.kind === 'message' && !!items && !!compactionStatus(items[entry.index])));
              return (
                <div
                  key={row.key}
                  data-index={row.index}
                  ref={v.measureElement}
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%' }}
                >
                  <motion.div
                    className={ROW_COLUMN}
                    initial={animateIn ? { opacity: 0.65, y: 4 } : !reducedMotion && entry?.foldKey && entry.foldKey === openedTurn.current ? { opacity: 0 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={interfaceTransition(reducedMotion)}
                  >
                    {entry?.kind === 'turn_summary' ? (
                      <TurnSummary end={entry.end} collapsible={entry.collapsible} open={disclosures.get(entry.key) ?? false}
                        onToggle={() => toggleTurn(entry.key)} />
                    ) : entry?.kind === 'worker' ? (
                      <WorkerActivity sessionId={sessionId} worker={entry.worker} phase={entry.phase} ts={entry.ts} />
                    ) : entry?.kind === 'activity' ? (
                      <ActivityGroup transcript={transcript} row={entry} sessionId={sessionId} startsReply={startsReply} working={working}
                        disclosures={disclosures} setOpen={setOpen}
                        onSelect={selectImage} openFile={openFile} />
                    ) : entry ? (
                      <Row transcript={transcript} sessionId={sessionId} index={entry.index} blockStart={entry.blockStart} blockEnd={entry.blockEnd}
                        turnStart={entry.turnStart} workDir={workDir} startsReply={startsReply} onSelect={selectImage} openFile={openFile} onEditMessage={onEditMessage} lockedSeq={lockedSeq}
                        rowKey={entry.key} agentName={agentName} onCite={transcript ? undefined : onCite} citable={!transcript && !!(onCite || onAsk || onNote)} onFileDiffOpen={preserveScrollOnFileOpen}
                        onJumpToCitation={transcript ? undefined : jumpFromCard}
                        onFork={transcript ? undefined : onFork} onAddToChat={transcript ? undefined : onAddToChat} onNote={transcript ? undefined : onNote} open={disclosures.get(entry.key)} setOpen={setOpen} />
                    ) : sending && row.index === count ? (
                      <Message>
                        <MessageContent>
                          <ItemView item={{ kind: 'user', key: String(row.key), source: sending.source ?? 'app', ts: 0,
                            text: sending.text, images: sending.attachments }}
                            sessionId={sessionId} onSelect={selectImage} openFile={openFile} onJumpToCitation={jumpFromCard} sending waits={'waits' in sending && !!sending.waits}
                            disclosure={{ open: disclosures.get(String(row.key)), onOpenChange: (next) => setOpen(String(row.key), next) }}
                            onCancel={onCancelSending && (() => void onCancelSending(sending.id))} />
                        </MessageContent>
                      </Message>
                    ) : (
                      <Message>
                        <MessageContent>
                          <StreamRow transcript={transcript} sessionId={sessionId} visible={visible} show={hasStream || working || !!starting} working={working} starting={starting} background={background} afterMessage={afterMessage} agentName={agentName} openFile={openFile}
                            animateReply={stick.current && !reducedMotion && lastConversation.sessionId === sessionId && !lastConversation.hasStreamText} />
                        </MessageContent>
                      </Message>
                    )}
                  </motion.div>
                </div>
              );
            })}
          </div>
        </SelectImage.Provider>
        <ImagePreview image={selection} onClose={closeImage} />
      </MessageScrollerViewport>
      {/* While the message box holds an answer, a passage can still go to a side chat or become a note. */}
      {(onCite || onAsk || onNote) && selectionAction && (
        <div role="group" aria-label={t('Selected passage')}
          className="glass absolute z-20 flex rounded-full"
          style={{ top: selectionAction.top, left: selectionAction.left }} onMouseDown={(event) => event.preventDefault()}>
          {(onCite || tooLong) && (
            <Button variant="ghost" size="sm" disabled={tooLong}
              onClick={() => takeSelection((citation) => onCite?.(citation, { comment: true }))}>
              <Quote aria-hidden="true" /> {tooLong ? t('Selection is too long to cite') : t('Cite')}
            </Button>
          )}
          {canAsk && (
            <Button variant="ghost" size="sm" onClick={() => takeSelection(onAsk)}>
              <MessagesSquare aria-hidden="true" /> {t('Side chat')}
            </Button>
          )}
          {onNote && (
            <Button variant="ghost" size="sm" onClick={() => takeSelection(({ text }) => onNote(text, selectionAction.message.innerText))}>
              <NotebookPen aria-hidden="true" /> {t('Note')}
            </Button>
          )}
        </div>
      )}
      {awayFromLatest && (
        <MessageScrollerButton onClick={() => {
          releaseReadingAnchor();
          followLatest();
          parentRef.current?.focus({ preventScroll: true });
          if (projectId) pinToLatest();
          else v.scrollToIndex(total - 1, { align: 'end' });
        }} />
      )}
    </MessageScroller>
  );
}

function TurnSummary({ end, collapsible, open, onToggle }: {
  end: Extract<Item, { kind: 'turn_end' }>;
  collapsible: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const status = end.interrupted ? t('Stopped') : end.failed ? t('Failed') : undefined;
  const failed = !end.interrupted && end.failed;
  if (!collapsible) {
    return <p className={cn('pt-3 text-sm', failed ? 'text-destructive' : 'text-muted-foreground')}>{status}</p>;
  }
  const duration = end.durationMs == null ? undefined : t('Worked for {round}', { round: formatElapsed(Math.round(end.durationMs / 1000)) });
  return (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className={cn('mt-3 inline-flex cursor-pointer items-center gap-1 rounded py-1 text-sm text-muted-foreground tabular-nums hover:text-foreground focus-visible:outline-offset-2',
        failed && 'text-destructive')}>
      {duration ?? t('Activity')}{status && ` · ${status.toLowerCase()}`}
      <ChevronRight aria-hidden="true" className={`size-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
    </button>
  );
}

const Row = memo(function Row({ transcript, sessionId, index, blockStart, blockEnd, turnStart, workDir, startsReply, onSelect, openFile, rowKey, open, setOpen, onEditMessage, lockedSeq, onFork, onAddToChat, onNote, onCite, citable, onJumpToCitation, agentName, onFileDiffOpen }: ItemPosition & {
  turnStart?: number;
  workDir?: string;
  transcript?: ConversationTranscript;
  sessionId: string;
  startsReply: boolean;
  rowKey: string;
  agentName: string;
  onCite?: CiteMessage;
  /** Whether a passage of the message can be taken somewhere. */
  citable: boolean;
  onJumpToCitation?: JumpToCitation;
  onFork?: (throughSeq: number) => Promise<void>;
  onAddToChat?: (text: string) => void;
  onNote?: (passage: string) => void;
  onEditMessage?: (text: string, seq: number) => void;
  lockedSeq: number;
  onFileDiffOpen: () => void;
  open?: boolean;
  setOpen: (key: string, open: boolean) => void;
  onSelect: (image: ImageSelection) => void;
  openFile: OpenFile;
}) {
  const item = useSessionStore((s) => (transcript ? transcript.items : s.sessions[sessionId]?.items)?.[index]);
  if (!item) return null;
  const seq = item.kind === 'user' || item.kind === 'assistant' ? item.seq : undefined;
  const fork = item.kind === 'assistant' && seq != null && onFork ? () => onFork(seq) : undefined;
  const shown = item.kind === 'tool' ? shownMessage(item) : undefined;
  const text = item.kind === 'user' ? item.text : item.kind === 'assistant'
    ? item.blocks.slice(blockStart, blockEnd).filter((block) => block.kind === 'text').map((block) => block.text).join('\n\n')
    : shown ?? '';
  const author = item.kind !== 'user' ? (item.kind === 'assistant' && item.engine ? ENGINE_LABEL[item.engine] : agentName) : item.source === 'worker' ? 'Herdsman' : t('You');
  const message = item.kind === 'user' ? readCitations(text) : undefined;
  const excerpt = !citable ? '' : quoteExcerpt(message && item.kind === 'user' ? withoutImageMarks(message.text, messageImages(item).length) : text) || (item.kind === 'user' && item.images.length
    ? attachmentCountLabel(item.images) : '');
  return (
    <>
      {startsReply && item.kind === 'assistant' ? <div className="pt-2" /> : null}
      <Message align={item.kind === 'user' ? 'end' : 'start'}>
        <MessageContent>
          {turnStart !== undefined && (
            <TurnChanges sessionId={sessionId} transcript={transcript} workDir={workDir} start={turnStart} end={index}
              disclosure={{ open, onOpenChange: (next) => setOpen(rowKey, next) }} onFileOpen={onFileDiffOpen} />
          )}
          <div className="contents" data-cite-row={excerpt ? rowKey : undefined} data-cite-author={excerpt ? author : undefined}>
            <ItemView item={item} sessionId={sessionId} blockStart={blockStart} blockEnd={blockEnd} onSelect={onSelect} openFile={openFile}
              onJumpToCitation={onJumpToCitation} disclosure={{ open, onOpenChange: (next) => setOpen(rowKey, next) }} />
          </div>
          {(item.kind === 'user' || item.kind === 'assistant' || shown !== undefined) && (
            <MessageActions text={message ? citationsPlainText(message.text, message.citations) : text} ts={item.ts} onEdit={item.kind === 'user' && item.source !== 'steer' && item.source !== 'worker' && text.trim() && seq != null && seq > lockedSeq && !transcript && onEditMessage
              ? () => onEditMessage(text, seq) : undefined} onFork={fork} onAddToChat={onAddToChat && item.kind !== 'user' && text.trim() ? () => onAddToChat(text.trim()) : undefined}
              onNote={onNote && item.kind !== 'user' && text.trim() ? () => onNote(text.trim()) : undefined}
              onReply={onCite && excerpt ? () => onCite({ source: rowKey, author, text: excerpt }, { comment: false }) : undefined} />
          )}
        </MessageContent>
      </Message>
    </>
  );
});

function MessageActions({ text, ts, onEdit, onFork, onReply, onAddToChat, onNote }: {
  text: string;
  ts: number;
  onEdit?: () => void;
  onFork?: () => Promise<void>;
  onReply?: () => void;
  onAddToChat?: () => void;
  onNote?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [forking, setForking] = useState(false);
  const sent = new Date(ts);
  const hasTimestamp = ts > 0 && Number.isFinite(sent.getTime());

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast(t('Could not copy message. Try again.'), 'error');
    }
  }

  return (
    <TooltipProvider delayDuration={300}>
      <MessageFooter className="-mt-1 gap-0.5 px-0 group-data-[align=start]/message:-ml-1.5">
        {text.trim() && <Tooltip content={copied ? t('Copied') : t('Copy message')}>
          <Button type="button" variant="muted" size="icon-sm" aria-label={copied ? t('Copied') : t('Copy message')} onClick={copy}>
            {copied ? <Check /> : <Copy />}
          </Button>
        </Tooltip>}
        {onReply && (
          <Tooltip content={t('Reply')}>
            <Button type="button" variant="muted" size="icon-sm" aria-label={t('Reply to message')} onClick={onReply}>
              <Reply />
            </Button>
          </Tooltip>
        )}
        {onNote && (
          <Tooltip content={t('Save as note')}>
            <Button type="button" variant="muted" size="icon-sm" aria-label={t('Save message as note')} onClick={onNote}>
              <NotebookPen />
            </Button>
          </Tooltip>
        )}
        {onAddToChat && (
          <Button type="button" variant="outline" size="xs" className="mx-1" onClick={onAddToChat}>
            <MessageSquarePlus aria-hidden="true" /> {t('Add to chat')}
          </Button>
        )}
        {onFork && (
          <Tooltip content={t('Fork conversation')}>
            <Button type="button" variant="muted" size="icon-sm" aria-label={t('Fork conversation')} disabled={forking} onClick={async () => {
              setForking(true);
              try {
                await onFork();
              } finally {
                setForking(false);
              }
            }}>
              <GitFork />
            </Button>
          </Tooltip>
        )}
        {onEdit && (
          <Tooltip content={t('Edit and resend')}>
            <Button type="button" variant="muted" size="icon-sm" aria-label={t('Edit message')} onClick={onEdit}>
              <Pencil />
            </Button>
          </Tooltip>
        )}
        {hasTimestamp && (
          <time className="pl-1 tabular-nums" dateTime={sent.toISOString()} title={sent.toLocaleString(language())}>
            {clockTime(ts)}
          </time>
        )}
      </MessageFooter>
    </TooltipProvider>
  );
}

function ActivityGroup({ transcript, row, sessionId, startsReply, working, disclosures, setOpen, onSelect, openFile }: {
  transcript?: ConversationTranscript;
  row: ActivityRow;
  sessionId: string;
  startsReply: boolean;
  working: boolean;
  disclosures: ReadonlyMap<string, boolean>;
  setOpen: (key: string, open: boolean) => void;
  onSelect: (image: ImageSelection) => void;
  openFile: OpenFile;
}) {
  const items = useSessionStore(useShallow((s) => row.steps.map(({ index }) => (transcript ? transcript.items : s.sessions[sessionId]?.items)?.[index])));
  const blocked = useSessionStore((s) => !transcript && s.sessions[sessionId]?.status === 'blocked');
  const waiting = useSessionStore(useShallow((s) => waitingCalls(working ? s.sessions[sessionId] : undefined)));
  const statuses = items.map((item) => item ? stepStatus(item, working && !blocked, row.closed, waiting) : 'unknown');
  const pictures = items.filter((item): item is Extract<Item, { kind: 'tool' }> => item?.kind === 'tool' && hasPictures(item));
  const disclosure = (key: string): Disclosure => ({ open: disclosures.get(key), onOpenChange: (open) => setOpen(key, open) });

  return (
    <Message className={startsReply ? 'pt-2' : undefined}>
      <MessageContent>
        <ActivityTrace row={row} statuses={statuses} disclosure={disclosure(row.key)}>
          {row.steps.map(({ key, blockStart, blockEnd }, index) => {
            const item = items[index];
            return item && (
              <li key={key} className="min-w-0">
                <ActivityStepView item={item} blockStart={blockStart} blockEnd={blockEnd} status={statuses[index]}
                  stepKey={`step:${key}`} open={disclosures.get(`step:${key}`)} setOpen={setOpen}
                  sessionId={sessionId} onSelect={onSelect} openFile={openFile} />
              </li>
            );
          })}
        </ActivityTrace>
        {pictures.length > 0 && (
          <div role="group" aria-label={t('Images the agent looked at')} className="flex flex-wrap items-start gap-2">
            {pictures.map((item) => <ToolImages key={item.key} sessionId={sessionId} item={item} />)}
          </div>
        )}
      </MessageContent>
    </Message>
  );
}

const ActivityStepView = memo(function ActivityStepView({ stepKey, open, setOpen, ...props }: Parameters<typeof ItemView>[0] & {
  stepKey: string;
  open?: boolean;
  setOpen: (key: string, open: boolean) => void;
}) {
  return <ItemView {...props} disclosure={{ open, onOpenChange: (next) => setOpen(stepKey, next) }} />;
});

function HcLaunchTrace({ sessionId, item }: {
  sessionId: string;
  item: Extract<Item, { kind: 'tool' }>;
}) {
  const { data: terminal } = useQuery({
    queryKey: ['hc-subagent-launch', sessionId, item.tool_use_id, !!item.result],
    queryFn: () => api.hcSubagentLaunch(sessionId, item.tool_use_id),
    retry: false,
    refetchInterval: (query) => query.state.data?.state === 'finished' || query.state.error ? false : 5000,
  });
  if (!terminal) return null;
  const status = hcSubagentStatus({ ...terminal, status: terminal.status?.state });
  return (
    <div className="border-t border-border px-3 py-1">
      <SubagentTrace sessionId={sessionId} terminal
        agent={{ kind: 'activity_status', key: item.key, ts: item.ts, label: terminal.name || terminal.title || terminal.address,
          agentId: terminal.address, status }} />
    </div>
  );
}

function SessionToolCard({ item, sessionId, openFile, disclosure, status }: {
  item: Extract<Item, { kind: 'tool' }>;
  disclosure?: Disclosure;
  status?: string;
  sessionId: string;
  openFile: OpenFile;
}) {
  const disconnected = useSessionStore((s) => {
    const session = s.sessions[sessionId];
    return !!(session?.closed || session?.error);
  });
  const command = item.input.command;
  const hcLaunch = item.tool === 'Bash' && !item.result?.is_error && typeof command === 'string' &&
    /^\s*["']?(?:[^\s"']*\/)?hc["']?\s+run\s+/.test(command) && /(?:^|\s)--bg(?:\s|$)/.test(command);
  return (
    <>
      <ToolCard item={item} sessionId={sessionId} disconnected={disconnected} openFile={openFile}
        ownOutput={isHcShell(item) && <HcOutput item={item} sessionId={sessionId} />} disclosure={disclosure} status={status} />
      {hcLaunch && <HcLaunchTrace sessionId={sessionId} item={item} />}
    </>
  );
}

function ItemView({ item, sessionId, onSelect, openFile, blockStart, blockEnd, disclosure, status, sending, waits, onCancel, onJumpToCitation }: {
  sending?: boolean;
  /** It is sent once Claude has compacted the conversation. */
  waits?: boolean;
  onCancel?: () => void;
  onJumpToCitation?: JumpToCitation;
  blockStart?: number;
  blockEnd?: number;
  disclosure?: Disclosure;
  status?: keyof typeof activityStatusLabel;
  item: Item;
  sessionId: string;
  onSelect: (image: ImageSelection) => void;
  openFile: OpenFile;
}) {
  const compaction = compactionStatus(item);
  if (compaction) return <CompactionLine status={status ?? compaction} />;
  switch (item.kind) {
    case 'user': {
      const { text, citations } = readCitations(item.text);
      const renderText = (text: string) => splitWebLinks(text).map((part, index) => index % 2
        ? <ConversationLink key={index} href={part}><span className="underline underline-offset-2">{part}</span></ConversationLink>
        : fileParts(part).map(({ text, path }, i) => path
          ? <FileLink sessionId={sessionId} key={`${index}-${i}`} {...fileReference(path)} open={openFile}>{text}</FileLink>
          : text));
      const images = messageImages(item);
      const body = splitImageMarks(text).map((part, index) => {
        if (index % 2 === 0) return <Fragment key={index}>{renderText(part)}</Fragment>;
        const image = images[Number(part) - 1];
        return image ? <span key={index} data-find-ignore className={IMAGE_NAME}>{image.name ?? t('Image {part}', { part })}</span> : imageMark(Number(part));
      });
      return (
        <Bubble align="end" className="items-end gap-2 pt-4">
          {item.images.length > 0 && (
            <div className="flex flex-wrap items-end justify-end gap-2">
              {item.images.map((image, index) => sending && !image.attachment_id ? (
                <Attachment key={index} size="xs" className="max-w-64">
                  <AttachmentMedia variant="icon"><FileIcon aria-hidden="true" /></AttachmentMedia>
                  <AttachmentContent><AttachmentTitle>{image.name}</AttachmentTitle></AttachmentContent>
                </Attachment>
              ) : (
                <HistoryAttachment
                  key={image.attachment_id ?? index}
                  sessionId={sessionId}
                  image={image}
                  label={t('Image {index}', { index: index + 1 })}
                  onSelect={onSelect}
                />
              ))}
            </div>
          )}
          <BubbleContent className={cn('text-content whitespace-pre-wrap', sending && (waits || item.source === 'steer') && 'bg-transparent text-muted-foreground ring-1 ring-muted-foreground/50 ring-inset')}>
            {item.source === 'hc_send' ? (
              <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
                <Terminal className="size-3" /> {t('via hc send')}
              </div>
            ) : item.source === 'worker' ? (
              <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
                <Bot className="size-3" /> {t('From Herdsman')}
              </div>
            ) : item.source === 'steer' ? (
              <div role={sending ? 'status' : undefined} className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
                {sending ? <span aria-hidden="true"><Spinner /></span> : <CornerDownRight aria-hidden="true" className="size-3" />}
                {sending ? t('Steering…') : t('Steered')}
              </div>
            ) : null}
            {citations.length > 0 && (
              <ul aria-label={t('Citations')} className={cn('flex flex-col gap-1.5', text && 'mb-2')}>
                {citations.map((citation) => (
                  <li key={citation.id} className="flex flex-col gap-0.5">
                    <CitationCard citation={citation} onJump={citation.source && onJumpToCitation
                      ? () => onJumpToCitation(citation.source!, citation.text) : undefined} />
                    {citation.comment && <span>{renderText(citation.comment)}</span>}
                  </li>
                ))}
              </ul>
            )}
            <Fold text={text} what={t('message')} disclosure={disclosure}>{body}</Fold>
          </BubbleContent>
          {sending && (
            // As high as the buttons that follow, so that nothing moves once the message has arrived.
            <div className="-mt-1 flex h-7 items-center gap-1.5 text-xs text-muted-foreground">
              {item.source !== 'steer' && (
                <span role="status" className="flex items-center gap-1.5">
                  {waits ? <><Clock aria-hidden="true" className="size-3" /> {t('Waits until Claude has compacted')}</>
                    : <><span aria-hidden="true"><Spinner /></span> {t('Sending…')}</>}
                </span>
              )}
              {onCancel && (
                <Button type="button" variant="muted" size="icon-sm" aria-label={t('Cancel message')} title={t('Cancel message')} onClick={onCancel}>
                  <X />
                </Button>
              )}
            </div>
          )}
        </Bubble>
      );
    }
    case 'assistant':
      return (
        <div className={cn('flex flex-col gap-4', !status && 'pt-2')}>
          {item.blocks.slice(blockStart, blockEnd).map((b, i) =>
            b.kind === 'thinking' ? (
              <Reasoning key={i} title={t('Thinking')} defaultOpen disclosure={disclosure} status={status}>
                <p className="whitespace-pre-wrap text-xs text-muted-foreground">{b.text}</p>
              </Reasoning>
            ) : (
              <Markdown sessionId={sessionId} key={i} text={b.text} openFile={openFile} />
            ),
          )}
        </div>
      );
    case 'activity': {
      const text = planText(item);
      if (item.activity === 'checklist') {
        if (!text && !item.steps?.length) return null;
        const count = item.steps?.length ? ` · ${item.steps.filter((step) => step.status === 'completed').length}/${item.steps.length}` : '';
        return (
          <Reasoning title={t('Plan progress{count}', { count })} disclosure={disclosure} status={count && status === 'unknown' ? undefined : status}>
            <section aria-label={t('Plan progress')} className="text-content">
              {text && <div className="mb-2"><Markdown sessionId={sessionId} text={text} openFile={openFile} /></div>}
              <ul className="flex flex-col gap-1">
                {item.steps?.map(({ step, status }, index) => (
                  <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span>{step}</span>
                    <span className="text-xs text-muted-foreground">
                      {status === 'completed' ? t('Done') : status === 'inProgress' ? t('In progress') : t('Pending')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </Reasoning>
        );
      }
      if (item.activity === 'plan') return <Plan sessionId={sessionId} text={text} openFile={openFile} disclosure={disclosure} />;
      return (
        <Reasoning title={t('Thinking')} defaultOpen disclosure={disclosure} status={status}>
          <Markdown sessionId={sessionId} text={text} openFile={openFile} />
        </Reasoning>
      );
    }
    case 'activity_status': {
      if (item.subagent || item.agentId) return <SubagentTrace sessionId={sessionId} agent={item} />;
      const Icon = item.background ? SquareTerminal : Activity;
      const heading = (
        <>
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn('min-w-0 flex-1 break-words font-semibold', item.background && 'line-clamp-2')}>{item.background ? commandTitle(item.label) : item.label}</span>{' '}
          <AgentStatus status={status ?? item.status}>
            {item.background && t('Background · ')}{t(activityStatusLabel[status ?? item.status])}
          </AgentStatus>
          <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0 text-muted-foreground group-open/status:rotate-180', !item.detail && 'invisible')} />
        </>
      );
      return (
        <div>
          {item.detail ? (
            <details className="group/status hs-opens" open={disclosure?.open}>
              <summary className="flex min-h-9.5 cursor-pointer list-none items-center gap-2 px-3 py-1.5 hover:bg-accent/50"
                onClick={disclosure && ((event) => {
                  event.preventDefault();
                  disclosure.onOpenChange(!disclosure.open);
                })}>
                {heading}
              </summary>
              <p className="whitespace-pre-wrap break-words px-3 pb-2 text-xs text-muted-foreground">{item.detail}</p>
            </details>
          ) : (
            <p className="flex min-h-9.5 items-center gap-2 px-3 py-1.5">{heading}</p>
          )}
        </div>
      );
    }
    case 'tool': {
      const message = shownMessage(item);
      if (message !== undefined) return <div className="pt-2"><Markdown sessionId={sessionId} text={message} openFile={openFile} /></div>;
      const page = shownPage(item);
      if (page) return <AgentPage {...page} />;
      return (
        <SessionToolCard item={item} sessionId={sessionId} openFile={openFile} disclosure={disclosure}
          status={status === 'unknown' || status === 'running' || status === 'blocked' ? activityStatusLabel[status] : undefined} />
      );
    }
    case 'question': {
      const unanswered = item.decision === 'allow' ? t('The answer is hidden') : item.decision === 'deny' ? t('Skipped') : t('Not answered');
      return (
        <div className="pt-2">
          <div className="flex gap-2 rounded-2xl bg-card px-4 py-3">
            <MessageCircleQuestionMark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <dl className="flex min-w-0 flex-1 flex-col gap-2 text-content">
              {item.questions.map(({ question, answers }, index) => (
                <div key={index}>
                  <dt className="text-muted-foreground [&_p]:whitespace-pre-line"><Markdown sessionId={sessionId} text={question} openFile={openFile} /></dt>
                  <dd className={cn('whitespace-pre-wrap wrap-anywhere', answers ? 'font-medium' : 'text-muted-foreground italic')}>{answers?.join('\n') ?? unanswered}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      );
    }
    case 'permission_boundary':
    case 'turn_end':
      return null;
    case 'notice':
      return <Notice tone={item.tone}>{item.text}</Notice>;
    case 'switch':
      return <SwitchNotice item={item} />;
  }
}

function Plan({ sessionId, text, openFile, disclosure }: { sessionId: string; text: string; openFile: OpenFile; disclosure?: Disclosure }) {
  // Until the user decides, the request shows the plan.
  const asked = useSessionStore((s) => s.sessions[sessionId]?.pending.some(({ tool, input }) => tool === 'ExitPlanMode' && input.plan === text));
  if (asked) return null;
  return (
    <section aria-label={t('Plan')} className="mt-2 rounded-2xl bg-card px-4 py-3">
      <div data-find-ignore="" className="flex items-center gap-2 text-sm font-semibold">
        <ListTodo aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1">{t('Plan')}</span>
        <CopyButton what={t('plan')} copy={() => navigator.clipboard.writeText(text)} />
      </div>
      <Fold text={text} what={t('plan')} disclosure={disclosure}><Markdown sessionId={sessionId} text={text} openFile={openFile} /></Fold>
    </section>
  );
}

/** A line across the conversation, below which the agent only knows the summary of what is above. */
function CompactionLine({ status }: { status: ActivityStatus }) {
  const label = { running: t('Compacting context…'), completed: t('Context compaction'), failed: t('Context compaction failed') }[status as string] ?? t('Context compaction stopped');
  return (
    <div className="flex items-center gap-3 pt-4 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-muted-foreground/40 after:h-px after:flex-1 after:bg-muted-foreground/40">
      <span role="status" className="flex items-center gap-2">
        {status === 'running' ? <span aria-hidden="true"><Spinner className="size-3.5" /></span> : <Minimize2 aria-hidden="true" className="size-3.5" />}
        {label}
      </span>
    </div>
  );
}

function SwitchNotice({ item }: { item: Extract<Item, { kind: 'switch' }> }) {
  return <Notice tone="info">{switchLine(item, useProviderStore((s) => s.providers))}</Notice>;
}

function Notice({ tone, children }: { tone: Extract<Item, { kind: 'notice' }>['tone']; children: string }) {
  const { Icon, style } = {
    info: { Icon: Info, style: 'bg-card' },
    warning: { Icon: TriangleAlert, style: 'bg-card [&>svg]:text-warn-icon' },
    error: { Icon: AlertCircle, style: 'bg-failed/15 [&>svg]:text-st-error' },
  }[tone];
  return (
    <div className="pt-4">
      <div
        role={tone === 'error' ? 'alert' : 'status'}
        className={`flex items-start gap-2 rounded-2xl px-4 py-2 text-xs ${style}`}
      >
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="whitespace-pre-wrap break-words">{children}</span>
      </div>
    </div>
  );
}

function WorkingDetails({ startedAt, workedMs, outputTokens }: { startedAt: number | null; workedMs: number; outputTokens?: number }) {
  const elapsed = useElapsed(startedAt, workedMs);
  const tokens = outputTokens == null ? '' : t(' · ↓ {outputTokens} tokens', { outputTokens: outputTokens.toLocaleString() });
  return ` (${formatElapsed(elapsed)}${tokens})`;
}

/** Fades in, but not when it takes over from the chat of the first message, where it shows already. */
function StatusLine({ starting, children }: { starting: boolean; children: ReactNode }) {
  const [fades] = useState(!starting);
  return (
    <div role={starting ? 'status' : undefined} className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 font-sans text-sm tabular-nums text-muted-foreground', fades && 'appear')}>
      {children}
    </div>
  );
}

function StreamRow({ transcript, sessionId, visible, show, working, starting, background, afterMessage, agentName, openFile, animateReply }: {
  sessionId: string;
  visible: boolean;
  transcript?: ConversationTranscript;
  show: boolean;
  working: boolean;
  starting?: Starting;
  background?: (idle: boolean) => ReactNode;
  afterMessage: boolean;
  agentName: string;
  openFile: OpenFile;
  animateReply: boolean;
}) {
  // Hidden tabs stay mounted: hold the text already shown instead of parsing Markdown nobody sees.
  const shown = useRef<string>();
  const text = useSessionStore((s) => {
    const live = (transcript ? transcript.streaming : s.sessions[sessionId]?.streaming)?.text;
    return visible || !live ? live : shown.current || live;
  });
  useLayoutEffect(() => { shown.current = text; });
  const startedAt = useSessionStore((s) => transcript ? undefined : s.sessions[sessionId]?.turnStartedAt);
  const workedMs = useSessionStore((s) => transcript ? undefined : s.sessions[sessionId]?.turnWorkedMs);
  const blocked = useSessionStore((s) => !transcript && s.sessions[sessionId]?.status === 'blocked');
  const waiting = useSessionStore((s) => !transcript && !!s.sessions[sessionId]?.waiting);
  const outputTokens = useSessionStore((s) => transcript ? undefined : s.sessions[sessionId]?.turnOutputTokens);
  // The list folds away once the agent works, with its last step done.
  const steps = useRef(starting?.steps);
  if (starting) steps.current = starting.steps;
  if (!show) return <div className="pb-6">{background?.(true)}</div>;
  return (
    <div className="pb-6">
      {afterMessage ? <div className="pt-2" /> : null}
      <div className="pt-2">
        {text && (
          <motion.div
            initial={animateReply ? { opacity: 0.65 } : false}
            animate={{ opacity: 1 }}
            transition={interfaceTransition(!animateReply)}
          >
            <Markdown sessionId={sessionId} text={text} streaming openFile={openFile} />
            <span className="hs-caret text-foreground" aria-label={t('{agentName} is replying', { agentName })} />
          </motion.div>
        )}
        {(working || starting) && (
          <StatusLine starting={!!starting}>
            <StatusDot status={blocked ? 'blocked' : waiting ? 'waiting' : 'working'} label="" className="size-5" />
            <span key={`${blocked} ${waiting}`} className={blocked || waiting ? 'appear' : undefined}>
              {blocked ? t('Waiting for input') : waiting ? t('Waiting') : working ? t('Working') : starting?.label}
              {working && (startedAt != null || workedMs != null) && (
                <WorkingDetails key={`${sessionId}:${startedAt}`} startedAt={startedAt ?? null} workedMs={workedMs ?? 0} outputTokens={outputTokens} />
              )}
            </span>
            {background?.(false)}
          </StatusLine>
        )}
        {steps.current?.worktree && (
          <div className="hs-opens" data-open={!!starting || undefined}>
            <Kept open={!!starting}>
              <div className="pt-3 pl-6">
                <StartSteps steps={starting?.steps ?? { ...steps.current, agent: { state: 'done', detail: '' } }} />
              </div>
            </Kept>
          </div>
        )}
      </div>
    </div>
  );
}

export function HistoryAttachment({ sessionId, image, label, onSelect }: {
  sessionId: string;
  image: ChatAttachment;
  label: string;
  onSelect: (image: ImageSelection) => void;
}) {
  if (image.kind === 'file') return <HistoryFile sessionId={sessionId} file={image} />;
  return <HistoryImage sessionId={sessionId} image={image} label={image.name ?? label} onSelect={onSelect} />;
}

function HistoryFile({ sessionId, file }: { sessionId: string; file: ChatAttachment }) {
  const id = file.attachment_id;
  const availability = useQuery({
    queryKey: ['session-attachment-available', sessionId, id],
    queryFn: id ? () => api.sessionAttachmentAvailable(sessionId, id) : skipToken,
    retry: false,
  });
  const unavailable = !id || availability.isError || availability.data === false;
  return (
    <Attachment size="xs" state={unavailable ? 'error' : 'done'} className="max-w-64">
      <AttachmentMedia variant="icon"><FileIcon aria-hidden="true" /></AttachmentMedia>
      <AttachmentContent>
        <AttachmentTitle>{file.name}</AttachmentTitle>
        {unavailable && <AttachmentDescription>{t('File unavailable')}</AttachmentDescription>}
      </AttachmentContent>
    </Attachment>
  );
}

export function HistoryImage({ sessionId, image, label, onSelect }: {
  sessionId: string;
  image: ChatAttachment;
  label: string;
  onSelect: (image: ImageSelection) => void;
}) {
  const { attachment_id: id, media_type: mediaType } = image;
  const supported = /^image\/[a-z0-9][a-z0-9.+-]*$/i.test(mediaType);
  const query = useQuery({
    queryKey: ['session-image', sessionId, id],
    queryFn: id && supported ? () => api.sessionImage(sessionId, id) : skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  if (!id || !supported || query.isError) return <UnavailableImage label={label} />;
  if (query.isPending) return <span role="status" className="text-xs text-muted-foreground">{t('Loading {label}…', { label })}</span>;
  if (!query.data) return <UnavailableImage label={label} />;
  return (
    <div className="flex max-w-32 flex-col items-start gap-1">
      <ImageThumbnail src={`data:${mediaType};base64,${query.data}`} label={label} className="size-16" onSelect={onSelect} />
      {image.name && <span className="max-w-full truncate text-xs text-muted-foreground">{image.name}</span>}
    </div>
  );
}

// Confirmation composition adapted from shadcn/ui AI Elements (MIT).
import { usePathLabel } from '@/lib/homePath';
// Allow/Deny card: diff for Edit/Write, the full command for Bash. Never expires on its own.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errMsg } from '@/lib/api';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { cn } from '@/lib/utils';
import type { PermissionReq } from '@/stores/useSessionStore';
import { ItemActions, ItemContent, ItemTitle } from '@/components/ui/item';
import { Button, Kbd } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { TruncatedText } from '@/components/ui/truncated-text';
import { HighlightedCode } from '@/components/conversation/CodeTokens';
import { CopyButton } from '@/components/conversation/CopyButton';
import { Diff } from '@/components/conversation/Diff';
import { readTool, ToolFields } from '@/components/conversation/ToolFields';
import { Markdown } from '@/components/conversation/Markdown';
import { toolDiff } from '@/components/conversation/lineDiff';
import { COLUMN } from '@/components/conversation/MessageList';
import { waitingGlass } from './QuestionPanel';
import { useComposerFocusOnClose } from './useComposerFocusOnClose';
import { t } from '@/lib/i18n';

function askTitle(agent: string, tool: string, name: string) {
  if (tool === 'Edit' || tool === 'MultiEdit') return t('{agent} wants to edit a file', { agent });
  if (tool === 'Write') return t('{agent} wants to write a file', { agent });
  if (tool === 'Bash') return t('{agent} wants to run a command', { agent });
  if (tool === 'WebFetch' || tool === 'WebSearch') return t('{agent} wants to access the web', { agent });
  if (tool === 'ExitPlanMode') return t('{agent} proposes a plan', { agent });
  return t('{agent} wants to use {name}', { agent, name });
}

/** A card takes no key before this (ms), so that a press that was meant for the one before cannot allow what nobody has read. */
const UNREAD_MS = 500;

export function PermissionCard({ sessionId, req, agentName = t('Agent'), focusSessionId = sessionId, keys = false }: {
  sessionId: string;
  req: PermissionReq;
  agentName?: string;
  /** Whose message box gets the focus when the card closes. */
  focusSessionId?: string;
  /** The keys for Allow and Deny are for this card. */
  keys?: boolean;
}) {
  const bindings = useShortcutBindings();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!keys) return;
    const timer = setTimeout(() => setReady(true), UNREAD_MS);
    return () => {
      clearTimeout(timer);
      setReady(false);
    };
  }, [keys]);
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null);
  const deciding = useRef(false);
  const cardRef = useComposerFocusOnClose<HTMLDivElement>(focusSessionId);
  const end = useRef<HTMLDivElement>(null);
  /** The card is longer than its pane, so its buttons lie over the text. */
  const [cut, setCut] = useState(false);
  useEffect(() => {
    if (!end.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setCut(!entry.isIntersecting));
    observer.observe(end.current);
    return () => observer.disconnect();
  }, []);
  const diff = useMemo(() => toolDiff(req.tool, req.input), [req.tool, req.input]);
  const call = readTool(req.tool, req.input);
  const command = typeof req.input.command === 'string' ? req.input.command : null;
  const plan = req.tool === 'ExitPlanMode' && typeof req.input.plan === 'string' ? req.input.plan : null;
  const pathLabel = usePathLabel();
  const where = pathLabel(diff?.file || req.cwd || '');

  async function decide(decision: 'allow' | 'deny') {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(decision);
    try {
      await api.sessionPermission(sessionId, req.id, decision);
    } catch (e) {
      toast(errMsg(e), 'error');
      deciding.current = false;
      setBusy(null);
    }
  }

  function answer(decision: 'allow' | 'deny', label: string) {
    const binding = keys && !busy ? effectiveShortcut(decision, bindings) : '';
    return (
      <Button variant={decision === 'deny' ? 'outline' : undefined} onClick={() => decide(decision)} disabled={!!busy}
        data-decision={ready ? decision : undefined} aria-keyshortcuts={ready && binding ? shortcutLabel(binding, true) : undefined}>
        {label}
        {/* Holds its place from the start, so that no button moves under the pointer. */}
        {binding && <Kbd aria-hidden="true" className={cn('text-current', decision === 'allow' && 'bg-primary', !ready && 'invisible')}>{shortcutLabel(binding)}</Kbd>}
      </Button>
    );
  }

  return (
    // Keeps a card that fills the pane off the header line. A low window needs that room for the text of the request.
    <div ref={cardRef} className={`${COLUMN} pb-3 appear [@media(min-height:30rem)]:first:pt-2`} role="alertdialog" aria-label={askTitle(agentName, req.tool, call.name)}>
      {/* Clip, not hidden: hidden would make this the scroll box of the sticky buttons. */}
      <div data-slot="confirmation" className={cn(waitingGlass, 'after:inset-ring after:inset-ring-attention/45 flex flex-col gap-2 overflow-clip rounded-3xl pt-3 [@media(max-height:30rem)]:gap-1 [@media(max-height:30rem)]:pt-1.5')}>
        <div className="flex gap-2 px-4">
          <StatusDot status="blocked" label="" className="size-6" />
          <ItemContent className="min-w-0 gap-0">
            <ItemTitle className="line-clamp-none block max-w-full text-base font-semibold break-words">{askTitle(agentName, req.tool, call.name)}</ItemTitle>
            {where && <TruncatedText className="truncate font-mono text-xs text-muted-foreground">{where}</TruncatedText>}
          </ItemContent>
        </div>
        {/* Above a long command, which would push it out of view. */}
        {req.reason && <p className="px-4 text-sm wrap-anywhere text-muted-foreground">{t('Reason: {reason}', { reason: req.reason })}</p>}
        {diff ? (
          <div className="mx-3 overflow-hidden rounded-xl">
            <Diff file={diff.file} lines={diff.lines} maxHeight={280} bare />
          </div>
        ) : command ? (
          <>
            <pre className="m-0 mx-3 rounded-xl bg-term-bg px-3 py-2 font-mono text-content-code leading-[1.7] whitespace-pre-wrap wrap-anywhere text-term-fg first-letter:text-term-fg/80">$ <HighlightedCode code={command} lang="bash" /></pre>
            {typeof req.input.description === 'string' ? <p className="px-4 text-sm text-muted-foreground">{req.input.description}</p> : null}
          </>
        ) : plan ? <div className="px-4"><Markdown text={plan} /></div> : (
          <div className="mx-3 rounded-xl bg-code empty:hidden"><ToolFields values={call.input} /></div>
        )}
        {/* Keeps the answer in reach when a low window makes a worker's card scroll. At 0, rounding leaves a line of the command below it. */}
        <ItemActions className={cn('sticky -bottom-px flex-wrap px-3 pt-1 pb-3 [@media(max-height:30rem)]:pb-1.5', cut && 'pt-3 backdrop-blur-xl')}>
          {answer('allow', plan ? t('Approve plan') : busy === 'allow' ? t('Allowing…') : t('Allow'))}
          {answer('deny', plan ? t('Keep planning') : busy === 'deny' ? t('Denying…') : t('Deny'))}
          {plan && <CopyButton what={t('plan')} className="ml-auto h-9" copy={() => navigator.clipboard.writeText(plan)} />}
        </ItemActions>
      </div>
      <div ref={end} />
    </div>
  );
}

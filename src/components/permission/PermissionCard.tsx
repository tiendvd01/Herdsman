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
import { EarTag } from '@/components/ui/ear-tag';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { CopyButton } from '@/components/conversation/CopyButton';
import { Diff } from '@/components/conversation/Diff';
import { readTool, ToolFields } from '@/components/conversation/ToolFields';
import { Markdown } from '@/components/conversation/Markdown';
import { toolDiff } from '@/components/conversation/lineDiff';
import { COLUMN } from '@/components/conversation/MessageList';
import { useComposerFocusOnClose } from './useComposerFocusOnClose';

function askTitle(agent: string, tool: string, name: string) {
  if (tool === 'Edit' || tool === 'MultiEdit') return `${agent} wants to edit a file`;
  if (tool === 'Write') return `${agent} wants to write a file`;
  if (tool === 'Bash') return `${agent} wants to run a command`;
  if (tool === 'WebFetch' || tool === 'WebSearch') return `${agent} wants to access the web`;
  if (tool === 'ExitPlanMode') return `${agent} proposes a plan`;
  return `${agent} wants to use ${name}`;
}

/** A card takes no key before this (ms), so that a press that was meant for the one before cannot allow what nobody has read. */
const UNREAD_MS = 500;

export function PermissionCard({ sessionId, req, agentName = 'Agent', focusSessionId = sessionId, keys = false }: {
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
        {binding && <Kbd aria-hidden="true" className={cn(decision === 'allow' && 'bg-primary-foreground/15 text-primary-foreground', !ready && 'invisible')}>{shortcutLabel(binding)}</Kbd>}
      </Button>
    );
  }

  return (
    // Keeps a card that fills the pane off the header line. A low window needs that room for the text of the request.
    <div ref={cardRef} className={`${COLUMN} pb-3 appear [@media(min-height:30rem)]:first:pt-2`} role="alertdialog" aria-label={askTitle(agentName, req.tool, call.name)}>
      {/* Clip, not hidden: hidden would make this the scroll box of the sticky buttons. */}
      <div data-slot="confirmation" className="overflow-clip rounded-lg border-[1.5px] border-edge bg-background shadow-sm">
        <ItemContent className="flex-row flex-wrap items-center gap-x-2 gap-y-1 border-b-[1.5px] border-edge bg-attention px-3 py-1.5 text-attention-foreground [--edge:var(--attention-foreground)] [--ground:var(--attention)]">
          <ItemTitle className="line-clamp-none flex min-w-0 flex-auto text-base font-semibold">
            <StatusDot status="blocked" label="" className="size-6" />
            <span className="min-w-0 break-words">{askTitle(agentName, req.tool, call.name)}</span>
          </ItemTitle>
          {/* A long path takes its own line under the title, so that the name of the file stays in view. */}
          {where && <EarTag className="ml-8">{where}</EarTag>}
        </ItemContent>
        {/* Above a long command, which would push it out of view. */}
        {req.reason && <p className="border-b border-border px-3 py-2 text-sm wrap-anywhere text-muted-foreground">Reason: {req.reason}</p>}
        {diff ? (
          <div className="[--code:var(--background)]">
            <Diff file={diff.file} lines={diff.lines} maxHeight={280} bare />
          </div>
        ) : command ? (
          <div className="flex flex-col gap-1.5 p-3 [@media(max-height:30rem)]:py-1.5">
            <pre className="m-0 rounded-md border border-border bg-term-bg px-3 py-2 font-mono text-content-code leading-[1.7] whitespace-pre-wrap wrap-anywhere text-term-fg first-letter:text-term-fg/80">$ {command}</pre>
            {typeof req.input.description === 'string' ? <p className="text-sm text-muted-foreground">{req.input.description}</p> : null}
          </div>
        ) : plan ? <div className="px-4 py-3"><Markdown text={plan} /></div> : (
          <ToolFields values={call.input} />
        )}
        {/* Keeps the answer in reach when a low window makes a worker's card scroll. At 0, rounding leaves a line of the command below it. */}
        <ItemActions className="sticky -bottom-px flex-wrap border-t border-border bg-background p-3 [@media(max-height:30rem)]:py-1.5">
          {answer('allow', plan ? 'Approve plan' : busy === 'allow' ? 'Allowing…' : 'Allow')}
          {answer('deny', plan ? 'Keep planning' : busy === 'deny' ? 'Denying…' : 'Deny')}
          {plan && <CopyButton what="plan" className="ml-auto h-9" copy={() => navigator.clipboard.writeText(plan)} />}
        </ItemActions>
      </div>
    </div>
  );
}

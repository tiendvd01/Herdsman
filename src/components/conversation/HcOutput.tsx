import { useLayoutEffect, useRef } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { plainText } from '@/lib/ansi';
import { api } from '@/lib/api';
import type { HcShellItem } from '@/lib/hcShell';
import { useSessionStore } from '@/stores/useSessionStore';
import { t } from '@/lib/i18n';

/** What the terminal of an `hc` command shows, in the card of the command. */
export function HcOutput({ item, sessionId }: { item: HcShellItem; sessionId: string }) {
  const pre = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  const sessionClosed = useSessionStore((s) => !!(s.sessions[sessionId]?.closed || s.sessions[sessionId]?.error));
  const permission = item.shell?.permission;
  const finished = !!item.result || sessionClosed;
  const { data: target, isError: targetError } = useQuery({
    queryKey: ['hc-output-target', sessionId, item.key, finished, permission],
    queryFn: permission ? skipToken : () => api.hcOutputTarget(sessionId, item.tool_use_id),
    refetchInterval: (query) => !permission && !finished && !query.state.data ? 1000 : false,
    retry: false,
  });
  const { data, error } = useQuery({
    queryKey: ['hc-output', sessionId, item.key, target],
    queryFn: target && !permission ? () => api.hcOutputRead(sessionId, item.tool_use_id, target) : skipToken,
    refetchInterval: (query) => query.state.data?.terminal.state === 'live' || (!finished && !query.state.data) ? 750 : false,
    retry: false,
  });
  const recorded = item.shell?.background
    ? item.shell.output || item.result?.content
    : item.result?.content || item.shell?.output;
  const captured = !permission && !data?.text ? recorded : undefined;
  const text = plainText(data?.text || captured || '');
  useLayoutEffect(() => {
    if (follow.current && pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [text]);

  const terminal = data?.terminal;
  const status = permission === 'waiting' ? 'Awaiting approval'
    : permission === 'denied' || permission === 'cancelled' ? 'Command did not run'
    : error && data ? 'Connection lost'
    : terminal?.state === 'live' ? 'Running'
    : terminal?.exit_code === 0 ? 'Succeeded'
    : terminal?.exit_code != null ? 'Failed (exit {code})'
    : terminal ? 'Ended'
    : item.result ? (item.result.is_error ? 'Failed' : 'Succeeded')
    : finished ? 'Status unknown' : 'Running';
  const statusText = t(status, { code: terminal?.exit_code ?? '' });
  const placeholder = permission ? statusText
    : (targetError || error) && finished ? t('Terminal output unavailable.')
    : finished && !target ? t('No output recorded.')
    : terminal && terminal.state !== 'live' ? t('No terminal output.') : t('Waiting for output…');

  return (
    <div className="border-t border-border">
      {terminal && (
        // The card says how the command went, this how the program in the terminal did.
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{terminal.name || terminal.address}</span>
          <Badge role="status" variant={status.startsWith('Failed') ? 'danger' : status === 'Succeeded' ? 'success' : status === 'Running' ? 'info' : 'outline'}>{statusText}</Badge>
        </div>
      )}
      {data && !data.complete && <p className="px-3 pb-1.5 text-xs text-muted-foreground">{t('Only part of the terminal output is available.')}</p>}
      {captured && item.shell?.truncated && <p className="px-3 py-1.5 text-xs text-muted-foreground">{t('Earlier output omitted.')}</p>}
      <pre
        ref={pre}
        tabIndex={0}
        aria-label={t('Terminal output')}
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="m-0 max-h-64 overflow-auto px-3 py-2 font-mono text-content-code leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-term-fg"
      >
        {text || placeholder}
      </pre>
    </div>
  );
}

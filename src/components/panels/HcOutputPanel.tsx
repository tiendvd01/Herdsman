import { useLayoutEffect, useRef } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { isHcShell, type HcShellItem } from '@/lib/hcShell';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g;

export function HcOutputPanel({ sessionId }: { sessionId: string }) {
  const items = useSessionStore((s) => s.sessions[sessionId]?.items);
  const selection = useUiStore((s) => s.agentOutput);
  const commands = items?.filter(isHcShell) ?? [];
  const selected = (selection?.sessionId === sessionId && commands.find((item) => item.key === selection.toolKey)) ||
    commands[commands.length - 1];
  if (!selected) return null;

  return (
    <section aria-label="Shell output" className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
      <h3 className="font-display text-[15px] font-extrabold">Shell output</h3>
      <Select value={selected.key} onValueChange={(key) => useUiStore.getState().showAgentOutput(sessionId, key)}>
        <SelectTrigger aria-label="Shell command" className="w-full min-w-0">
          <span className="min-w-0 truncate text-left font-mono text-xs"><SelectValue /></span>
        </SelectTrigger>
        <SelectContent className="w-[var(--radix-select-trigger-width)]">
          <SelectGroup>
            {commands.map((item) => (
              <SelectItem key={item.key} value={item.key}>
                <span className="block truncate font-mono text-xs" title={item.input.command}>{item.input.command}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <HcOutput key={selected.key} item={selected} sessionId={sessionId} />
    </section>
  );
}

function HcOutput({ item, sessionId }: { item: HcShellItem; sessionId: string }) {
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
  const text = (data?.text || captured)?.replace(ANSI, '');
  useLayoutEffect(() => {
    if (follow.current && pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [text]);

  const terminal = data?.terminal;
  const status = permission === 'waiting' ? 'Awaiting approval'
    : permission === 'denied' || permission === 'cancelled' ? 'Command did not run'
    : error && data ? 'Connection lost'
    : terminal?.state === 'live' ? 'Running'
    : terminal?.exit_code === 0 ? 'Succeeded'
    : terminal?.exit_code != null ? `Failed (exit ${terminal.exit_code})`
    : terminal ? 'Ended'
    : item.result ? (item.result.is_error ? 'Failed' : 'Succeeded')
    : finished ? 'Status unknown' : 'Running';
  const placeholder = permission ? status
    : (targetError || error) && finished ? 'Terminal output unavailable.'
    : finished && !target ? 'No output recorded.'
    : terminal && terminal.state !== 'live' ? 'No terminal output.' : 'Waiting for output…';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {terminal && <span className="min-w-0 truncate">{terminal.name || terminal.address}</span>}
        <Badge role="status" variant={permission === 'waiting' ? 'warn' : status.startsWith('Failed') ? 'danger' : status === 'Succeeded' ? 'success' : status === 'Running' ? 'info' : 'outline'}>{status}</Badge>
      </div>
      {data && !data.complete && <p className="text-xs text-muted-foreground">Only part of the terminal output is available.</p>}
      {captured && item.shell?.truncated && <p className="text-xs text-muted-foreground">Earlier output omitted.</p>}
      <pre
        ref={pre}
        tabIndex={0}
        aria-label="Terminal output"
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="m-0 min-h-24 max-h-[55vh] overflow-auto rounded-md border border-border bg-term-bg p-3 font-mono text-content-code leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-term-fg"
      >
        {text || placeholder}
      </pre>
    </>
  );
}

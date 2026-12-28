import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errMsg } from '@/lib/api';
import { MessageList, type ConversationTranscript } from '@/components/conversation/MessageList';
import { transcriptFromEvents, useSessionStore, type Item } from '@/stores/useSessionStore';
import { t } from '@/lib/i18n';

function messageId({ key }: Item) {
  return key.slice(key.indexOf('#') + 1);
}

export function SubagentDetail({ sessionId, target, toolUseId, terminal, codex, running, prompt, detail }: {
  sessionId: string;
  target?: string;
  toolUseId?: string;
  terminal?: boolean;
  codex?: boolean;
  running: boolean;
  prompt?: string;
  detail?: string;
}) {
  const [draft, setDraft] = useState('');
  const childKey = codex && target ? `codex:${target}` : toolUseId;
  const child = useSessionStore((s) => childKey ? s.sessions[sessionId]?.subagents?.[childKey] : undefined);
  const toolInput = useSessionStore((s) => {
    const session = s.sessions[sessionId];
    const index = toolUseId ? session?.toolIndex[toolUseId] : undefined;
    const item = index == null ? undefined : session?.items[index];
    return item?.kind === 'tool' ? item.input : undefined;
  });
  const task = prompt ?? (typeof toolInput?.prompt === 'string' ? toolInput.prompt : undefined);
  const disconnected = useSessionStore((s) => !!(s.sessions[sessionId]?.closed || s.sessions[sessionId]?.error));
  const remoteOutput = terminal || codex;
  const output = useQuery({
    queryKey: ['subagent-output', sessionId, target],
    queryFn: async () => terminal ? { text: await api.terminalRead(target!, 500), events: undefined } : api.subagentOutput(sessionId, target!),
    enabled: !!remoteOutput && !!target && (terminal || !disconnected),
    refetchInterval: running ? (terminal ? 1000 : 1500) : false,
    retry: false,
  });
  const wasRunning = useRef(running);
  const { refetch } = output;
  useEffect(() => {
    if (wasRunning.current && !running && remoteOutput && target && (terminal || !disconnected)) void refetch();
    wasRunning.current = running;
  }, [running, remoteOutput, target, terminal, disconnected, refetch]);

  const send = useMutation({
    mutationFn: (message: string) => api.subagentSend(sessionId, target!, message, !!terminal),
    onSuccess: (_, message) => setDraft((value) => value.trim() === message ? '' : value),
  });
  const relay = useMutation({
    mutationFn: (message: string) => api.sessionPromptQueue(sessionId, {
      kind: 'enqueue',
      message_id: crypto.randomUUID(),
      text: `Forward this user message to the existing subagent ${JSON.stringify(target)} using SendMessage. Do not start a new agent.\n\n${message}`,
      images: [],
    }),
    onSuccess: (_, message) => setDraft((value) => value.trim() === message ? '' : value),
  });
  const snapshot = useMemo(() => output.data?.events ? transcriptFromEvents(output.data.events) : undefined, [output.data?.events]);
  const conversation = useMemo<ConversationTranscript>(() => {
    const items: Item[] = [...(snapshot?.items ?? child?.items ?? [])];
    if (snapshot && child) {
      const messageIds = new Set(items.filter(({ kind }) => kind === 'assistant').map(messageId));
      items.push(...child.items.filter((item) => item.kind === 'assistant' && !messageIds.has(messageId(item))));
    }
    if (task && items[0]?.kind !== 'user') {
      items.unshift({ kind: 'user', key: 'subagent-prompt', text: task, images: [], source: 'app', ts: 0 });
    }
    const fallback = output.data?.text || detail;
    if (!items.some(({ kind }) => kind === 'assistant') && fallback) {
      items.push({ kind: 'assistant', key: 'subagent-summary', blocks: [{ kind: 'text', text: fallback }], ts: 0 });
    }
    return { items, streaming: child?.streaming ?? null };
  }, [snapshot, child, task, output.data?.text, detail]);
  const text = output.data?.text;
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [text]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {terminal ? (
        <>
          {task && <p className="whitespace-pre-wrap break-words text-xs">{task}</p>}
          {detail && !text?.includes(detail) && <p className="whitespace-pre-wrap break-words text-xs">{detail}</p>}
          <div ref={log} tabIndex={0} aria-label={t('Subagent output')}
            className="min-h-0 flex-1 overflow-auto rounded-lg bg-code p-2 whitespace-pre-wrap break-words font-mono text-xs"
            onScroll={(event) => {
              const el = event.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}>
            {text || (output.error ? errMsg(output.error) : output.isFetching ? t('Loading output…') : t('No output yet.'))}
          </div>
        </>
      ) : (
        <div className="flex min-h-32 min-w-0 flex-1 flex-col">
          <MessageList sessionId={sessionId} agentName={t('Subagent')} working={running} transcript={conversation} />
          {output.error && <p role="status" className="break-words text-xs text-muted-foreground">{errMsg(output.error)}</p>}
        </div>
      )}
      {running && target && (terminal || !disconnected) && (
        <form className="flex min-w-0 gap-2" onSubmit={(event) => {
          event.preventDefault();
          if (draft.trim() && !send.isPending && !relay.isPending) {
            relay.reset();
            send.mutate(draft.trim());
          }
        }}>
          <Input className="h-8 min-w-0" aria-label={t('Message to subagent')} placeholder={t('Message to subagent')} value={draft} onChange={(event) => setDraft(event.target.value)} />
          <Button type="submit" size="sm" disabled={!draft.trim() || send.isPending || relay.isPending}>{t('Send')}</Button>
        </form>
      )}
      {send.error && !relay.isSuccess && <p role="alert" className="break-words text-xs text-destructive">{errMsg(send.error)}</p>}
      {send.error && !terminal && !codex && target && !disconnected && (
        <Button type="button" size="sm" variant="outline" disabled={!draft.trim() || relay.isPending || send.isPending}
          onClick={() => relay.mutate(draft.trim())}>
          {t('Queue via main agent')}
        </Button>
      )}
      {relay.isSuccess && <p role="status" className="text-xs text-muted-foreground">{t('Queued for the main agent to forward.')}</p>}
      {relay.error && <p role="alert" className="break-words text-xs text-destructive">{errMsg(relay.error)}</p>}
    </div>
  );
}

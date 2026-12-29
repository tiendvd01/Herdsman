// The subagents and the commands in the background of a session: which there are, and how one shows in the side panel.
import { useShallow } from 'zustand/react/shallow';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Square, SquareTerminal } from 'lucide-react';
import { SubagentDetail } from '@/components/panels/SubagentDetail';
import { AgentStatus, hcSubagentStatus } from '@/components/panels/SubagentTrace';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { api, errMsg } from '@/lib/api';
import { modelLabel } from '@/lib/model';
import { qk } from '@/lib/queries';
import type { ActivityStatus, AgentNode, Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import { activityRobot, agentStatusLabel, stepCount, stepStatus, waitingCalls } from './ActivityTrace';
import { commandTitle, ToolCard } from './ToolCard';
import { t } from '@/lib/i18n';

type ActivityItem = Extract<Item, { kind: 'activity_status' }>;

export type Task = {
  key: string;
  target: string;
  label: string;
  status: ActivityStatus;
  agent?: ActivityItem;
  terminal?: boolean;
  background?: boolean;
  toolUseId?: string;
  turnId?: string;
};

/** The task of an entry in the conversation. Its target is empty when it did not start. */
export function taskOf(item: ActivityItem): Task {
  const target = item.codex ? item.agentId : item.activityId?.startsWith('claude-task:') ? item.activityId : undefined;
  return { key: item.activityId ?? item.key, target: target ?? '', label: item.label, status: item.status, agent: item, toolUseId: item.taskToolUseId, turnId: item.agentTurnId };
}

export function isActive(task: Pick<Task, 'status'>) {
  return ['running', 'pending', 'blocked', 'idle'].includes(task.status);
}

function isSubagent(task: Task) {
  return !!(task.agent?.subagent || task.terminal);
}

export const taskName = (task: Task) => isSubagent(task) ? task.label : commandTitle(task.label);


export const terminalTask = (address: string, label: string, status: ActivityStatus): Task =>
  ({ key: `terminal:${address}`, target: address, label, status, terminal: true });

function terminalTasks(nodes: AgentNode[]): Task[] {
  return nodes.flatMap((node) => [terminalTask(node.terminal, node.title || node.terminal, hcSubagentStatus(node)), ...terminalTasks(node.children)]);
}

/** The subagents and the commands in the background of a session. Without its agent, which can sleep, only those that have ended. */
export function useSessionTasks(session: Session) {
  const items = useSessionStore((s) => {
    const view = s.sessions[session.id];
    return view?.loaded && !view.error && !view.syncError ? view.items : undefined;
  });
  const live = useSessionStore((s) => !!items && !s.sessions[session.id]?.closed);
  const tree = useQuery({
    queryKey: qk.agentTree(session.id),
    queryFn: () => api.agentTree(session.id),
    enabled: live && !!session.hc_terminal,
    refetchInterval: 5000,
    retry: false,
  });
  const background = useQuery({
    queryKey: ['background-tasks', session.id],
    queryFn: () => api.sessionBackgroundTasks(session.id),
    enabled: live && session.engine === 'codex',
    refetchInterval: (query) => query.state.error ? 15_000 : 3000,
    retry: false,
  });
  const waiting = useSessionStore(useShallow((s) => waitingCalls(s.sessions[session.id])));

  const tasks: Task[] = [];
  const recent = new Set<string>();
  const calls = new Map<string, unknown>();
  for (const item of items ?? []) {
    if (item.kind === 'user') recent.clear();
    if (item.kind === 'tool') calls.set(item.tool_use_id, item.input.command);
    if (item.kind !== 'activity_status' || !(item.subagent || item.background)) continue;
    const task = taskOf(item);
    if (!task.target || (!live && isActive(task))) continue;
    // Claude names a command after what it says about it.
    const command = !item.subagent && task.toolUseId && calls.get(task.toolUseId);
    if (typeof command === 'string') task.label = command;
    if (task.status === 'running' && item.agentToolUseId && waiting.has(item.agentToolUseId)) task.status = 'blocked';
    tasks.push(task);
    recent.add(task.key);
  }
  if (live) {
    tasks.push(...terminalTasks(tree.data?.children ?? []));
    // Codex only lists the commands that run.
    for (const { id, item_id, label } of background.data ?? []) {
      tasks.push({ key: `background:${JSON.stringify([id, item_id])}`, target: id, label, status: 'running', background: true, toolUseId: item_id });
    }
  }
  return {
    live,
    tasks,
    /** Those that run or are of the last turn. */
    subagents: tasks.filter((task) => isSubagent(task) && (isActive(task) || recent.has(task.key))),
    commands: tasks.filter((task) => !isSubagent(task) && isActive(task)),
    refetch: () => { void tree.refetch(); void background.refetch(); },
  };
}

/** A task as it is now, also when its session does not list it any more. */
function useTask(session: Session, opened: Task) {
  const { live, tasks, refetch } = useSessionTasks(session);
  const left = useSessionStore((s) => {
    const view = s.sessions[session.id];
    const item = view?.items.find((item) => item.kind === 'activity_status' && item.activityId === opened.key);
    if (item?.kind === 'activity_status') return item.status;
    const tool = opened.toolUseId ? view?.items[view.toolIndex[opened.toolUseId]] : undefined;
    return opened.background && tool ? stepStatus(tool, false, true) : opened.status;
  });
  const listed = tasks.find(({ key }) => key === opened.key);
  // Only a subagent of a subagent is in no list while it runs.
  const gone = !live || opened.terminal || opened.background;
  const task: Task = listed ?? { ...opened, status: gone && isActive({ status: left }) ? 'unknown' : left };
  return { task, refetch };
}

/** The commands in the background, at the end of the line that says what the agent does. `idle`: there is no such line. `view`: whose side panel shows them. */
export function BackgroundCommands({ session, view, idle }: { session: Session; view: string; idle: boolean }) {
  const { commands } = useSessionTasks(session);
  if (!commands.length) return null;
  const chips = commands.map((task) => {
    const name = taskName(task);
    return (
      <Button key={task.key} type="button" variant="secondary" size="xs" className="max-w-60 min-w-0 appear" aria-label={t('Background command {name}', { name })} title={task.agent?.label ?? task.label}
        onClick={() => usePanelStore.getState().openTask(view, session.id, task)}>
        <SquareTerminal aria-hidden="true" />
        <span className="truncate font-mono font-normal">{name}</span>
      </Button>
    );
  });
  return idle ? (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-4 text-sm text-muted-foreground">{t('In background')} {chips}</div>
  ) : chips;
}

/** A subagent or a command in the background, in the side panel: what it does, and a way to stop it. */
export function TaskView({ session, task: opened }: { session: Session; task: Task }) {
  const { task, refetch } = useTask(session, opened);
  const { agent } = task;
  const call = useSessionStore((s) => {
    const view = s.sessions[session.id];
    const item = agent?.agentToolUseId ? view?.items[view.toolIndex[agent.agentToolUseId]] : undefined;
    return item?.kind === 'tool' ? item : undefined;
  });
  const stop = useMutation({
    mutationFn: () => api.sessionStopTask(session.id, task.target, task.terminal, task.background, opened.turnId),
    onSuccess: refetch,
  });
  const running = isActive(task) && !stop.isSuccess;
  const turnChanged = agent?.codex && opened.turnId !== task.turnId;
  const waitingForTurn = agent?.codex && !opened.turnId;
  const model = agent?.model ?? call?.input.model;
  const facts = [
    call?.input.subagent_type, typeof model === 'string' && modelLabel(model), !!call?.steps && stepCount(call.steps),
  ].filter((fact) => typeof fact === 'string');
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
      <div className="flex min-h-8 shrink-0 items-center gap-1 px-1 text-xs text-muted-foreground">
        {facts.length > 0 && <span className="min-w-0 truncate">{facts.join(' · ')} ·</span>}
        <AgentStatus status={task.status} />
        <span className="flex-1" />
        {isActive(task) && (
          <Button type="button" variant="secondary" size="xs" className="shrink-0"
            disabled={stop.isPending || stop.isSuccess || turnChanged || waitingForTurn} onClick={() => stop.mutate()}>
            {stop.isPending ? <Spinner /> : <Square />}
            {stop.isPending ? t('Stopping…') : turnChanged ? t('Reopen task to stop') : waitingForTurn ? t('Waiting for turn…') : stop.isSuccess ? t('Stop requested') : t('Stop')}
          </Button>
        )}
      </div>
      {stop.error && <p role="alert" className="px-1 text-xs break-words text-destructive">{errMsg(stop.error)}</p>}
      {isSubagent(task) ? (
        <SubagentDetail sessionId={session.id} target={task.terminal ? task.target : agent?.agentId} toolUseId={agent?.agentToolUseId}
          codex={agent?.codex} terminal={task.terminal} running={running} prompt={agent?.prompt} detail={agent?.detail} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto"><BackgroundOutput task={task} sessionId={session.id} /></div>
      )}
    </div>
  );
}

/** The state of a task, on its tab. */
export function TaskIcon({ session, task: opened }: { session: Session; task: Task }) {
  const { task } = useTask(session, opened);
  return isSubagent(task) ? <StatusDot status={activityRobot[task.status] ?? 'idle'} label={t(agentStatusLabel[task.status])} />
    : <SquareTerminal aria-hidden="true" className="shrink-0" />;
}

function BackgroundOutput({ task, sessionId }: { task: Task; sessionId: string }) {
  const item = useSessionStore((state) => {
    const session = state.sessions[sessionId];
    return task.toolUseId ? session?.items[session.toolIndex[task.toolUseId]] : undefined;
  });
  const command: Extract<Item, { kind: 'tool' }> | undefined = item?.kind === 'tool' ? item : task.background ? {
    kind: 'tool', key: task.key, tool_use_id: task.toolUseId ?? task.target, tool: 'Bash',
    input: { command: task.label }, shell: { status: isActive(task) ? 'running' : 'unknown', background: true },
    steps: 0, ts: 0,
  } : undefined;

  return command ? (
    <div className="overflow-hidden rounded-2xl bg-card">
      <ToolCard item={command} sessionId={sessionId} liveDetails disconnected={task.status === 'unknown'} />
    </div>
  ) : task.agent?.detail && <p className="whitespace-pre-wrap break-words text-sm">{task.agent.detail}</p>;
}

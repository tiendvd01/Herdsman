import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { Content as DialogContent } from '@radix-ui/react-dialog';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, ChevronDown, ChevronUp, Square, Terminal, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogHeader } from '@/components/ui/dialog';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { Spinner } from '@/components/ui/spinner';
import { StatusDot } from '@/components/ui/status-dot';
import { SubagentDetail } from '@/components/panels/SubagentDetail';
import { AgentStatus, hcSubagentStatus } from '@/components/panels/SubagentTrace';
import { leaveDetails } from '@/components/session/details/DetailsBlock';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { currentZoomFactor } from '@/lib/uiZoom';
import { cn } from '@/lib/utils';
import type { ActivityStatus, AgentNode, OrchestrationWorker, Session } from '@/lib/types';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import { activityRobot, activityStatusLabel, stepStatus, waitingCalls } from './ActivityTrace';
import { COLUMN } from './MessageList';
import { ToolCard } from './ToolCard';
import { WorkerRosterRow } from './WorkerActivity';

type Task = {
  key: string;
  target: string;
  label: string;
  status: ActivityStatus;
  agent?: Extract<Item, { kind: 'activity_status' }>;
  terminal?: boolean;
  background?: boolean;
  toolUseId?: string;
  turnId?: string;
};

function isActive(task: Task) {
  return ['running', 'pending', 'blocked', 'idle'].includes(task.status);
}

function isSubagent(task: Task) {
  return !!(task.agent?.subagent || task.terminal);
}

function countLabel(count: number, name: string) {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

type BackgroundCommands = Awaited<ReturnType<typeof api.sessionBackgroundTasks>>;

function commandKey({ id, item_id }: BackgroundCommands[number]) {
  return JSON.stringify([id, item_id]);
}

function terminalTasks(nodes: AgentNode[]): Task[] {
  return nodes.flatMap((node) => [{
    key: `terminal:${node.terminal}`,
    target: node.terminal,
    label: node.title || node.terminal,
    status: hcSubagentStatus(node),
    terminal: true,
  }, ...terminalTasks(node.children)]);
}

/** The task that the sheet of a session shows, by session. The details open it too, from outside of the conversation. */
const useTaskSheets = create<Record<string, { task: Task; open: boolean; opener: HTMLElement } | undefined>>(() => ({}));

function openTask(sessionId: string, task: Task, opener: HTMLElement) {
  useTaskSheets.setState({ [sessionId]: { task, open: true, opener } });
  leaveDetails();
}

/** The subagents and background tasks of a session. While `expanded`, commands that have ended stay until the next message. */
export function useSessionTasks({ session, items, expanded }: { session: Session; items?: Item[]; expanded: boolean }) {
  const selected = useTaskSheets((s) => s[session.id]?.task);
  const [observed, setObserved] = useState<{ turnKey?: string; commands: BackgroundCommands }>();
  const tree = useQuery({
    queryKey: qk.agentTree(session.id),
    queryFn: () => api.agentTree(session.id),
    enabled: !!items && !!session.hc_terminal,
    refetchInterval: 5000,
    retry: false,
  });
  const background = useQuery({
    queryKey: ['background-tasks', session.id],
    queryFn: () => api.sessionBackgroundTasks(session.id),
    enabled: !!items && session.engine === 'codex',
    refetchInterval: (query) => query.state.error ? 15_000 : 3000,
    retry: false,
  });

  const waiting = useSessionStore(useShallow((s) => waitingCalls(s.sessions[session.id])));

  const tasks: Task[] = [];
  const tools = new Map<string, Extract<Item, { kind: 'tool' }>>();
  const recent = new Set<string>();
  let turnKey: string | undefined;
  for (const item of items ?? []) {
    if (item.kind === 'user') {
      turnKey = item.key;
      recent.clear();
    }
    if (item.kind === 'tool' && session.engine === 'codex') tools.set(item.tool_use_id, item);
    if (item.kind !== 'activity_status' || !item.activityId) continue;
    const target = item.codex ? item.agentId : item.activityId.startsWith('claude-task:') ? item.activityId : undefined;
    if (!target || (!item.subagent && !item.background && selected?.key !== item.key)) continue;
    tasks.push({ key: item.key, target, label: item.label, status: item.status === 'running' && item.agentToolUseId && waiting.has(item.agentToolUseId) ? 'blocked' : item.status, agent: item, toolUseId: item.taskToolUseId, turnId: item.agentTurnId });
    recent.add(item.key);
  }
  if (items) tasks.push(...terminalTasks(tree.data?.children ?? []));

  // Codex only lists live commands. Keep visible rows so the transcript can supply their final status.
  const liveCommands = items ? background.data : undefined;
  useEffect(() => {
    if (!expanded) setObserved(undefined);
    if (!expanded || !liveCommands?.length) return;
    setObserved((previous) => {
      const earlier = previous?.turnKey === turnKey ? previous?.commands ?? [] : [];
      const commands = new Map(earlier.map((command) => [commandKey(command), command]));
      for (const command of liveCommands) commands.set(commandKey(command), command);
      return { turnKey, commands: [...commands.values()] };
    });
  }, [expanded, liveCommands, turnKey]);

  const earlier = expanded && observed?.turnKey === turnKey ? observed?.commands ?? [] : [];
  const commands = new Map(earlier.map((command) => [commandKey(command), { command, running: false }]));
  for (const command of liveCommands ?? []) commands.set(commandKey(command), { command, running: true });
  for (const [id, { command, running }] of commands) {
    const key = `background:${id}`;
    const tool = command.item_id ? tools.get(command.item_id) : undefined;
    const status = tool ? stepStatus(tool, running, !running) : running ? 'running' : 'unknown';
    tasks.push({ key, target: command.id, label: command.label, status, background: true, toolUseId: command.item_id });
    recent.add(key);
  }

  const active = tasks.filter(isActive);
  const roster = tasks.filter((entry) => isActive(entry) || recent.has(entry.key));
  const groups = [
    { label: 'Subagents', name: 'subagent', Icon: Bot, entries: roster.filter(isSubagent) },
    { label: 'Background tasks', name: 'background task', Icon: Terminal, entries: roster.filter((entry) => !isSubagent(entry)) },
  ];
  return { tasks, active, groups, tree, background };
}

type TaskGroups = ReturnType<typeof useSessionTasks>['groups'];

/** Each entry opens the sheet of its task, which `SessionTasks` shows in the conversation. */
export function TaskGroupList({ sessionId, groups, headings = false }: { sessionId: string; groups: TaskGroups; headings?: boolean }) {
  return groups.map(({ label, Icon, entries }) => entries.length > 0 && (
    <div key={label} className={cn(headings && 'not-first:mt-1 not-first:border-t not-first:border-border not-first:pt-1')}>
      {headings && <div className="px-2 py-1 font-display text-[15px] font-extrabold">{label}</div>}
      <ul aria-label={label}>
        {entries.map((entry) => (
          <li key={entry.key} className="appear">
            <Button type="button" variant="ghost" size="sm" className="w-full justify-start gap-2 px-2"
              aria-haspopup="dialog" onClick={(event) => openTask(sessionId, entry, event.currentTarget)}>
              <span aria-hidden="true">
                {isSubagent(entry) ? <StatusDot status={activityRobot[entry.status] ?? 'idle'} label="" className="size-5!" /> : <Icon className={cn(entry.status === 'running' && 'text-st-working')} />}
              </span>
              <span className={cn('min-w-0 flex-1 truncate text-left', !isSubagent(entry) && 'font-mono text-xs')}
                title={entry.label}>{entry.label}</span>
              {' '}
              <AgentStatus status={entry.status} />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  ));
}

export function SessionTasks({ session, items, workers = [], pill = true }: {
  session: Session;
  /** False while the details show the tasks. The sheet of a task stays here. */
  pill?: boolean;
  items?: Item[];
  workers?: OrchestrationWorker[];
}) {
  const [expanded, setExpanded] = useState(false);
  const sheet = useTaskSheets((s) => s[session.id]);
  const open = !!sheet?.open;
  const selected = sheet?.task;
  const rosterId = useId();
  const summary = useRef<HTMLButtonElement>(null);
  // A command that ends while its sheet is open keeps its status, also when the details opened it.
  const { tasks, active, groups, tree, background } = useSessionTasks({ session, items, expanded: expanded || open || !pill });
  useEffect(() => () => useTaskSheets.setState({ [session.id]: undefined }), [session.id]);

  const counts = groups.flatMap(({ name, entries }) => {
    const count = entries.filter(isActive).length;
    return count ? [countLabel(count, name)] : [];
  });
  const robot = (['blocked', 'running'] as const).find((status) => active.some((entry) => entry.status === status && isSubagent(entry)));
  const task = selected && (tasks.find(({ key }) => key === selected.key)
    ?? { ...selected, status: 'unknown' as const });
  // WorkerStrip shows the active ones.
  const finishedWorkers = workers.filter(({ finished_at }) => finished_at !== null);
  counts.unshift(...([['succeeded', 'completed'], ['failed', 'failed'], ['stopped', 'stopped']] as const).flatMap(([outcome, label]) => {
    const count = finishedWorkers.filter(({ state }) => state === outcome).length;
    return count ? [`${countLabel(count, 'worker')} ${label}`] : [];
  }));
  const showRoster = pill && (finishedWorkers.length > 0 || active.length > 0 || (expanded && groups.some(({ entries }) => entries.length > 0)));

  function toggleRoster() {
    setExpanded(!expanded);
  }

  if (!showRoster && !task) return null;

  return (
    <Dialog modal={false} open={open} onOpenChange={(next) => {
      if (sheet) useTaskSheets.setState({ [session.id]: { ...sheet, open: next } });
    }}>
      {showRoster && (
        // Reversed, so the roster shows above the summary and still follows it in focus order.
        // Near-zero shrink weight: the requests above give up their room first, then this shrinks to the
        // summary (h-7 + pb-2), so the composer stays in view.
        <div className={`${COLUMN} flex min-h-9 shrink-[0.01] flex-col-reverse items-center pb-2`} onKeyDown={(event) => {
          if (event.key === 'Escape' && expanded && !open) {
            event.stopPropagation();
            summary.current?.focus();
            toggleRoster();
          }
        }}>
          <Button ref={summary} type="button" variant="outline" size="xs" className="shrink-0 rounded-full px-3 appear"
            aria-expanded={expanded} aria-controls={expanded ? rosterId : undefined} onClick={toggleRoster}>
            <span aria-hidden="true">
              {robot ? <StatusDot status={robot === 'blocked' ? 'blocked' : 'working'} label="" className="size-5!" />
                : active.some((entry) => entry.status === 'running') ? <Spinner className="text-st-working" /> : active.some(isSubagent) ? <Bot /> : <Terminal />}
            </span>
            {counts.length ? counts.join(' · ') : 'Recent tasks'}
            <ChevronUp className={cn(expanded && 'rotate-180')} />
          </Button>
          {expanded && (
            <div id={rosterId} role="region" aria-label="Thread tasks"
              className="mb-1.5 max-h-[min(14rem,32dvh)] w-full max-w-xl overflow-y-auto overscroll-contain rounded-lg border-[1.5px] border-edge bg-code p-1.5">
              {finishedWorkers.length > 0 && (
                <div>
                  <div className="px-2 py-1 font-display text-[15px] font-extrabold">Workers</div>
                  <ul aria-label="Workers">
                    {finishedWorkers.map((worker) => <WorkerRosterRow key={worker.id} sessionId={session.id} worker={worker} />)}
                  </ul>
                </div>
              )}
              <TaskGroupList sessionId={session.id} groups={groups} headings />
            </div>
          )}
        </div>
      )}
      {task && selected && (
        <TaskSheet key={JSON.stringify([task.key, selected.turnId])} task={task} expectedTurnId={selected.turnId}
          sessionId={session.id} open={open} restoreFocus={() => {
          const now = useTaskSheets.getState()[session.id];
          // Another task took the place of this one, and its sheet has the focus.
          if (now?.open) return;
          (now?.opener.isConnected ? now.opener : summary.current)?.focus();
        }} onStopped={() => {
          if (task.terminal) void tree.refetch();
          if (task.background) void background.refetch();
        }} />
      )}
    </Dialog>
  );
}

const MIN_SHEET_HEIGHT = 80;

function defaultSheetHeight() {
  return Math.max(MIN_SHEET_HEIGHT, Math.round(window.innerHeight / currentZoomFactor() / 2));
}

function TaskSheet({ task, expectedTurnId, sessionId, open, restoreFocus, onStopped }: {
  task: Task;
  expectedTurnId?: string;
  sessionId: string;
  open: boolean;
  restoreFocus: () => void;
  onStopped: () => void;
}) {
  const { agent } = task;
  const content = useRef<HTMLDivElement>(null);
  const dismissedByPointer = useRef(false);
  const [height, setHeight] = useState(defaultSheetHeight);
  const [maxHeight, setMaxHeight] = useState(640);
  const expandedHeight = useRef(height);
  const collapsed = height === MIN_SHEET_HEIGHT;

  useLayoutEffect(() => {
    if (!open) return;
    const initialHeight = defaultSheetHeight();
    setHeight(initialHeight);
    expandedHeight.current = initialHeight;
    const chat = content.current?.closest<HTMLElement>('[data-slot="chat"]');
    if (!chat) return;
    const measure = () => setMaxHeight(Math.max(MIN_SHEET_HEIGHT, chat.clientHeight - 16));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(chat);
    return () => observer.disconnect();
  }, [open]);

  function resize(next: number) {
    setHeight(next);
    if (next > MIN_SHEET_HEIGHT) expandedHeight.current = next;
  }

  const stop = useMutation({
    mutationFn: () => api.sessionStopTask(sessionId, task.target, task.terminal, task.background, expectedTurnId),
    onSuccess: onStopped,
  });
  const turnChanged = agent?.codex && expectedTurnId !== task.turnId;
  const waitingForTurn = agent?.codex && !expectedTurnId;
  return (
    <div className="pointer-events-none absolute inset-0 z-30 overflow-clip">
      <DialogContent ref={content}
        className="task-sheet pointer-events-auto absolute inset-x-4 bottom-2 flex max-h-[calc(100%-1rem)] flex-col rounded-lg border-[1.5px] border-edge bg-popover text-popover-foreground outline-none"
        style={{ height: Math.min(height, maxHeight) }}
        onInteractOutside={(event) => {
          const { originalEvent } = event.detail;
          const chat = content.current?.closest('[data-slot="chat"]');
          const inDetails = event.target instanceof Element && event.target.closest('[data-slot="session-details"]');
          if (originalEvent.type !== 'pointerdown' || inDetails || (event.target instanceof Node && chat?.contains(event.target))) {
            event.preventDefault();
          } else {
            dismissedByPointer.current = true;
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!dismissedByPointer.current) restoreFocus();
          dismissedByPointer.current = false;
        }}>
        <ResizeHandle side="left" orientation="horizontal" label="Resize task sheet"
          value={Math.min(height, maxHeight)} min={MIN_SHEET_HEIGHT} max={maxHeight}
          onChange={resize} onReset={() => resize(defaultSheetHeight())}
          className="task-sheet-handle h-3!" />
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-4">
          <div className="min-w-0">
            <DialogHeader title={<span className="line-clamp-1 break-all">{task.label}</span>} description={stop.isPending ? 'Stopping…' : activityStatusLabel[task.status]} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="icon-sm" aria-label={collapsed ? 'Expand task sheet' : 'Collapse task sheet'}
              aria-expanded={!collapsed} onClick={() => setHeight(collapsed ? expandedHeight.current : MIN_SHEET_HEIGHT)}>
              {collapsed ? <ChevronUp /> : <ChevronDown />}
            </Button>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close"><X /></Button>
            </DialogClose>
          </div>
        </div>
        <div hidden={collapsed} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          <div className="flex h-full min-w-0 flex-col gap-3">
            {isSubagent(task) ? (
              <SubagentDetail fill sessionId={sessionId} target={task.terminal ? task.target : agent?.agentId}
                toolUseId={agent?.agentToolUseId} codex={agent?.codex} terminal={task.terminal}
                running={isActive(task) && !stop.isSuccess} prompt={agent?.prompt} model={agent?.model} detail={agent?.detail} />
            ) : <BackgroundOutput task={task} sessionId={sessionId} />}
            {stop.error && <p role="alert" className="break-words text-xs text-destructive">{errMsg(stop.error)}</p>}
            {isActive(task) && (
              <Button type="button" className="self-end" variant="outline" size="sm"
                disabled={stop.isPending || stop.isSuccess || turnChanged || waitingForTurn} onClick={() => stop.mutate()}>
                {stop.isPending ? <Spinner /> : <Square />}
                {stop.isPending ? 'Stopping…' : turnChanged ? 'Reopen task to stop' : waitingForTurn ? 'Waiting for turn…' : stop.isSuccess ? 'Stop requested' : 'Stop'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </div>
  );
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
    <div className="overflow-hidden rounded-lg border border-border">
      <ToolCard item={command} sessionId={sessionId} liveDetails disconnected={task.status === 'unknown'} />
    </div>
  ) : task.agent?.detail && <p className="whitespace-pre-wrap break-words text-sm">{task.agent.detail}</p>;
}

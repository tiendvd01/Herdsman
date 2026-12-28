import type { ReactNode } from 'react';
import { PanelRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { StatusDot } from '@/components/ui/status-dot';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import { activityRobot, agentStatusLabel, stepCount, waitingCalls } from '@/components/conversation/ActivityTrace';
import { taskOf, terminalTask } from '@/components/conversation/SessionTasks';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import type { ActivityStatus } from '@/lib/types';
import { useView } from '@/lib/sessions';
import { cn } from '@/lib/utils';
import { usePanelStore } from '@/stores/usePanelStore';
import { t } from '@/lib/i18n';

/** The state of an agent in words. Only one that waits for the user or has failed stands out. */
export function AgentStatus({ status, children = t(agentStatusLabel[status]), className }: { status: ActivityStatus; children?: ReactNode; className?: string }) {
  const variant = status === 'blocked' ? 'warn' : status === 'failed' ? 'danger' : undefined;
  return variant ? <Badge variant={variant} className={className}>{children}</Badge>
    : <span className={cn('shrink-0 text-xs font-normal text-muted-foreground', className)}>{children}</span>;
}

/** A subagent in the conversation. It opens in the side panel. */
export function SubagentTrace({ sessionId, agent, terminal }: {
  sessionId: string;
  agent: Extract<Item, { kind: 'activity_status' }>;
  terminal?: boolean;
}) {
  const { view } = useView();
  const open = () => usePanelStore.getState().openTask(view ?? sessionId, sessionId,
    terminal ? { ...terminalTask(agent.agentId!, agent.label, agent.status), agent } : taskOf(agent));
  const disconnected = useSessionStore((s) => {
    const session = s.sessions[sessionId];
    return !!(session?.closed || session?.error || session?.syncError);
  });
  const waits = useSessionStore((s) => !!agent.agentToolUseId && waitingCalls(s.sessions[sessionId]).has(agent.agentToolUseId));
  const call = useSessionStore((s) => {
    const session = s.sessions[sessionId];
    const item = agent.agentToolUseId ? session?.items[session.toolIndex[agent.agentToolUseId]] : undefined;
    return item?.kind === 'tool' ? item : undefined;
  });
  const status = !terminal && disconnected && ['running', 'pending', 'blocked'].includes(agent.status) ? 'unknown'
    : waits && agent.status === 'running' ? 'blocked' : agent.status;
  const facts = [
    typeof call?.input.subagent_type === 'string' && call.input.subagent_type,
    !!call?.steps && stepCount(call.steps),
    agent.durationMs != null && `${Math.round(agent.durationMs / 1000)}s`,
  ].filter(Boolean);
  const running = status === 'running';
  return (
    <Trace className="gap-0">
      <button type="button" className="py-1.5" aria-label={`${agent.label} ${t(agentStatusLabel[status])}`} title={t('Open in the side panel')}
        onClick={open}>
        <TraceLine status={running ? 'running' : undefined}>
          <StatusDot status={activityRobot[status] ?? 'idle'} label="" className="size-6" />
          <TraceTitle className="font-medium whitespace-normal break-words text-foreground">{agent.label}</TraceTitle>
          {facts.length > 0 && <span className="shrink-0 text-xs">{facts.join(' · ')}</span>}
          <AgentStatus status={status} />
          <TraceIcon><PanelRight /></TraceIcon>
        </TraceLine>
      </button>
    </Trace>
  );
}

export function hcSubagentStatus(node: {
  state: string;
  status?: string | null;
  reason?: string | null;
  exit_code?: number | null;
}): ActivityStatus {
  if (node.state !== 'live') {
    if (node.reason === 'killed' || node.reason === 'parent_exited' || node.exit_code === 130 || node.exit_code === 143) return 'stopped';
    if (node.exit_code != null) return node.exit_code === 0 ? 'completed' : 'failed';
    return 'unknown';
  }
  switch (node.status) {
    case 'working': return 'running';
    case 'done': return 'completed';
    case 'blocked': return 'blocked';
    case 'error': return 'failed';
    case 'idle': return 'idle';
    default: return 'unknown';
  }
}

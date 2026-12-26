// How the start of a session proceeds. It can be cancelled until the agent starts. A wake of a session shows its steps too.
import { useState } from 'react';
import { Check, CircleX, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import type { Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { NewSession, StartStep, StepState, WakeStep } from '@/stores/useUiStore';

const LABELS: [StartStep, (detail: string) => string, (detail: string) => string][] = [
  ['name', () => 'Naming the branch…', (branch) => `Named the branch ${branch}`],
  ['fetch', (base) => `Fetching ${base}…`, (base) => `Fetched ${base}`],
  ['worktree', () => 'Creating the worktree…', () => 'Created the worktree'],
  ['agent', () => 'Starting the agent…', () => ''],
];

export function StartSteps({ chat, steps }: { chat: string; steps: NewSession['steps'] }) {
  const [cancelling, setCancelling] = useState(false);
  const shown = LABELS.flatMap(([step, running, done]) => {
    const { state, detail } = steps[step] ?? {};
    return state && detail !== undefined ? [{ step, state, text: state === 'warning' ? detail : (state === 'done' ? done : running)(detail) }] : [];
  });
  // In the project folder there is nothing to do but to start the agent.
  if (!shown.some(({ step }) => step !== 'agent')) {
    return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Starting the thread…</p>;
  }

  async function cancel() {
    setCancelling(true);
    try {
      if (!await api.sessionCreateCancel(chat)) setCancelling(false);
    } catch (error) {
      setCancelling(false);
      toast(errMsg(error), 'error');
    }
  }

  return (
    <div className="flex max-w-full flex-col items-center gap-4">
      <StepList label="Starting the thread" shown={shown} />
      {!steps.agent && <Button size="sm" variant="outline" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button>}
    </div>
  );
}

const WAKE_LABELS: [WakeStep, (session: Session, detail: string) => string][] = [
  ['folder', (_, detail) => detail === 'worktree' ? 'Making the worktree again' : detail === 'project' ? 'Going on in the project folder' : 'Finding the folder'],
  ['terminal', () => 'Starting the hc terminal'],
  ['agent', () => 'Starting the agent'],
  ['engine', ({ engine, engine_session_id: thread }) => engine === 'codex'
    ? thread ? 'Resuming the Codex session' : 'Starting Codex'
    : thread ? 'Resuming the Claude session' : 'Starting Claude'],
];

/** The steps of the start of the agent of a session, each checked when done; a failed one says why. */
export function WakeSteps({ session, steps }: { session: Session; steps: Partial<Record<WakeStep, StepState>> }) {
  const shown = WAKE_LABELS.flatMap(([step, label]) => {
    const { state, detail = '' } = steps[step] ?? {};
    if (!state) return [];
    const text = step === 'folder' ? label(session, state === 'done' ? detail : '') : label(session, detail);
    return [{ step, state, text: state === 'failed' ? `${text}: ${detail}` : text }];
  });
  return <StepList label="Starting the agent" shown={shown} />;
}

function StepList({ label, shown }: { label: string; shown: { step: string; state: StepState['state']; text: string }[] }) {
  return (
    <div role="status" aria-atomic="false" aria-label={label}>
      <ol className="flex max-w-120 flex-col gap-2 text-left text-sm">
        {shown.map(({ step, state, text }) => (
          <li key={step} className="flex items-start gap-2">
            <span className="flex h-5 w-4 shrink-0 items-center justify-center">
              {state === 'running' ? <Spinner className="text-st-working" /> : state === 'done' ? <Check aria-hidden="true" className="size-4 text-st-done" />
                : state === 'failed' ? <CircleX aria-label="Failed" className="size-4 text-destructive" />
                : <TriangleAlert aria-label="Warning" className="size-4 text-warn-icon" />}
            </span>
            <span className={cn('min-w-0 wrap-anywhere', state === 'failed' ? 'text-destructive' : state !== 'running' && 'text-muted-foreground')}>{text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// How the start of a session proceeds. It can be cancelled until the agent starts. A wake of a session shows its steps too.
import { Check, Circle, CircleX, TriangleAlert } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import type { Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { NewSession, StartStep, StepState, WakeStep } from '@/stores/useUiStore';

export const STARTING = 'Starting the thread…';

/** Per step: what it will do, does and did. */
const LABELS: [StartStep, (detail: string) => [string, string, string]][] = [
  ['name', (branch) => ['Name the branch', 'Naming the branch…', `Named the branch ${branch}`]],
  ['fetch', (base) => [`Fetch ${base}`, `Fetching ${base}…`, `Fetched ${base}`]],
  ['worktree', () => ['Create the worktree', 'Creating the worktree…', 'Created the worktree']],
  ['agent', () => ['Start the agent', 'Starting the agent…', 'Started the agent']],
];

/** What the start of a thread in a new worktree has to do, in full from its first moment, so that the list keeps its height. */
export function StartSteps({ steps }: { steps: NewSession['steps'] }) {
  return <StepList label="Starting the thread" shown={LABELS.flatMap(([step, label]) => {
    const { state, detail } = steps[step] ?? { state: 'waiting' as const, detail: '' };
    if (!steps[step] && step !== 'agent') return [];
    const [todo, doing, did] = label(detail);
    return [{ step, state, text: state === 'warning' ? detail : state === 'waiting' ? todo : state === 'done' ? did : doing }];
  })} />;
}

export const engineStart = ({ engine, engine_session_id: thread }: Session) => engine === 'codex'
  ? thread ? 'Resuming the Codex session' : 'Starting Codex'
  : thread ? 'Resuming the Claude session' : 'Starting Claude';

/** What a thread shows in the place of "Working" until its agent works. */
export interface Starting { label: string; steps?: NewSession['steps'] }

const WAKE_LABELS: [WakeStep, (session: Session, detail: string) => string][] = [
  ['folder', (_, detail) => detail === 'worktree' ? 'Making the worktree again' : detail === 'project' ? 'Going on in the project folder' : 'Finding the folder'],
  ['terminal', () => 'Starting the hc terminal'],
  ['agent', () => 'Starting the agent'],
  ['engine', engineStart],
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
                : state === 'waiting' ? <Circle aria-hidden="true" className="size-3 text-muted-foreground" />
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

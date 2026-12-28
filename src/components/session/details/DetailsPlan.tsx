import { useLayoutEffect, useRef } from 'react';
import { Check, Circle } from 'lucide-react';
import { Spinner } from '@/components/ui/spinner';
import { currentPlan } from '@/lib/currentPlan';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/useSessionStore';
import { DetailsBlock } from './DetailsBlock';
import { t } from '@/lib/i18n';

/** The steps that the agent wrote last. */
export function DetailsPlan({ sessionId }: { sessionId: string }) {
  const steps = currentPlan(useSessionStore((s) => s.sessions[sessionId]?.items));
  const list = useRef<HTMLOListElement>(null);
  const active = steps?.findIndex(({ status }) => status === 'inProgress') ?? -1;
  const activeText = steps?.[active]?.step;
  useLayoutEffect(() => {
    const row = list.current?.children[active] as HTMLElement | undefined;
    // `scrollIntoView` would move the card and the page too.
    if (row) list.current!.scrollTop = row.offsetTop - (list.current!.clientHeight - row.offsetHeight) / 2;
  }, [active, activeText]);
  if (!steps) return null;
  return (
    <DetailsBlock title={t('Plan')} aside={`${steps.filter(({ status }) => status === 'completed').length} / ${steps.length}`}>
      <ol ref={list} tabIndex={0} aria-label={t('Steps')} className="relative max-h-42 overflow-y-auto rounded-lg px-2 text-xs">
        {steps.map(({ step, status }, index) => (
          <li key={index} className={cn('flex items-start gap-2 py-1', status === 'completed' && 'text-muted-foreground', status === 'inProgress' && 'font-semibold')}>
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
              {status === 'completed' ? <Check role="img" aria-label={t('Done')} className="size-3.5 text-st-done" />
                : status === 'inProgress' ? <Spinner label={t('In progress')} className="text-st-working" />
                : <Circle role="img" aria-label={t('Pending')} className="size-3 text-muted-foreground" />}
            </span>
            <span className="min-w-0 wrap-anywhere">{step}</span>
          </li>
        ))}
      </ol>
    </DetailsBlock>
  );
}

// Reasoning composition adapted from shadcn/ui AI Elements (MIT).
import type { ReactNode } from 'react';
import type { Disclosure } from './ActivityTrace';
import { Brain, ChevronDown } from 'lucide-react';
import { AgentStatus } from '@/components/panels/SubagentTrace';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import type { ActivityStatus } from '@/lib/types';

export function Reasoning({ title, children, disclosure, status, defaultOpen = false }: {
  title: string;
  children: ReactNode;
  disclosure?: Disclosure;
  status?: ActivityStatus;
  defaultOpen?: boolean;
}) {
  const open = disclosure?.open ?? defaultOpen;
  return (
    <Trace>
      <details className="group/reasoning hs-opens" data-slot="trace-collapsible" open={open}>
        <summary className="flex h-9.5 cursor-pointer list-none items-center px-3 hover:bg-accent/50"
          onClick={disclosure && ((event) => {
            event.preventDefault();
            disclosure.onOpenChange(!open);
          })}>
          <TraceLine className="w-full">
            <TraceIcon><Brain /></TraceIcon>
            <TraceTitle className="flex-1 font-semibold text-foreground">{title}</TraceTitle>
            {status && <AgentStatus status={status} />}
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 group-open/reasoning:rotate-180" />
          </TraceLine>
        </summary>
        <div className="break-words px-3 pb-3">{children}</div>
      </details>
    </Trace>
  );
}

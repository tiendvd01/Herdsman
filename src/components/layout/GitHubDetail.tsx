import { useId, type ReactNode, type Ref } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface GitHubDetailProps {
  repository: string;
  number: number;
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  status?: ReactNode;
  metadata?: ReactNode;
  actions: ReactNode;
  tabAccessory?: ReactNode;
  feedback?: ReactNode;
  tabs: { id: string; label: string; content: ReactNode }[];
}

export function GitHubDetail({ repository, number, title, headingRef, status, metadata, actions, tabAccessory, feedback, tabs }: GitHubDetailProps) {
  const titleId = useId();
  return (
    <article aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="shrink-0 border-b border-border bg-surface px-4 pt-2 pb-4 sm:px-6">
        <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">{repository} <span className="text-foreground">#{number}</span></span>
            {status}
          </div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1} title={title}
            className="line-clamp-3 wrap-anywhere text-lg leading-snug font-semibold outline-none">{title}</h2>
          {metadata && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">{metadata}</div>}
          <div className="mt-0.5 flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      </header>
      <Tabs defaultValue="summary" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border bg-background px-4 sm:px-6">
          <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-wrap items-center justify-between gap-x-3">
            <TabsList variant="line" aria-label="Detail sections">
              {tabs.map(({ id, label }) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
            </TabsList>
            {tabAccessory}
          </div>
        </div>
        {tabs.map(({ id, content }) => (
          <TabsContent key={id} value={id}
            className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-6 sm:py-5">
            <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4">
              {feedback}
              {content}
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </article>
  );
}

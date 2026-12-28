import { useId, type ReactNode, type Ref } from 'react';
import { ExternalLink } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GitHubAccountName } from './GitHubAvatar';
import { GitHubAccountContext } from './GitHubDetailMarkdown';
import { t } from '@/lib/i18n';

interface GitHubDetailProps {
  /** The account that the actions use. */
  account: string;
  repository: string;
  number: number;
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  /** Opens the item on GitHub. */
  onOpen: () => void;
  status?: ReactNode;
  metadata?: ReactNode;
  actions: ReactNode;
  tabAccessory?: ReactNode;
  feedback?: ReactNode;
  tabs: { id: string; label: string; content: ReactNode }[];
  defaultTab?: string;
  footer: ReactNode;
}

export function GitHubDetail({ account, repository, number, title, headingRef, onOpen, status, metadata, actions, tabAccessory, feedback, tabs, defaultTab = 'summary', footer }: GitHubDetailProps) {
  const titleId = useId();
  return (
    // A short window (a high zoom) has no room for the text under a fixed header, so there all of it scrolls.
    <article aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col [@media(max-height:30rem)]:block [@media(max-height:30rem)]:overflow-y-auto">
      <header className="shrink-0 px-4 pb-1 sm:px-6">
        <div className="mx-auto flex w-full max-w-[1320px] min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">{repository}{' '}
              <button type="button" aria-label={t('Open #{number} on GitHub', { number })} title={t('Open on GitHub')} onClick={onOpen}
                className="inline-flex cursor-pointer items-center gap-1.5 hover:text-foreground focus-visible:outline-ring">
                <span className="underline decoration-dotted underline-offset-4">#{number}</span>
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </button>
            </span>
            {status}
            <span className="ml-auto flex min-w-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">{t('Acting as')} <GitHubAccountName login={account} /></span>
          </div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1} title={title}
            className="line-clamp-3 wrap-anywhere text-lg leading-snug font-bold outline-none">{title}</h2>
          {metadata && <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">{metadata}</div>}
          <div className="mt-0.5 flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      </header>
      <Tabs defaultValue={defaultTab} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 px-4 pt-2 sm:px-6">
          <div className="mx-auto flex w-full max-w-[1320px] min-w-0 flex-wrap items-center justify-between gap-x-3">
            <TabsList aria-label={t('Detail sections')} className="h-8">
              {tabs.map(({ id, label }) => <TabsTrigger key={id} value={id} className="h-7 px-3">{label}</TabsTrigger>)}
            </TabsList>
            {tabAccessory}
          </div>
        </div>
        {tabs.map(({ id, content }) => (
          <TabsContent key={id} value={id}
            className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-scroll overscroll-contain py-3 pr-2 pl-4 mask-y-from-[calc(100%-12px)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pr-4 sm:pl-6">
            <div className="mx-auto flex w-full max-w-[1320px] min-w-0 flex-col gap-4">
              {feedback}
              <GitHubAccountContext.Provider value={account}>{content}</GitHubAccountContext.Provider>
            </div>
          </TabsContent>
        ))}
      </Tabs>
      {footer}
    </article>
  );
}

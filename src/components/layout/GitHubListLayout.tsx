import type { ReactNode, Ref } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface GitHubListLayoutProps<View extends string> {
  kind: 'Pull request' | 'Issue';
  titleId: string;
  title: string;
  Icon: LucideIcon;
  /** `attention` when the counted items need the user. */
  views: { key: View; label: string; Icon: LucideIcon; count?: number; attention?: boolean }[];
  view: View;
  onViewChange: (view: View) => void;
  toolbar: ReactNode;
  scrollRef: Ref<HTMLDivElement>;
  drawer: ReactNode;
  children: ReactNode;
}

/** The place of the detail drawer: over the list, below the toolbar. */
export const listDrawerClass = 'tile relative col-start-2 row-start-2 rounded-t-none border-t-0 bg-transparent';

export function GitHubListLayout<View extends string>({ kind, titleId, title, Icon, views, view, onViewChange, toolbar, scrollRef, drawer, children }: GitHubListLayoutProps<View>) {
  return (
    <section aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs value={view} orientation="vertical" onValueChange={(value) => onViewChange(value as View)}
        className="grid min-h-0 min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-x-2">
        {/* Each tile has its upper part here and its lower part in the row below. */}
        <header className="contents">
          <div className="tile rounded-b-none border-b-0">
            <h1 id={titleId} className="flex h-panel-bar items-center justify-center border-b-[1.5px] border-edge font-display text-[17px] font-extrabold xl:justify-start xl:px-4">
              <Icon aria-hidden="true" className="size-4.5 xl:hidden" />
              <span className="sr-only xl:not-sr-only">{title}</span>
            </h1>
          </div>
          <div className="tile flex min-w-0 items-center gap-2 rounded-b-none px-4">
            <span aria-hidden="true" className="mr-auto shrink-0 font-display text-[17px] font-extrabold">{views.find(({ key }) => key === view)?.label}</span>
            {toolbar}
          </div>
        </header>

        <aside aria-label={`${kind} navigation`} className="tile col-start-1 row-start-2 min-h-0 w-14 overflow-y-auto rounded-t-none border-t-0 p-1 xl:w-57 xl:p-2">
          <TabsList aria-label={`${kind} views`} className="flex h-auto w-full flex-col items-stretch gap-0.5 border-0 bg-transparent p-0">
            {views.map(({ key, label, Icon, count, attention }) => (
              <TabsTrigger key={key} value={key} title={label}
                className="h-auto min-h-8.5 flex-col justify-center gap-0.5 rounded-md px-1 py-1.5 text-left text-foreground hover:bg-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-selected:font-semibold xl:flex-row xl:justify-start xl:gap-2 xl:px-2 xl:py-0.5">
                <Icon aria-hidden="true" className="shrink-0" />
                <span className="sr-only xl:not-sr-only xl:flex-1">{label}</span>
                {count !== undefined && <Count attention={attention && count > 0}>{count}</Count>}
              </TabsTrigger>
            ))}
          </TabsList>
        </aside>

        {/* As wide as the text of a conversation: COLUMN less its padding. */}
        <TabsContent ref={scrollRef} value={view} className="tile col-start-2 row-start-2 grid min-h-0 min-w-0 grid-cols-[minmax(0,1320px)] content-start justify-center overflow-x-hidden overflow-y-auto rounded-t-none border-t-0 px-4 py-4 sm:px-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          {children}
        </TabsContent>

        {drawer}
      </Tabs>
    </section>
  );
}

const readFilters = ['Unread', 'Read', 'All'] as const;
export type ReadFilter = typeof readFilters[number];

export function matchesReadFilter(filter: ReadFilter, read: boolean) {
  return filter === 'All' || read === (filter === 'Read');
}

interface FilterButtonsProps<Filter extends string> {
  label: string;
  filters: readonly Filter[];
  value: Filter;
  disabled?: boolean;
  onChange: (value: Filter) => void;
}

export function ReadFilterButtons(props: Omit<FilterButtonsProps<ReadFilter>, 'filters'>) {
  return <FilterButtons filters={readFilters} {...props} />;
}

export function FilterButtons<Filter extends string>({ label, filters, value, disabled, onChange }: FilterButtonsProps<Filter>) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-md border-[1.5px] border-edge bg-code p-0.5">
      {filters.map((filter) => (
        <Button key={filter} variant={value === filter ? 'secondary' : 'ghost'} size="xs" className="h-6.5 rounded-sm"
          aria-pressed={value === filter} disabled={disabled} onClick={() => onChange(filter)}>
          {filter}
        </Button>
      ))}
    </div>
  );
}

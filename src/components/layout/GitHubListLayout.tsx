import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, FolderGit2, Mail, MailOpen, type LucideIcon } from 'lucide-react';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { navigateRows } from '@/lib/navigateRows';
import { useGitHubProjects } from '@/lib/queries';
import { cn } from '@/lib/utils';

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
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // On the page, because the command palette leaves the focus above the list.
    const onKeyDown = (event: KeyboardEvent) => navigateRows(event, section.current!, '[data-row]');
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <section ref={section} aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col">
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

export const dot = <span aria-hidden="true">·</span>;

/** Which cards of a list are folded. */
export function useFolds() {
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  return {
    folded,
    toggle: (key: string) => setFolded((old) => {
      const next = new Set(old);
      if (!next.delete(key)) next.add(key);
      return next;
    }),
  };
}
type Folds = ReturnType<typeof useFolds>;

export interface Selection {
  keys: Set<string>;
  /** Something in the list is selected, so every row shows its box. */
  active: boolean;
  onChange: (keys: string[], on: boolean) => void;
}

interface SelectBoxProps {
  label: string;
  keys: string[];
  selection: Selection;
  className?: string;
}

/** Selects the items of `keys`, or clears them. */
export function SelectBox({ label, keys, selection, className }: SelectBoxProps) {
  const count = keys.filter((key) => selection.keys.has(key)).length;
  const all = count > 0 && count === keys.length;
  return (
    <Checkbox aria-label={label} className={className} checked={all}
      ref={(input) => { if (input) input.indeterminate = count > 0 && !all; }}
      onChange={(event) => selection.onChange(keys, event.target.checked)} />
  );
}

/** The icon of a `group`. Its box takes the place under the pointer, with the focus and while something is selected. */
function SelectIcon({ icon, className, ...box }: SelectBoxProps & { icon: ReactNode }) {
  const selecting = box.selection.active;
  return (
    <label className={cn('relative z-1 -m-2 grid shrink-0 cursor-pointer place-items-center p-2 *:col-start-1 *:row-start-1', className)}>
      <span className={cn('pointer-events-none grid h-5 w-4.5 place-items-center transition-opacity motion-reduce:transition-none', selecting ? 'opacity-0' : 'group-hover:opacity-0 group-has-focus-visible:opacity-0')}>{icon}</span>
      <SelectBox {...box} className={cn('transition-opacity motion-reduce:transition-none', !selecting && 'opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100')} />
    </label>
  );
}

/** The icon of the project, or of the first one that has the repository. The lists show closed projects too. */
function RepositoryIcon({ repository, projectId }: { repository: string; projectId?: string }) {
  const project = useGitHubProjects().data?.find((item) => projectId ? item.id === projectId : item.repository.toLowerCase() === repository.toLowerCase());
  return project ? <ProjectIcon project={project} className="size-4.5 text-xs/none" /> : <FolderGit2 aria-hidden="true" className="size-4 text-muted-foreground" />;
}

interface RepositoryCardProps {
  noun: 'Issues' | 'Pull requests';
  repository: string;
  projectId?: string;
  /** The keys of its rows. */
  keys: string[];
  selection: Selection;
  /** The repositories or projects whose rows are folded. */
  folds: Folds;
  children: ReactNode;
}

/** The rows of a repository under a band that folds them. */
export function RepositoryCard({ noun, repository, projectId, keys, selection, folds, children }: RepositoryCardProps) {
  const expanded = !folds.folded.has(projectId ?? repository);
  const titleId = `${noun}-${projectId ?? repository}`.replace(' ', '-').toLowerCase();
  return (
    <section aria-labelledby={titleId} className="overflow-hidden rounded-lg border-[1.5px] border-edge bg-surface">
      <div className="group relative flex min-h-9 items-center gap-3 bg-code px-3 transition-colors motion-reduce:transition-none hover:bg-accent">
        <SelectIcon icon={<RepositoryIcon repository={repository} projectId={projectId} />} label={`Select all ${noun.toLowerCase()} in ${repository}`} keys={keys} selection={selection} />
        <h2 id={titleId} className="min-w-0 flex-1 text-sm font-semibold">
          <button type="button" data-row="" aria-expanded={expanded} onClick={() => folds.toggle(projectId ?? repository)}
            className="flex w-full min-w-0 cursor-pointer items-center gap-2 text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            <span className="wrap-anywhere">{repository}</span>
            <Count>{keys.length}</Count>
            <ChevronDown aria-hidden="true" className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? '' : '-rotate-90'}`} />
          </button>
        </h2>
      </div>
      {expanded && <ul aria-label={`${noun} in ${repository}`} className="flex flex-col divide-y divide-edge/30 border-t border-edge/30">{children}</ul>}
    </section>
  );
}

interface GitHubRowProps {
  /** Its place in the selection. */
  rowKey: string;
  /** The repository and the number. */
  name: string;
  label: string;
  icon: ReactNode;
  title: string;
  unread: boolean;
  /** Its details are on view. */
  open: boolean;
  selection: Selection;
  /** After the title. */
  titleNote?: ReactNode;
  metadata: ReactNode;
  /** At the end of the row, where the actions take its place. */
  summary?: ReactNode;
  actions: ReactNode;
  onOpen: (trigger: HTMLButtonElement) => void;
}

export function GitHubRow({ rowKey, name, label, icon, title, unread, open, selection, titleNote, metadata, summary, actions, onOpen }: GitHubRowProps) {
  return (
    <li className="group relative flex min-w-0 items-center gap-3 p-3 outline-edge transition-colors motion-reduce:transition-none hover:bg-muted has-checked:bg-selected has-aria-expanded:z-10 has-aria-expanded:bg-selected has-aria-expanded:outline-[1.5px]">
      <button type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-github-detail-trigger data-row=""
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => onOpen(event.currentTarget)} />
      <SelectIcon icon={icon} label={`Select ${name}`} keys={[rowKey]} selection={selection} className="self-start" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className={cn('wrap-anywhere text-sm', unread && 'font-bold')}>{title}</h3>
          {unread && <span role="img" aria-label="Unread" className="size-2.5 shrink-0 rounded-full border-[1.5px] border-edge bg-attention" />}
          {titleNote}
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">{metadata}</div>
      </div>
      <div className="grid shrink-0 items-center justify-items-end">
        {summary && <div className="col-start-1 row-start-1 flex items-center gap-3 text-xs text-muted-foreground transition-[opacity,visibility] motion-reduce:transition-none group-hover:invisible group-hover:opacity-0 group-has-focus-visible:invisible group-has-focus-visible:opacity-0">{summary}</div>}
        <div className="pointer-events-none relative col-start-1 row-start-1 flex gap-1 opacity-0 transition-opacity motion-reduce:transition-none group-hover:pointer-events-auto group-hover:opacity-100 group-has-focus-visible:pointer-events-auto group-has-focus-visible:opacity-100">{actions}</div>
      </div>
    </li>
  );
}

export function ReadButton({ unread, name, disabled, onClick }: { unread: boolean; name: string; disabled?: boolean; onClick: () => void }) {
  const Icon = unread ? MailOpen : Mail;
  return (
    <Tooltip content={unread ? 'Mark as read' : 'Mark as unread'}>
      <Button variant="muted" size="icon-sm" disabled={disabled} aria-label={`Mark ${name} as ${unread ? 'read' : 'unread'}`} onClick={onClick}>
        <Icon aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

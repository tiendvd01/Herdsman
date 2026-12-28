import { forwardRef, useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { ChevronDown, FolderGit2, LoaderCircle, Mail, MailOpen, RefreshCw, Search, TriangleAlert, type LucideIcon } from 'lucide-react';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { navigateRows } from '@/lib/navigateRows';
import { useGitHubProjects } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { t, type Text } from '@/lib/i18n';

interface GitHubListLayoutProps<View extends string> {
  kind: 'Pull request' | 'Issue';
  titleId: string;
  title: string;
  /** `attention` when the counted items need the user. */
  views: { key: View; label: Text; Icon: LucideIcon; count?: number; attention?: boolean }[];
  view: View;
  onViewChange: (view: View) => void;
  toolbar: ReactNode;
  scrollRef: Ref<HTMLDivElement>;
  drawer: ReactNode;
  children: ReactNode;
}

/** The place of the detail drawer: over the list, below the toolbar. */
export const listDrawerClass = 'col-start-1 row-start-2';

/** As wide as the text of a conversation: COLUMN less its padding. */
const column = 'grid grid-cols-[minmax(0,1320px)] justify-center pl-4';

export function GitHubListLayout<View extends string>({ kind, titleId, title, views, view, onViewChange, toolbar, scrollRef, drawer, children }: GitHubListLayoutProps<View>) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // On the page, because the command palette leaves the focus above the list.
    const onKeyDown = (event: KeyboardEvent) => navigateRows(event, section.current!, '[data-row]');
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <section ref={section} aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Tabs value={view} onValueChange={(value) => onViewChange(value as View)} className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)]">
        <header className={cn('@container pr-4', column)}>
          <div className="flex h-panel-bar min-w-0 items-center gap-3">
            <h1 id={titleId} className="shrink-0 text-lg font-bold">{title}</h1>
            <div className="glass shrink-0 rounded-full">
              <TabsList aria-label={t('{kind} views', { kind })} className="h-8 bg-transparent">
                {views.map(({ key, label, Icon, count, attention }) => (
                  <TabsTrigger key={key} value={key} title={t(label)} className="h-7 text-foreground hover:bg-accent aria-selected:hover:bg-selected">
                    <Icon aria-hidden="true" className="shrink-0" />
                    <span className="sr-only @5xl:not-sr-only">{t(label)}</span>
                    {count !== undefined && <Count attention={attention && count > 0}>{count}</Count>}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-2">{toolbar}</div>
          </div>
        </header>

        {/* What scrolls out fades, and all of it does under details that cover it. */}
        <TabsContent ref={scrollRef} value={view} className={cn(column, 'col-start-1 row-start-2 min-h-0 min-w-0 content-start overflow-x-hidden overflow-y-scroll pt-3 pr-2 pb-4 mask-y-from-[calc(100%-12px)] transition-opacity motion-reduce:transition-none has-[~[data-covers]]:opacity-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}>
          {children}
        </TabsContent>

        {drawer}
      </Tabs>
    </section>
  );
}

export const ListSearch = forwardRef<HTMLInputElement, ComponentProps<typeof Input>>(function ListSearch(props, ref) {
  return (
    <div className="glass w-64 min-w-0 rounded-full">
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input ref={ref} type="search" className="h-8 rounded-full bg-transparent pl-8" {...props} />
    </div>
  );
});

export function RefreshButton({ busy, disabled, onClick }: { busy: boolean; disabled?: boolean; onClick: () => void }) {
  const label = busy ? t('Refreshing…') : t('Refresh');
  return (
    <Button variant="glass" size="icon" className="shrink-0" aria-label={label} title={label} disabled={busy || disabled} onClick={onClick}>
      <RefreshCw aria-hidden="true" className={busy ? 'motion-safe:animate-spin' : undefined} />
    </Button>
  );
}

/** What stands in the place of the list. */
export function ListMessage({ Icon, role, className, children }: { Icon: LucideIcon; role?: string; className?: string; children: ReactNode }) {
  return (
    <Empty role={role} className="min-h-[60vh] justify-center">
      <EmptyMedia className={className}><Icon aria-hidden="true" /></EmptyMedia>
      <EmptyDescription className="max-w-100 text-sm wrap-anywhere">{children}</EmptyDescription>
    </Empty>
  );
}

interface ListStateProps {
  /** There is a list, so this is only a line above it. */
  listed: boolean;
  children: ReactNode;
}

export function ListLoading({ listed, children }: ListStateProps) {
  return listed ? <p role="status" className="text-sm text-muted-foreground">{children}</p>
    : <ListMessage role="status" Icon={LoaderCircle} className="motion-safe:animate-spin">{children}</ListMessage>;
}

export function ListError({ listed, children }: ListStateProps) {
  return listed ? <Alert><AlertDescription>{children}</AlertDescription></Alert>
    : <ListMessage role="alert" Icon={TriangleAlert} className="bg-failed/15 text-st-error">{children}</ListMessage>;
}

const readFilters = ['Unread', 'Read', 'All'] as const;
export type ReadFilter = typeof readFilters[number];

export function matchesReadFilter(filter: ReadFilter, read: boolean) {
  return filter === 'All' || read === (filter === 'Read');
}

interface FilterButtonsProps<Filter extends Text> {
  label: string;
  filters: readonly Filter[];
  value: Filter;
  disabled?: boolean;
  onChange: (value: Filter) => void;
}

export function ReadFilterButtons(props: Omit<FilterButtonsProps<ReadFilter>, 'filters'>) {
  return <FilterButtons filters={readFilters} {...props} />;
}

export function FilterButtons<Filter extends Text>({ label, filters, value, disabled, onChange }: FilterButtonsProps<Filter>) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-full bg-surface p-0.5">
      {filters.map((filter) => (
        <Button key={filter} variant={value === filter ? 'secondary' : 'ghost'} size="xs" aria-pressed={value === filter}
          disabled={disabled} onClick={() => onChange(filter)}>
          {t(filter)}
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

/** The rows of a repository under a head that folds them. */
export function RepositoryCard({ noun, repository, projectId, keys, selection, folds, children }: RepositoryCardProps) {
  const expanded = !folds.folded.has(projectId ?? repository);
  const titleId = `${noun}-${projectId ?? repository}`.replace(' ', '-').toLowerCase();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-0.5 rounded-2xl bg-card p-1.5">
      <div className="group relative flex min-h-9 items-center gap-3 rounded-lg px-2 transition-colors motion-reduce:transition-none hover:bg-accent">
        <SelectIcon icon={<RepositoryIcon repository={repository} projectId={projectId} />} label={t('Select all {noun} in {repository}', { noun: t(noun).toLowerCase(), repository })} keys={keys} selection={selection} />
        <h2 id={titleId} className="min-w-0 flex-1 text-sm font-semibold">
          <button type="button" data-row="" aria-expanded={expanded} onClick={() => folds.toggle(projectId ?? repository)}
            className="flex w-full min-w-0 cursor-pointer items-center gap-2 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            <span className="wrap-anywhere">{repository}</span>
            <Count>{keys.length}</Count>
            <ChevronDown aria-hidden="true" className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? '' : '-rotate-90'}`} />
          </button>
        </h2>
      </div>
      {expanded && <ul aria-label={t('{noun} in {repository}', { noun: t(noun), repository })} className="flex flex-col gap-0.5">{children}</ul>}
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

/** Keeps the texts of a row at 4.5:1 over a bright desktop, which shows through the window, the card and the row: a row that stands out has them in the main colour. */
const readable = 'hover:[&_.text-muted-foreground]:text-foreground has-checked:[&_:is(.text-muted-foreground,.rounded-full)]:text-foreground has-aria-expanded:[&_:is(.text-muted-foreground,.rounded-full)]:text-foreground';
/** The same for a chip, by a layer between its tint and its text. */
const readableChips = '[&_.rounded-full]:bg-[image:linear-gradient(var(--layer),var(--layer))] [--layer:color-mix(in_srgb,var(--card)_40%,transparent)] dark:[--layer:var(--code)]';

export function GitHubRow({ rowKey, name, label, icon, title, unread, open, selection, titleNote, metadata, summary, actions, onOpen }: GitHubRowProps) {
  return (
    <li className={cn('group relative flex min-w-0 items-center gap-3 rounded-lg p-2 transition-colors motion-reduce:transition-none hover:bg-accent has-checked:bg-selected has-aria-expanded:bg-selected forced-colors:has-aria-expanded:outline-2', readable)}>
      <button type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} data-github-detail-trigger data-row=""
        className="absolute inset-0 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => onOpen(event.currentTarget)} />
      <SelectIcon icon={icon} label={t('Select {name}', { name })} keys={[rowKey]} selection={selection} className="self-start" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <h3 className={cn('wrap-anywhere text-sm', unread && 'font-bold')}>{title}</h3>
          {unread && <span role="img" aria-label={t('Unread')} className="size-2 shrink-0 rounded-full bg-attention" />}
          {titleNote}
        </div>
        <div className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground', readableChips)}>{metadata}</div>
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
    <Tooltip content={unread ? t('Mark as read') : t('Mark as unread')}>
      <Button variant="muted" size="icon-sm" disabled={disabled} aria-label={unread ? t('Mark {name} as read', { name }) : t('Mark {name} as unread', { name })} onClick={onClick}>
        <Icon aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

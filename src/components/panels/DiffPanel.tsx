// The Diff tab: what is not committed, what the branch changed or what one commit changed, with notes on its lines for the agent.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, FileDiff, FolderTree, GitBranch, GitCommitHorizontal, MessageSquarePlus, RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { appendComposerDraft } from '@/components/composer/Composer';
import { Diff, DiffStat } from '@/components/conversation/Diff';
import { FilePath } from '@/components/files/FilePath';
import { fileIcon, filePanelHeader, fileRow, gitStatusMarker, gitStatusPresentation } from '@/components/files/fileRows';
import { gitIndexAreaLabel, parsePatch, type GitPatchLine } from '@/components/files/gitPatch';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { SearchList } from '@/components/session/PlacePicker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/spinner';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api, errMsg, type GitIndexArea } from '@/lib/api';
import { navigateRows } from '@/lib/navigateRows';
import { qk } from '@/lib/queries';
import { useNewSessionChats } from '@/lib/sessions';
import type { BranchInfo, Folder, GitChange, Session, SessionStatus } from '@/lib/types';
import { cn, timeAgo, timeShort } from '@/lib/utils';
import { usePanelStore, type DiffScope, type DiffTab } from '@/stores/usePanelStore';
import { useSessionStore, type SessionView } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { ChangedDirectoryRows, changedFileRow, groupChangedFiles, inTreeOrder } from './ChangedDirectoryRows';
import { GitRemoteControls, useGitRemoteStatus, type WorktreePullsByProject } from './GitRemoteControls';
import { t, translated } from '@/lib/i18n';

const AREAS = ['conflicts', 'staged', 'unstaged'] as const;
const UNCOMMITTED: DiffScope = { kind: 'uncommitted' };
/** A file with more changed lines than this starts folded, because all its lines are drawn at once. */
const LARGE = 1500;

type Change = GitChange & { area?: GitIndexArea };

const changeKey = ({ path, area }: Pick<Change, 'path' | 'area'>) => JSON.stringify([area, path]);

interface NoteTarget {
  path: string;
  /** Which version of the file, such as "Staged" or "vs main". */
  place: string;
  side: 'old' | 'new';
  line: number;
  excerpt: string;
}

interface ReviewNote extends NoteTarget {
  comment: string;
}

function noteKey({ path, place, side, line, excerpt }: NoteTarget) {
  return JSON.stringify([path, place, side, line, excerpt]);
}

/** In English, for the agent. */
const noteLocation = ({ path, place, side, line }: NoteTarget) => `${path}:${line} (${place}, ${side} line)`;
/** The same for the user. */
const noteLabel = ({ path, place, side, line }: NoteTarget) =>
  t('{path}:{line} ({place}, {side})', { path, line, place: translated(place), side: side === 'old' ? t('old line') : t('new line') });

// The notes of each session, and of the new session chats of a project, stay in memory until sent, also while their tab is closed.
const emptyNotes = new Map<string, ReviewNote>();
const useReviewNotes = create<Map<string, Map<string, ReviewNote>>>(() => new Map());

function updateNotes(view: string, update: (notes: Map<string, ReviewNote>) => void) {
  useReviewNotes.setState((all) => {
    const notes = new Map(all.get(view));
    update(notes);
    return new Map(all).set(view, notes);
  }, true);
}

export function resetReviewNotes() {
  useReviewNotes.setState(new Map(), true);
}

function canOpenAgentDraft(view: Pick<SessionView, 'closed' | 'error'> | undefined, status: SessionStatus | undefined) {
  return !view?.error && (!view?.closed || status === 'done' || status === 'error');
}

/** The changes of a scope, in the order of the tree. `base` is what a branch is compared with, undefined while that is not known. */
function useChanges(folder: Folder, scope: DiffScope, base: string | undefined, enabled: boolean) {
  const against = scope.kind === 'commit' ? scope.id : scope.kind === 'branch' ? base : '';
  return useQuery({
    queryKey: [...qk.gitDiff(folder.path), 'changes', scope.kind, against],
    queryFn: async (): Promise<Change[] | null> => {
      if (scope.kind === 'commit') return inTreeOrder(await api.commitChanges(folder, scope.id));
      if (scope.kind === 'branch') return inTreeOrder(await api.branchChanges(folder, base!));
      const status = await api.gitIndexStatus(folder);
      return status && AREAS.flatMap((area) => inTreeOrder(status[area]).map((change) => ({ ...change, area })));
    },
    enabled: enabled && against !== undefined,
    // A commit stays as it is.
    refetchInterval: scope.kind === 'commit' ? false : 5000,
  });
}

const count = (changes: Change[]) => new Set(changes.map(({ path }) => path)).size;
export const files = (count: number) => count === 1 ? t('1 file') : t('{count} files', { count });
const total = (changes: Change[], side: 'added' | 'deleted') => changes.reduce((sum, change) => sum + (change[side] ?? 0), 0);

/** What is not committed, counted as the Diff tab does: null outside of a repository, undefined while it loads. */
export function useUncommitted(folder: Folder) {
  const { data } = useChanges(folder, UNCOMMITTED, undefined, true);
  return data && { files: count(data), added: total(data, 'added'), deleted: total(data, 'deleted') };
}

/** `session` is null for a new session chat. */
export function DiffPanel({ view, tab: { scope, target }, folder, session, visible, pullRequestsByProject }: {
  view: string;
  tab: DiffTab;
  folder: Folder;
  session: Session | null | undefined;
  visible: boolean;
  pullRequestsByProject?: WorktreePullsByProject;
}) {
  const qc = useQueryClient();
  const treeOpen = useUiStore((s) => s.diffTree);
  const { data: branches, error: branchError } = useQuery({
    queryKey: qk.branches(folder.projectId), queryFn: () => api.gitBranches(folder), enabled: visible,
  });
  const base = (scope.kind === 'branch' && scope.base) || branches?.default_base || undefined;
  const { data: changes, error: changesError, isFetching } = useChanges(folder, scope, base, visible);
  const error = changesError ?? (scope.kind === 'branch' && !base ? branchError : null);
  const { data: remote } = useGitRemoteStatus(visible ? folder : null);
  const list = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<string>();
  const setScope = (scope: DiffScope) => usePanelStore.getState().setScope(view, scope);

  useEffect(() => { if (target) setJump(changeKey(target)); }, [target]);
  useEffect(() => {
    const section = jump && [...list.current!.children].find((element) => (element as HTMLElement).dataset.change === jump) as HTMLDetailsElement | undefined;
    if (!section) return;
    section.open = true;
    list.current!.scrollTop = section.offsetTop;
    setJump(undefined);
  }, [jump, changes]);

  const noBase = scope.kind === 'branch' && !!branches && !base;
  return (
    <>
      <header className={filePanelHeader}>
        <ScopePicker folder={folder} scope={scope} base={branches?.default_base} onPick={setScope} />
        {scope.kind === 'branch' && base && <BasePicker folder={folder} branches={branches} base={base} onPick={(base) => setScope({ kind: 'branch', base })} />}
        {changes && changes.length > 0 && !error && (
          <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            {files(count(changes))} <DiffStat add={total(changes, 'added')} del={total(changes, 'deleted')} />
          </span>
        )}
        <span className="flex-1" />
        <Button variant="muted" size="icon-sm" className="shrink-0" aria-label={t('Refresh changes')} title={t('Refresh changes')} disabled={isFetching}
          onClick={() => {
            for (const queryKey of [qk.gitDiff(folder.path), qk.gitHistory(folder.path), qk.branches(folder.projectId), ['git-remote-status', folder.path]]) {
              void qc.invalidateQueries({ queryKey });
            }
          }}>
          <RefreshCw aria-hidden="true" className={cn(isFetching && 'animate-spin')} />
        </Button>
        <Button variant={treeOpen ? 'secondary' : 'muted'} size="icon-sm" className="hidden shrink-0 @lg:inline-flex" aria-label={t('Changed files')}
          aria-pressed={treeOpen} title={treeOpen ? t('Hide changed files') : t('Show changed files')} onClick={() => useUiStore.getState().toggleDiffTree()}>
          <FolderTree aria-hidden="true" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        {/* The list keeps the place of the reader itself, see ChangedFile. */}
        <div key={JSON.stringify([scope, base])} ref={list} data-page-keys="" className="relative min-h-0 min-w-0 flex-1 space-y-2 overflow-auto px-2 pb-2 [overflow-anchor:none]">
          {noBase ? <Nothing>{t('This repository has no branch to compare with.')}</Nothing>
            : error ? <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>
            : changes === undefined ? <p role="status" className="flex items-center gap-2 p-1 text-xs text-muted-foreground"><Spinner />{t('Loading changes…')}</p>
            : changes === null ? <Nothing>{t('This folder is not in a Git repository.')}</Nothing>
            : changes.length ? changes.map((change) => (
              <ChangedFile key={changeKey(change)} view={view} folder={folder} scope={scope} base={base} change={change} list={list} />
            ))
            : scope.kind === 'uncommitted' ? (
              <Nothing>
                {t('Everything is committed.')}
                {base && <Button variant="outline" size="xs" onClick={() => setScope({ kind: 'branch', base: '' })}>{t('Compare with {base}', { base })}</Button>}
              </Nothing>
            )
            : <Nothing>{scope.kind === 'branch' ? t('Nothing changed since {base}.', { base: base ?? '' }) : t('This commit changed no files.')}</Nothing>}
        </div>
        {treeOpen && !error && changes && changes.length > 0 && (
          <section aria-label={t('Changed files')} className="hidden w-52 shrink-0 overflow-auto pr-2 pb-2 @lg:block">
            <ChangedTree changes={changes} onPick={setJump} />
          </section>
        )}
      </div>
      <ReviewNotes view={view} projectId={folder.projectId} session={session} />
      {remote && <GitRemoteControls key={folder.path} folder={folder} status={remote} pullRequestsByProject={pullRequestsByProject} />}
    </>
  );
}

function Nothing({ children }: { children: React.ReactNode }) {
  return <Empty><EmptyHeader><EmptyDescription className="flex flex-col items-center gap-2">{children}</EmptyDescription></EmptyHeader></Empty>;
}

function ScopePicker({ folder, scope, base, onPick }: { folder: Folder; scope: DiffScope; base?: string | null; onPick: (scope: DiffScope) => void }) {
  const [open, setOpen] = useState(false);
  const { data: uncommitted } = useChanges(folder, UNCOMMITTED, undefined, open);
  const { data: history, isPending, error } = useQuery({ queryKey: qk.gitHistory(folder.path), queryFn: () => api.gitHistory(folder), enabled: open });
  const item = (value: string, Icon: typeof FileDiff, name: React.ReactNode, note: React.ReactNode, scope: DiffScope) => (
    <DropdownMenuRadioItem key={value} value={value} onSelect={() => onPick(scope)}>
      <Icon aria-hidden="true" className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="max-w-32 shrink-0 truncate text-muted-foreground">{note}</span>
      <Check aria-hidden="true" className={cn('shrink-0', value !== shown && 'invisible')} />
    </DropdownMenuRadioItem>
  );
  const shown = scope.kind === 'commit' ? scope.id : scope.kind;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="xs" className="min-w-0 shrink">
          <span className="sr-only">{t('Changes:')} </span>
          {scope.kind === 'commit' ? <CommitName {...scope} /> : <span className="truncate">{scope.kind === 'branch' ? t('Branch') : t('Uncommitted')}</span>}
          <ChevronDown aria-hidden="true" className="size-3.5!" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-80">
        <DropdownMenuRadioGroup value={shown}>
          {item('uncommitted', FileDiff, t('Uncommitted'), uncommitted && files(count(uncommitted)), UNCOMMITTED)}
          {base && item('branch', GitBranch, t('Branch'), t('vs {base}', { base }), { kind: 'branch', base: '' })}
          <DropdownMenuSeparator />
          <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
            {history?.truncated ? t('Latest {count} commits', { count: history.commits.length }) : t('Commits')}
          </p>
          {isPending || error || !history?.commits.length ? (
            <DropdownMenuItem disabled>{isPending ? t('Loading commits…') : error ? errMsg(error) : t('No commits yet')}</DropdownMenuItem>
          ) : history.commits.map(({ id, short_id: shortId, subject, time }) =>
            item(id, GitCommitHorizontal, <CommitName shortId={shortId} subject={subject} />, <time dateTime={new Date(time).toISOString()} title={timeAgo(time)}>{timeShort(time)}</time>,
              { kind: 'commit', id, shortId, subject }))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CommitName({ shortId, subject }: { shortId: string; subject: string }) {
  return <span className="truncate" title={subject}><code className="mr-2 text-muted-foreground">{shortId}</code>{subject || t('(No subject)')}</span>;
}

/** The branch that the current one is compared with. */
function BasePicker({ folder, branches, base, onPick }: { folder: Folder; branches?: BranchInfo; base: string; onPick: (base: string) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const { data: remotes = [], isError } = useQuery({
    queryKey: qk.remoteBranches(folder.projectId), queryFn: () => api.gitRemoteBranches(folder.projectId), enabled: open, retry: false,
  });
  const local = branches?.branches ?? [];
  const names = [...new Set([branches?.default_base ?? base, ...remotes, ...local])];
  const pick = (name: string) => {
    onPick(name === branches?.default_base ? '' : name);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="xs" className="min-w-0 shrink" title={t('Compare with another branch')}>
          <span className="truncate">{t('vs {base}', { base })}</span>
          <ChevronDown aria-hidden="true" className="size-3.5!" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={t('Compare with another branch')} className="flex w-80 flex-col gap-2 p-3">
        <SearchList label={t('Compare with')} listLabel={t('Branches')} placeholder={t('Search branches')} value=""
          hint={isError ? t('Could not load remote branches.') : t('Shows what this branch changed since it left that one.')}
          options={names.map((name) => ({
            key: name, label: name, icon: GitBranch, value: name, note: name === branches?.default_base ? t('Default') : local.includes(name) ? t('Local') : t('Remote'),
          }))}
          onType={(text) => setTyped(text.trim().toLowerCase())} onPick={pick}
          onEnter={() => { const found = names.find((name) => name.toLowerCase().includes(typed)); if (found) pick(found); }} />
      </PopoverContent>
    </Popover>
  );
}

function ChangedTree({ changes, onPick }: { changes: Change[]; onPick: (key: string) => void }) {
  const renderFile = (change: Change) => {
    const { path, status } = change;
    const name = path.slice(path.lastIndexOf('/') + 1);
    const { marker, label, className } = gitStatusPresentation(status);
    return (
      <li key={'file:' + path} className="h-[32px]">
        <Button variant="ghost" size="xs" title={path} aria-label={t('Changes for {path}, Git status {status}: {label}', { path, status, label })}
          onClick={() => onPick(changeKey(change))} className={cn(changedFileRow, fileRow)}>
          <img src={materialFileIcon(name, false)} alt="" className={fileIcon} />
          <TruncatedText className="min-w-0 flex-1 truncate text-left">{name}</TruncatedText>
          <span aria-hidden="true" className={cn(gitStatusMarker, className)}>{marker}</span>
        </Button>
      </li>
    );
  };
  return [undefined, ...AREAS].map((area) => {
    const files = changes.filter((change) => change.area === area);
    const title = area && `${t(gitIndexAreaLabel[area])} (${files.length})`;
    return files.length > 0 && (
      <div key={title ?? 'all'}>
        {title && <h3 className="flex min-h-7 items-center px-2 text-xs font-medium text-muted-foreground">{title}</h3>}
        <ul aria-label={title ?? t('Files')} onKeyDown={(event) => navigateRows(event, event.currentTarget)}>
          <ChangedDirectoryRows directory={groupChangedFiles(files)} renderFile={renderFile} />
        </ul>
      </div>
    );
  });
}

/** The notes that wait to be sent, over the button that puts them into the message box of the session. */
function ReviewNotes({ view, projectId, session }: { view: string; projectId: string; session: Session | null | undefined }) {
  const notes = useReviewNotes((all) => all.get(view) ?? emptyNotes);
  const liveStatus = useUiStore((state) => session ? state.statuses[session.id]?.state : undefined);
  const chat = useNewSessionChats(projectId).current;
  const starting = useUiStore((state) => !!state.newSessions[chat]?.startedAt);
  const agent = useSessionStore(useShallow((state) => {
    const current = session ? state.sessions[session.id] : undefined;
    return current && { closed: current.closed, error: current.error, status: current.status };
  }));
  const canDraft = session
    ? session.engine !== 'echo' && canOpenAgentDraft(agent, liveStatus ?? agent?.status ?? session.status)
    : session === null && !starting;

  function addToDraft() {
    const body = Array.from(notes.values(), (note) =>
      `- ${noteLocation(note)}\n  Code: ${JSON.stringify(note.excerpt)}\n  Note: ${note.comment}`).join('\n\n');
    appendComposerDraft(session ? view : chat, `Please address these Git review notes:\n\n${body}`);
    updateNotes(view, (notes) => notes.clear());
    // The message box can be under the panel.
    useUiStore.getState().setPanelMaximized(false);
  }

  if (!notes.size) return null;
  return (
    <footer className="flex shrink-0 flex-wrap items-end justify-end gap-2 p-2">
      <ul aria-label={t('Review notes')} className="max-h-32 min-w-60 flex-1 space-y-2 overflow-auto text-xs">
        {Array.from(notes, ([key, note]) => (
          <li key={key} className="flex min-w-0 items-start gap-2 rounded-lg bg-surface p-2">
            <div className="min-w-0 flex-1 break-words">
              <span className="font-mono text-muted-foreground">{noteLabel(note)}</span>
              <p className="whitespace-pre-wrap">{note.comment}</p>
            </div>
            <Button size="xs" variant="ghost" aria-label={t('Remove note for {note}', { note: noteLabel(note) })}
              onClick={() => updateNotes(view, (notes) => notes.delete(key))}>{t('Remove')}</Button>
          </li>
        ))}
      </ul>
      {!canDraft && <p className="text-xs text-muted-foreground">{t('This thread cannot take the notes now.')}</p>}
      <Button disabled={!canDraft} onClick={addToDraft}>{t('Add notes to agent draft')}</Button>
    </footer>
  );
}

/** Whether the element is, or was, near the part of the list that is on view. */
function useNear(element: RefObject<Element>, list: RefObject<Element>) {
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true);
    }, { root: list.current, rootMargin: '1000px 0px' });
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [near]);
  return near;
}

const targetOf = ({ oldLine, newLine, text }: GitPatchLine, path: string, place: string): NoteTarget | undefined => {
  const line = newLine ?? oldLine;
  return line === undefined ? undefined : { path, place, side: newLine === undefined ? 'old' : 'new', line, excerpt: text };
};

const ChangedFile = memo(function ChangedFile({ view, folder, scope, base, change, list }: {
  view: string;
  folder: Folder;
  scope: DiffScope;
  base: string | undefined;
  change: Change;
  list: RefObject<HTMLDivElement>;
}) {
  const { path, original, area, added, deleted, version } = change;
  const place = area ? gitIndexAreaLabel[area] : scope.kind === 'commit' ? scope.shortId : `vs ${base}`;
  const section = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState((added ?? 0) + (deleted ?? 0) <= LARGE);
  const near = useNear(section, list);
  const [target, setTarget] = useState<NoteTarget>();
  const [comment, setComment] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const { data, isPending, error } = useQuery({
    queryKey: [...qk.gitDiff(folder.path), 'file', place, path, version],
    queryFn: () => scope.kind === 'commit' ? api.commitFileDiff(folder, scope.id, path, original ?? undefined)
      : scope.kind === 'branch' ? api.branchFileDiff(folder, base!, path, original ?? undefined)
      : api.gitIndexDiff(folder, path, area!),
    enabled: open && near,
    placeholderData: keepPreviousData,
    // The version tells when it is another one.
    staleTime: Infinity,
  });
  const lines = useMemo(() => parsePatch(data ?? ''), [data]);
  const noted = useReviewNotes((all) => [...all.get(view)?.values() ?? []]
    .filter((note) => note.path === path && note.place === place).map(noteKey).join('\n'));
  const at = target ? lines.findIndex((line) => {
    const found = targetOf(line, path, place);
    return found && noteKey(found) === noteKey(target);
  }) : -1;
  useEffect(() => { if (target) editor.current?.focus({ preventScroll: true }); }, [target]);

  // WebKit does not keep the place of the reader when something above it grows.
  const height = useRef(0);
  useLayoutEffect(() => {
    const { offsetTop, offsetHeight } = section.current!;
    if (!offsetHeight) return;
    // Null on the first render of the list, which starts at the top.
    const scroller = list.current;
    if (scroller && offsetTop + height.current < scroller.scrollTop) scroller.scrollTop += offsetHeight - height.current;
    height.current = offsetHeight;
  }, [lines, open, at]);

  const lineControl = useCallback((index: number) => {
    const anchor = targetOf(lines[index], path, place);
    if (!anchor) return <span className="inline-block w-[7ch]" aria-hidden="true" />;
    const key = noteKey(anchor);
    const label = noted.split('\n').includes(key) ? t('Edit note for {place}', { place: noteLabel(anchor) }) : t('Add note for {place}', { place: noteLabel(anchor) });
    return (
      <button type="button" className="mr-1 inline-flex w-[6ch] items-center justify-end gap-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        title={label} aria-label={label} onClick={() => {
          setTarget(anchor);
          setComment(useReviewNotes.getState().get(view)?.get(key)?.comment ?? '');
        }}>
        {anchor.line}<MessageSquarePlus aria-hidden="true" className="size-3 shrink-0" />
      </button>
    );
  }, [lines, path, place, noted, view]);

  const form = target && (
    <form className="flex flex-col gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (!comment.trim()) return;
      updateNotes(view, (notes) => notes.set(noteKey(target), { ...target, comment: comment.trim() }));
      setTarget(undefined);
    }}>
      <textarea ref={editor} value={comment} onChange={(event) => setComment(event.target.value)}
        aria-label={t('Review note for {target}', { target: noteLabel(target) })} placeholder={t('Review note')}
        className="min-h-14 w-full rounded-lg bg-surface p-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      <div className="flex justify-end gap-1">
        <Button type="button" size="xs" variant="ghost" onClick={() => setTarget(undefined)}>{t('Cancel')}</Button>
        <Button type="submit" size="xs" disabled={!comment.trim()}>{t('Save note')}</Button>
      </div>
    </form>
  );

  return (
    <details ref={section} data-change={changeKey(change)} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/file overflow-clip rounded-xl">
      <summary title={original ? `${original} → ${path}` : path}
        className="sticky top-0 z-10 flex cursor-pointer list-none items-center gap-2 bg-surface px-3 py-2 text-xs backdrop-blur-xl hover:bg-secondary focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open/file:rotate-90" />
        <img src={materialFileIcon(path.slice(path.lastIndexOf('/') + 1), false)} alt="" className={fileIcon} />
        <FilePath path={path} />
        {original && <span className="min-w-0 truncate text-muted-foreground">{t('from {original}', { original })}</span>}
        {area && <span className="shrink-0 text-muted-foreground">{translated(place)}</span>}
        <span className="flex-1" />
        {added !== null && deleted !== null && <DiffStat add={added} del={deleted} />}
      </summary>
      {open && (
        <div className="bg-code [&_pre]:bg-transparent">
          {error ? <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>
            // About as high as the changes, so that the list moves little when they come.
            : isPending ? <div role="status" className="p-2 text-content-code" style={{ minHeight: `${((added ?? 0) + (deleted ?? 0)) * 1.7}em` }}><Spinner label={t('Loading changes')} /></div>
            : lines.length ? <Diff file={path} original={original ?? undefined} lines={lines} maxHeight={100000} bare lineControl={lineControl}
              belowLine={(index) => index === at ? form : undefined} />
            : <p className="p-3 text-xs text-muted-foreground">{t('No changes to display.')}</p>}
          {/* The line can go while the user writes about it. */}
          {at < 0 && form && <div className="p-2">{form}</div>}
        </div>
      )}
    </details>
  );
});

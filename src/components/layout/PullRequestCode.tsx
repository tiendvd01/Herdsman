import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { ChevronRight, MessageSquarePlus } from 'lucide-react';
import { Diff, DiffStat } from '@/components/conversation/Diff';
import { gitStatusMarker, gitStatusPresentation } from '@/components/files/fileRows';
import { parsePatch, type GitPatchLine } from '@/components/files/gitPatch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Kept } from '@/components/ui/kept';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type GitHubItemAction, type PullItem, type PullRequestFile } from '@/lib/api';
import { cn } from '@/lib/utils';
import { GitHubDetailLink, GitHubDetailMarkdown } from './GitHubDetailMarkdown';
import { textarea, useCommentDraft, useCommentDrafts, type Control } from './GitHubItem';
import { Disclosure, Metadata, type PullRequestActivity, type Thread } from './PullRequestActivity';
import { t } from '@/lib/i18n';

const statusCodes: Record<string, string> = { added: 'A', removed: 'D', renamed: 'R', copied: 'C' };

/** For the editor only: this changes at each refresh, and as a prop it would render every file again. */
const PullControl = createContext<Control<PullItem>>(undefined!);

/** The open editor, in a file of the commit `head`. `name` is that of its unsent text: a place, or the id of a thread. */
type Editor = { head: string; path: string; name: string };

/** Where GitHub puts a comment on a line. The header of a hunk has no place. */
function placeOf(path: string, { kind, oldLine, newLine }: GitPatchLine) {
  const side = kind === 'del' ? 'LEFT' as const : 'RIGHT' as const;
  const line = kind === 'del' ? oldLine : newLine;
  return line === undefined ? undefined : { side, line, name: `${path}:${side}:${line}` };
}

const threadsAt = ({ oldLine, newLine }: GitPatchLine, threads: Thread[] = []) =>
  threads.filter(({ line, diffSide }) => line && line === (diffSide === 'LEFT' ? oldLine : newLine));

function CommentEditor({ label, name, action, onClose }: {
  label: string;
  /** The name of the unsent text within the pull request. */
  name: string;
  action: (body: string) => GitHubItemAction;
  onClose: () => void;
}) {
  const control = useContext(PullControl);
  const { repository, number, item, busy } = control;
  const editor = useRef<HTMLTextAreaElement>(null);
  const opener = useRef(document.activeElement);
  // The user may have closed this one, and opened another, before GitHub answers.
  const { draft, field, send } = useCommentDraft(control, `${repository}#${number}:${name}`, action, () => { if (editor.current) onClose(); });
  useEffect(() => {
    editor.current?.focus();
    return () => {
      if (document.activeElement === document.body && opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
    };
  }, []);
  return (
    <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => {
      event.preventDefault();
      void send();
    }}>
      <textarea ref={editor} aria-label={label} rows={4} className={textarea} {...field} />
      <div className="flex justify-end gap-1">
        <Button size="xs" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button type="submit" size="xs" variant="outline" disabled={!item || busy || !draft.trim()}>{t('Comment')}</Button>
      </div>
    </form>
  );
}

function LineThread({ thread, replying, onReply, onClose }: { thread: Thread; replying: boolean; onReply: () => void; onClose: () => void }) {
  return (
    <Disclosure startsOpen={!thread.isResolved} onToggle={(event) => {
      if (!event.currentTarget.open && replying) onClose();
    }} summary={
      <>
        <Badge variant={thread.isResolved ? 'success' : 'warn'}>{thread.isResolved ? t('Resolved') : t('Unresolved')}</Badge>
        <span className="text-muted-foreground">{thread.comments.length === 1 ? t('1 comment') : t('{count} comments', { count: thread.comments.length })}</span>
      </>
    }>
      {thread.comments.map((comment) => (
        <article key={comment.id} className="flex min-w-0 flex-col gap-2 not-first:border-t not-first:border-border not-first:pt-2">
          <Metadata author={comment.author} date={comment.createdAt} />
          <GitHubDetailMarkdown body={comment.body} />
        </article>
      ))}
      <Button size="xs" variant="outline" className="self-start" hidden={replying} onClick={onReply}>{t('Reply')}</Button>
      {replying && <CommentEditor label={t('Reply')} name={thread.id} action={(body) => ({ type: 'reply', thread: thread.id, body })} onClose={onClose} />}
    </Disclosure>
  );
}

const ChangedFile = memo(function ChangedFile({ file, head, startsOpen, threads, editing, onEdit }: {
  file: PullRequestFile;
  head: string;
  startsOpen: boolean;
  threads?: Thread[];
  /** The name of the open editor when it is in this file. */
  editing?: string;
  onEdit: (editor?: Editor) => void;
}) {
  const { filename, previous_filename: original, status, additions, deletions, patch } = file;
  const [open, setOpen] = useState(startsOpen);
  const lines = useMemo(() => parsePatch(patch ?? ''), [patch]);
  const { marker, label, className } = gitStatusPresentation(statusCodes[status] ?? 'M');
  const edit = useCallback((name: string) => onEdit({ head, path: filename, name }), [head, filename, onEdit]);
  const close = () => onEdit();
  const lineControl = useCallback((index: number) => {
    const place = placeOf(filename, lines[index]);
    if (!place) return <span aria-hidden="true" className="mr-2 inline-block w-[7ch]" />;
    const label = t('Comment on line {line}', { line: place.line });
    return (
      <button type="button" aria-label={label} title={label} onClick={() => edit(place.name)}
        className="mr-2 inline-flex w-[7ch] cursor-pointer items-baseline justify-between text-muted-foreground select-none hover:text-foreground focus-visible:outline-ring">
        <MessageSquarePlus aria-hidden="true" className="size-3 shrink-0 opacity-0 [:hover>button>&]:opacity-100 [button:focus-visible>&]:opacity-100" />{place.line}
      </button>
    );
  }, [filename, lines, edit]);

  function belowLine(index: number) {
    const place = placeOf(filename, lines[index]);
    if (!place) return;
    const here = threadsAt(lines[index], threads);
    const { line, side, name } = place;
    if (editing !== name && here.length === 0) return;
    return (
      <div className="flex min-w-0 flex-col gap-2 [&>details]:bg-card">
        {editing === name && (
          <CommentEditor label={t('Comment on line {line}', { line })} name={name} onClose={close}
            action={(body) => ({ type: 'lineComment', head, path: filename, line, side, body })} />
        )}
        {here.map((thread) => (
          <LineThread key={thread.id} thread={thread} replying={editing === thread.id} onReply={() => edit(thread.id)} onClose={close} />
        ))}
      </div>
    );
  }

  return (
    <details open={open} onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open && editing) close();
    }} className="hs-opens overflow-hidden rounded-xl bg-muted">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [[open]>summary>&]:rotate-90" />
        <span role="img" aria-label={label} title={label} className={cn(gitStatusMarker, className)}>{marker}</span>
        <span className="min-w-0 flex-1 font-mono wrap-anywhere">{original && `${original} → `}{filename}</span>
        <DiffStat add={additions} del={deletions} />
      </summary>
      <Kept open={open}>
        {patch ? (
          <Diff file={filename} original={original ?? undefined} lines={lines} maxHeight={100000} bare lineControl={lineControl} belowLine={belowLine} />
        ) : <p className="px-3 pb-3 text-xs text-muted-foreground">{t('GitHub has no text diff for this file.')}</p>}
      </Kept>
    </details>
  );
});

/** The unsent texts of a pull request without a place in the shown diff, so no editor there opens them. */
function UnsentComments({ pull, places, threads }: { pull: string; places: Set<string | undefined>; threads?: Thread[] }) {
  const prefix = `${pull}:`;
  const unsent = Object.entries(useCommentDrafts()).filter(([key, text]) =>
    text.trim() && key.startsWith(prefix) && !places.has(key.slice(prefix.length)));
  if (unsent.length === 0) return null;
  function origin(name: string) {
    const [, path, line] = /^(.+):(?:LEFT|RIGHT):(\d+)$/.exec(name) ?? [];
    if (path) return `${path}:${line}`;
    const thread = threads?.find(({ id }) => id === name);
    return t('Reply to {place}', { place: thread?.path ? [thread.path, thread.line ?? thread.originalLine].filter(Boolean).join(':') : t('a review thread') });
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast(t('Comment copied.'));
    } catch {
      toast(t('Could not copy comment. Try again.'), 'error');
    }
  }
  return (
    <section aria-label={t('Unsent comments')} className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted p-3">
      <p className="text-xs text-muted-foreground">{t('These comments are not sent, and their place is not in the changes below.')}</p>
      <ul className="flex min-w-0 flex-col gap-2">
        {unsent.map(([key, text]) => (
          <li key={key} className="flex min-w-0 flex-col gap-1 border-t border-border pt-2">
            <span className="font-mono text-xs wrap-anywhere">{origin(key.slice(prefix.length))}</span>
            <p className="text-sm whitespace-pre-wrap wrap-anywhere">{text}</p>
            <div className="flex gap-1">
              <Button size="xs" variant="outline" onClick={() => void copy(text)}>{t('Copy')}</Button>
              <Button size="xs" variant="ghost" onClick={() => useCommentDrafts.setState({ [key]: '' })}>{t('Discard')}</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The changes of a pull request, read once for each commit, with the review threads at their lines. */
export function PullRequestCode({ control, activity }: { control: Control<PullItem>; activity?: PullRequestActivity }) {
  const { account, repository, number, item } = control;
  const latest = activity?.headSha ?? item?.headRefOid;
  const total = item?.changedFiles;
  const [editor, setEditor] = useState<Editor>();
  // A new commit waits until the editor closes, or the comment would end up at another line.
  const head = editor?.head ?? latest;
  const { data, error, refetch } = useQuery({
    queryKey: ['pull-request-files', account, repository, number, head],
    // The commit goes with its files, as these also show while those of the next commit load.
    queryFn: head ? async () => ({ head, files: await api.pullRequestFiles(account, repository, number, head) }) : skipToken,
    staleTime: Infinity,
    retry: false,
    placeholderData: keepPreviousData,
  });
  // Threads can be of another commit than the files, which then keep those they had.
  const fitting = useRef<Thread[]>();
  if (activity?.threads.data?.every(({ headSha }) => headSha === data?.head)) fitting.current = activity.threads.data;
  const threads = fitting.current;
  const threadsByPath = useMemo(() => {
    const byPath = new Map<string, Thread[]>();
    for (const thread of threads ?? []) {
      if (thread.path && thread.headSha === data?.head) byPath.set(thread.path, [...byPath.get(thread.path) ?? [], thread]);
    }
    return byPath;
  }, [threads, data?.head]);
  /** The names of the texts that the shown diff has an editor for. */
  const places = useMemo(() => new Set(data?.files.flatMap(({ filename, patch }) =>
    parsePatch(patch ?? '').flatMap((line) => [
      placeOf(filename, line)?.name, ...threadsAt(line, threadsByPath.get(filename)).map(({ id }) => id),
    ]))), [data?.files, threadsByPath]);
  // Somebody deleted the thread of the open reply.
  if (editor && data?.head === editor.head && !places.has(editor.name)) setEditor(undefined);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center gap-2">
          {errMsg(error)}<Button variant="outline" size="xs" onClick={() => void refetch()}>{t('Try again')}</Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!data) return <p role="status" className="text-sm text-muted-foreground">{t('Loading changes…')}</p>;
  const { files } = data;
  return (
    <section aria-label={t('Changes')} className="flex min-w-0 flex-col gap-2">
      {editor && latest !== editor.head && <p role="status" className="text-xs text-muted-foreground">{t('There is a newer commit. Its changes show when the comment is sent or closed.')}</p>}
      <UnsentComments pull={`${repository}#${number}`} places={places} threads={activity?.threads.data} />
      {files.length === 0 && <p className="text-sm text-muted-foreground">{t('This pull request changes no files.')}</p>}
      {/* A long diff, or many of them, would hold up the window. */}
      <PullControl.Provider value={control}>
        {files.map((file, index) => (
          <ChangedFile key={file.filename} file={file} head={data.head} startsOpen={index < 20 && file.additions + file.deletions <= 400}
            threads={threadsByPath.get(file.filename)} editing={editor?.path === file.filename ? editor.name : undefined} onEdit={setEditor} />
        ))}
      </PullControl.Provider>
      {total !== undefined && total > files.length && (
        <p className="text-xs text-muted-foreground">
          {t('Showing {count} of {total} files.', { count: files.length, total })} <GitHubDetailLink url={`https://github.com/${repository}/pull/${number}/files`}>{t('See all on GitHub')}</GitHubDetailLink>
        </p>
      )}
    </section>
  );
}

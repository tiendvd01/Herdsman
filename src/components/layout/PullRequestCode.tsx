import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { ChevronRight, MessageSquarePlus } from 'lucide-react';
import { Diff, DiffStat } from '@/components/conversation/Diff';
import { gitStatusMarker, gitStatusPresentation } from '@/components/files/fileRows';
import { parsePatch, type GitPatchLine } from '@/components/files/gitPatch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api, errMsg, type GitHubItemAction, type PullItem, type PullRequestFile } from '@/lib/api';
import { cn } from '@/lib/utils';
import { GitHubDetailLink, GitHubDetailMarkdown } from './GitHubDetailMarkdown';
import { textarea, useCommentDraft, type Control } from './GitHubItem';
import { Disclosure, Metadata, type PullRequestActivity, type Thread } from './PullRequestActivity';

const statusCodes: Record<string, string> = { added: 'A', removed: 'D', renamed: 'R', copied: 'C' };

/** For the editor only: this changes at each refresh, and as a prop it would render every file again. */
const PullControl = createContext<Control<PullItem>>(undefined!);

/** The open editor, in a file of the commit `head`. `at` is a line, such as `RIGHT:12`, or the id of a thread. */
type Editor = { head: string; path: string; at: string };

/** Where GitHub puts a comment on a line. The header of a hunk has no place. */
function placeOf({ kind, oldLine, newLine }: GitPatchLine) {
  const side = kind === 'del' ? 'LEFT' as const : 'RIGHT' as const;
  const line = kind === 'del' ? oldLine : newLine;
  return line === undefined ? undefined : { side, line, at: `${side}:${line}` };
}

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
      if (document.activeElement === document.body && opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);
  return (
    <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => {
      event.preventDefault();
      void send();
    }}>
      <textarea ref={editor} aria-label={label} rows={4} className={textarea} {...field} />
      <div className="flex justify-end gap-1">
        <Button size="xs" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" size="xs" variant="outline" disabled={!item || busy || !draft.trim()}>Comment</Button>
      </div>
    </form>
  );
}

function LineThread({ thread, replying, onReply, onClose }: { thread: Thread; replying: boolean; onReply: () => void; onClose: () => void }) {
  return (
    <Disclosure startsOpen={!thread.isResolved} summary={
      <>
        <Badge variant={thread.isResolved ? 'success' : 'warn'}>{thread.isResolved ? 'Resolved' : 'Unresolved'}</Badge>
        <span className="text-muted-foreground">{thread.comments.length} {thread.comments.length === 1 ? 'comment' : 'comments'}</span>
      </>
    }>
      {thread.comments.map((comment) => (
        <article key={comment.id} className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-3">
          <Metadata author={comment.author?.login} date={comment.createdAt} />
          <GitHubDetailMarkdown body={comment.body} />
        </article>
      ))}
      <Button size="xs" variant="outline" className="self-start" hidden={replying} onClick={onReply}>Reply</Button>
      {replying && <CommentEditor label="Reply" name={thread.id} action={(body) => ({ type: 'reply', thread: thread.id, body })} onClose={onClose} />}
    </Disclosure>
  );
}

const ChangedFile = memo(function ChangedFile({ file, head, startsOpen, threads, editing, onEdit }: {
  file: PullRequestFile;
  head: string;
  startsOpen: boolean;
  threads?: Thread[];
  /** `at` of the open editor when it is in this file. */
  editing?: string;
  onEdit: (editor?: Editor) => void;
}) {
  const { filename, previous_filename: original, status, additions, deletions, patch } = file;
  const [open, setOpen] = useState(startsOpen);
  const lines = useMemo(() => parsePatch(patch ?? ''), [patch]);
  const { marker, label, className } = gitStatusPresentation(statusCodes[status] ?? 'M');
  const edit = useCallback((at: string) => onEdit({ head, path: filename, at }), [head, filename, onEdit]);
  const close = () => onEdit();
  const lineControl = useCallback((index: number) => {
    const place = placeOf(lines[index]);
    if (!place) return <span aria-hidden="true" className="mr-2 inline-block w-[7ch]" />;
    const name = `Comment on line ${place.line}`;
    return (
      <button type="button" aria-label={name} title={name} onClick={() => edit(place.at)}
        className="mr-2 inline-flex w-[7ch] cursor-pointer items-center justify-between text-muted-foreground select-none hover:text-foreground focus-visible:outline-ring">
        <MessageSquarePlus aria-hidden="true" className="size-3 shrink-0 opacity-0 [:hover>button>&]:opacity-100 [button:focus-visible>&]:opacity-100" />{place.line}
      </button>
    );
  }, [lines, edit]);

  function belowLine(index: number) {
    const { oldLine, newLine } = lines[index];
    const place = placeOf(lines[index]);
    if (!place) return;
    const here = threads?.filter(({ line, diffSide }) => line && line === (diffSide === 'LEFT' ? oldLine : newLine)) ?? [];
    const { line, side, at } = place;
    if (editing !== at && here.length === 0) return;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {editing === at && (
          <CommentEditor label={`Comment on line ${line}`} name={`${filename}:${at}`} onClose={close}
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
    }} className="overflow-hidden rounded-lg border border-border bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [[open]>summary>&]:rotate-90" />
        <span role="img" aria-label={label} title={label} className={cn(gitStatusMarker, className)}>{marker}</span>
        <span className="min-w-0 flex-1 font-mono wrap-anywhere">{original && `${original} → `}{filename}</span>
        <DiffStat add={additions} del={deletions} />
      </summary>
      {open && (
        <div className="border-t border-border">
          {patch ? (
            <Diff file={filename} original={original ?? undefined} lines={lines} maxHeight={100000} bare lineControl={lineControl} belowLine={belowLine} />
          ) : <p className="px-3 py-2 text-xs text-muted-foreground">GitHub has no text diff for this file.</p>}
        </div>
      )}
    </details>
  );
});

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
  // The lines of the threads are those of the latest commit, so older files keep the threads they had.
  const fitting = useRef<Thread[]>();
  if (activity?.threads.data && activity.headSha === data?.head) fitting.current = activity.threads.data;
  const threads = fitting.current;
  const threadsByPath = useMemo(() => {
    const byPath = new Map<string, Thread[]>();
    for (const thread of threads ?? []) {
      if (thread.path) byPath.set(thread.path, [...byPath.get(thread.path) ?? [], thread]);
    }
    return byPath;
  }, [threads]);
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center gap-2">
          {errMsg(error)}<Button variant="outline" size="xs" onClick={() => void refetch()}>Try again</Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading changes…</p>;
  const { files } = data;
  return (
    <section aria-label="Changes" className="flex min-w-0 flex-col gap-2">
      {editor && latest !== editor.head && <p role="status" className="text-xs text-muted-foreground">There is a newer commit. Its changes show when the comment is sent or closed.</p>}
      {files.length === 0 && <p className="text-sm text-muted-foreground">This pull request changes no files.</p>}
      {/* A long diff, or many of them, would hold up the window. */}
      <PullControl.Provider value={control}>
        {files.map((file, index) => (
          <ChangedFile key={file.filename} file={file} head={data.head} startsOpen={index < 20 && file.additions + file.deletions <= 400}
            threads={threadsByPath.get(file.filename)} editing={editor?.path === file.filename ? editor.at : undefined} onEdit={setEditor} />
        ))}
      </PullControl.Provider>
      {total !== undefined && total > files.length && (
        <p className="text-xs text-muted-foreground">
          Showing {files.length} of {total} files. <GitHubDetailLink url={`https://github.com/${repository}/pull/${number}/files`}>See all on GitHub</GitHubDetailLink>
        </p>
      )}
    </section>
  );
}

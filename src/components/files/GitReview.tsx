import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDiff, MessageSquarePlus } from 'lucide-react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { appendComposerDraft } from '@/components/composer/Composer';
import { Diff } from '@/components/conversation/Diff';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { TruncatedText } from '@/components/ui/truncated-text';
import { api, errMsg, type GitIndexArea, type GitIndexStatus } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useNewSessionChats } from '@/lib/sessions';
import type { Folder, Session, SessionStatus } from '@/lib/types';
import { useSessionStore, type SessionView } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { gitIndexAreaLabel, parsePatch } from './gitPatch';

interface NoteTarget {
  path: string;
  area: GitIndexArea;
  side: 'old' | 'new';
  line: number;
  excerpt: string;
}

interface ReviewNote extends NoteTarget {
  comment: string;
}

function noteKey({ path, area, side, line, excerpt }: NoteTarget) {
  return JSON.stringify([path, area, side, line, excerpt]);
}

function noteLocation({ path, area, side, line }: NoteTarget) {
  return `${path}:${line} (${gitIndexAreaLabel[area]}, ${side} line)`;
}

// The notes of each session, and of the new session chats of a project, stay in memory until sent, since the side panel unmounts the review on a tab switch.
const emptyNotes = new Map<string, ReviewNote>();
const useReviewNotes = create<Map<string, Map<string, ReviewNote>>>(() => new Map());

function updateNotes(view: string, update: (notes: Map<string, ReviewNote>) => Map<string, ReviewNote>) {
  useReviewNotes.setState((all) => {
    const next = new Map(all);
    const notes = update(all.get(view) ?? emptyNotes);
    if (notes.size) next.set(view, notes);
    else next.delete(view);
    return next;
  }, true);
}

export function resetReviewNotes() {
  useReviewNotes.setState(new Map(), true);
}

function canOpenAgentDraft(view: Pick<SessionView, 'closed' | 'error'> | undefined, status: SessionStatus | undefined) {
  return !view?.error && (!view?.closed || status === 'done' || status === 'error');
}

/** `session` is null for a new session chat. */
export function GitReview({ view, folder, session, status }: {
  view: string;
  folder: Folder;
  session: Session | null | undefined;
  status: GitIndexStatus;
}) {
  const [open, setOpen] = useState(false);
  const notes = useReviewNotes((all) => all.get(view) ?? emptyNotes);
  const liveStatus = useUiStore((state) => session ? state.statuses[session.id]?.state : undefined);
  const chat = useNewSessionChats(folder.projectId).current;
  const starting = useUiStore((state) => !!state.newSessions[chat]?.startedAt);
  const agent = useSessionStore(useShallow((state) => {
    const current = session ? state.sessions[session.id] : undefined;
    return current && { closed: current.closed, error: current.error, status: current.status };
  }));
  const canDraft = session
    ? session.engine !== 'echo' && canOpenAgentDraft(agent, liveStatus ?? agent?.status ?? session.status)
    : session === null && !starting;
  const files = (['conflicts', 'staged', 'unstaged'] as const).flatMap((area) => status[area].map((file) => ({ ...file, area })));

  function saveNote(note: ReviewNote) {
    updateNotes(view, (previous) => new Map(previous).set(noteKey(note), note));
  }

  function removeNote(target: NoteTarget) {
    updateNotes(view, (previous) => {
      const next = new Map(previous);
      next.delete(noteKey(target));
      return next;
    });
  }

  function addToDraft() {
    if (!canDraft || !notes.size) return;
    const body = Array.from(notes.values(), (note) =>
      `- ${noteLocation(note)}\n  Code: ${JSON.stringify(note.excerpt)}\n  Note: ${note.comment}`).join('\n\n');
    appendComposerDraft(session ? view : chat, `Please address these Git review notes:\n\n${body}`);
    setOpen(false);
    updateNotes(view, () => emptyNotes);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {(open || files.length > 0 || notes.size > 0) && (
        <DialogTrigger asChild>
          <Button variant="muted" size="icon-sm" aria-label="View all changes" title="View all changes">
            <FileDiff />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent className="w-[min(900px,calc(100%-32px))]" bodyClassName="overflow-hidden">
        <DialogHeader title="Review changes" description="Inspect each patch and add line notes for your agent." />
        <div className="min-h-0 flex-1 space-y-2 overflow-auto">
          {!files.length && <p className="text-xs text-muted-foreground">No changes to display.</p>}
          {files.map(({ path, original, area }, index) => (
            <GitReviewFile key={JSON.stringify([area, path])} folder={folder} path={path}
              original={original ?? undefined} area={area} initialOpen={index === 0}
              notes={notes} saveNote={saveNote} />
          ))}
        </div>
        {notes.size > 0 && (
          <ul aria-label="Review notes" className="max-h-32 shrink-0 space-y-2 overflow-auto text-xs">
            {Array.from(notes, ([key, note]) => (
              <li key={key} className="flex min-w-0 items-start gap-2 rounded-lg border border-border bg-surface p-2">
                <div className="min-w-0 flex-1 break-words">
                  <span className="font-mono text-muted-foreground">{noteLocation(note)}</span>
                  <p className="whitespace-pre-wrap">{note.comment}</p>
                </div>
                <Button size="xs" variant="ghost" aria-label={`Remove note for ${noteLocation(note)}`} onClick={() => removeNote(note)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter className="items-center">
          {notes.size > 0 && !canDraft && <p className="mr-auto text-xs text-muted-foreground">This session cannot take the notes now.</p>}
          <Button disabled={!notes.size || !canDraft} onClick={addToDraft}>Add notes to agent draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GitReviewFile({ folder, path, original, area, initialOpen, notes, saveNote }: {
  folder: Folder;
  path: string;
  original?: string;
  area: GitIndexArea;
  initialOpen: boolean;
  notes: Map<string, ReviewNote>;
  saveNote: (note: ReviewNote) => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [target, setTarget] = useState<NoteTarget>();
  const [comment, setComment] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const { data, isPending, error } = useQuery({
    queryKey: [...qk.gitIndexDiffs(folder.path), area, path],
    queryFn: () => api.gitIndexDiff(folder, path, area),
    enabled: open,
  });
  const lines = useMemo(() => parsePatch(data ?? ''), [data]);
  useEffect(() => { if (target && open) editor.current?.focus(); }, [target, open]);

  function lineControl(index: number) {
    const { oldLine, newLine, text } = lines[index];
    const side = newLine === undefined ? 'old' : 'new';
    const line = newLine ?? oldLine;
    if (line === undefined) return <span className="inline-block w-[7ch]" aria-hidden="true" />;
    const anchor = { path, area, side, line, excerpt: text } as const;
    const location = noteLocation(anchor);
    const existing = notes.get(noteKey(anchor));
    return (
      <button type="button" className="mr-1 inline-flex w-[6ch] items-center justify-end gap-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-ring"
        title={`${existing ? 'Edit' : 'Add'} note for ${location}`} aria-label={`${existing ? 'Edit' : 'Add'} note for ${location}`}
        onClick={() => { setTarget(anchor); setComment(existing?.comment ?? ''); }}>
        {line}<MessageSquarePlus aria-hidden="true" className="size-3 shrink-0" />
      </button>
    );
  }

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded-lg border border-border">
      <summary className="cursor-pointer rounded-lg px-3 py-2 text-xs hover:bg-accent focus-visible:outline-ring" title={path}>
        <TruncatedText className="inline-block max-w-[75%] truncate align-middle font-mono">{path}</TruncatedText>
        <span className="ml-2 text-muted-foreground">{gitIndexAreaLabel[area]}</span>
      </summary>
      {open && (
        <div className="overflow-clip rounded-b-lg border-t border-border">
          {isPending ? <div role="status" className="p-2"><Spinner /></div>
            : error ? <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>
            : lines.length ? <Diff file={path} original={original} lines={lines} bare lineControl={lineControl} />
            : <p className="p-3 text-xs text-muted-foreground">No changes to display.</p>}
          {target && (
            <form className="flex flex-col gap-2 p-2" onSubmit={(event) => {
              event.preventDefault();
              if (!comment.trim()) return;
              saveNote({ ...target, comment: comment.trim() });
              setTarget(undefined);
            }}>
              <textarea ref={editor} value={comment} onChange={(event) => setComment(event.target.value)}
                aria-label={`Review note for ${noteLocation(target)}`} placeholder="Review note"
                className="min-h-14 w-full rounded-md border-[1.5px] border-input bg-code p-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              <div className="flex justify-end gap-1">
                <Button type="button" size="xs" variant="ghost" onClick={() => setTarget(undefined)}>Cancel</Button>
                <Button type="submit" size="xs" disabled={!comment.trim()}>Save note</Button>
              </div>
            </form>
          )}
        </div>
      )}
    </details>
  );
}

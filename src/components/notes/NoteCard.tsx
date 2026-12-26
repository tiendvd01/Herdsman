// A note: its question and its answer. One that is due asks first, and shows the answer when the user has tried to remember it.
import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button, Kbd } from '@/components/ui/button';
import { field, Label } from '@/components/ui/input';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { Markdown } from '@/components/conversation/Markdown';
import { onBand } from '@/components/permission/QuestionPanel';
import { api, errMsg, type Note } from '@/lib/api';
import { dueLabel, GRADES, isDue, reviewed } from '@/lib/noteSchedule';
import { qk } from '@/lib/queries';
import { cn } from '@/lib/utils';

export const useNotes = () => useQuery({ queryKey: qk.notes, queryFn: api.notesList, networkMode: 'always' });

/** How many notes wait for a review. It counts again with each fetch, because the day moves on while the notes stay the same. */
export function useDueNotes() {
  const { data, dataUpdatedAt } = useQuery({ queryKey: qk.notes, queryFn: api.notesList, networkMode: 'always', refetchInterval: 10 * 60_000 });
  return data?.filter((note) => isDue(note, dataUpdatedAt)).length ?? 0;
}

/** Changes the list at once, and reads it again when that is done. */
function useChange<Values>(change: (values: Values) => Promise<void>, apply: (notes: Note[], values: Values) => Note[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: change,
    networkMode: 'always',
    onMutate: async (values) => {
      await qc.cancelQueries({ queryKey: qk.notes });
      qc.setQueryData<Note[]>(qk.notes, (notes) => notes && apply(notes, values));
    },
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.notes }),
  }).mutate;
}

export function NoteCard({ note }: { note: Note }) {
  const save = useChange(api.noteSave, (notes, saved) => notes.map((other) => other.id === saved.id ? saved : other));
  const remove = useChange(api.noteRemove, (notes, id) => notes.filter((other) => other.id !== id));
  const [answerShown, setAnswerShown] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const due = isDue(note);
  const asks = due && !answerShown;

  function saveText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = new FormData(event.currentTarget);
    save({ ...note, question: String(text.get('question')).trim(), answer: String(text.get('answer')).trim() });
    setEditing(false);
  }

  return (
    // A click into the text gives it the focus, so that the number keys go on working.
    <article aria-label={note.question} tabIndex={-1}
      className={cn('overflow-clip rounded-lg bg-background outline-none', due ? 'border-[1.5px] border-edge shadow-sm' : 'border border-border')}
      onKeyDown={(event) => {
        const pressed = GRADES[Number(event.key) - 1];
        if (!due || asks || editing || !pressed || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        save(reviewed(note, pressed.grade));
      }}>
      <header className={cn('flex items-center gap-1 py-1 pr-1 pl-3 text-xs',
        due ? 'border-b-[1.5px] border-edge bg-attention text-attention-foreground [--edge:var(--attention-foreground)]' : 'border-b border-border text-muted-foreground')}>
        {due && <StatusDot status="blocked" label="" className="size-5" />}
        <span className={cn('min-w-0 flex-1 px-1', due && 'text-sm font-semibold')}>{due ? 'Do you still know this?' : `Next review ${dueLabel(note.dueAt)}`}</span>
        <Button variant="muted" size="icon-sm" className={due ? onBand : undefined} aria-label="Edit note" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /></Button>
        <Button ref={deleteButton} variant="muted" size="icon-sm" className={due ? onBand : undefined} aria-label="Delete note" onClick={() => setConfirming(true)}><Trash2 aria-hidden="true" /></Button>
      </header>
      {editing ? (
        <form className="flex flex-col gap-2 p-4" onSubmit={saveText}>
          <Label htmlFor={`${note.id}-question`}>Question</Label>
          <textarea id={`${note.id}-question`} name="question" required autoFocus rows={2} defaultValue={note.question} className={cn(field, 'resize-y py-2 text-sm')} />
          <Label htmlFor={`${note.id}-answer`}>Answer</Label>
          <textarea id={`${note.id}-answer`} name="answer" required rows={8} defaultValue={note.answer} className={cn(field, 'resize-y py-2 text-sm')} />
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      ) : <>
        <div className="px-4 py-3 font-semibold"><Markdown text={note.question} /></div>
        {!asks && <div className="border-t border-border px-4 py-3"><Markdown text={note.answer} /></div>}
        {due && (
          <footer className="sticky -bottom-px flex flex-wrap items-center gap-2 border-t border-border bg-background p-3">
            {asks ? <>
              <Button autoFocus onClick={() => setAnswerShown(true)}>Show answer</Button>
              <span className="text-xs text-muted-foreground">Answer in your head first.</span>
            </> : GRADES.map(({ grade, label }) => (
              <Button key={grade} variant={label === 'Good' ? 'default' : 'outline'} autoFocus={label === 'Good'} aria-keyshortcuts={String(grade)}
                className="h-auto min-w-28 flex-1 flex-col gap-0 py-1.5" onClick={() => save(reviewed(note, grade))}>
                <span className="flex items-center gap-1.5">{label}<Kbd aria-hidden="true">{grade}</Kbd></span>
                <span className="text-xs font-normal opacity-75">{dueLabel(reviewed(note, grade).dueAt)}</span>
              </Button>
            ))}
          </footer>
        )}
      </>}
      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title="Delete this note?" description="It does not come back for review, and deleting it cannot be undone."
        confirmLabel="Delete note" destructive onConfirm={() => remove(note.id)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          deleteButton.current?.focus();
        }} />
    </article>
  );
}

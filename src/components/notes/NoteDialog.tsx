// The Notes dialog: one note per day. Tell Claude what to note; it adds the points as bullets to today's note.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { PromptInput, PromptInputFooter, PromptInputTextarea } from '@/components/composer/PromptInput';
import { Markdown } from '@/components/conversation/Markdown';
import { api, errMsg, type Note } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';

export const notesKey = ['notes'] as const;
export const NOTE_MODELS = [
  { value: 'haiku', label: 'Haiku' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
];

/** Today on the user's clock, YYYY-MM-DD. */
export function today(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });

/** "Today", or the day written out. */
export function dayLabel(date: string) {
  if (date === today()) return 'Today';
  const [y, m, d] = date.split('-').map(Number);
  return dayFormat.format(new Date(y, m - 1, d));
}

export function useNotes() {
  return useQuery({ queryKey: notesKey, queryFn: api.notesList });
}

export function NoteDialog() {
  const dialog = useUiStore((s) => s.noteDialog);
  const setDialog = useUiStore((s) => s.setNoteDialog);
  const notes = useNotes();
  const date = dialog?.date ?? today();
  const note = notes.data?.find(({ noteDate }) => noteDate === date);
  return (
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      {dialog && <NotePrompt key={date} date={date} note={note} />}
    </Dialog>
  );
}

function NotePrompt({ date, note }: { date: string; note?: Note }) {
  const qc = useQueryClient();
  const defaultModel = useUiStore((s) => s.notesModel);
  const [model, setModel] = useState(NOTE_MODELS.some((m) => m.value === defaultModel) ? defaultModel : 'haiku');
  const [instruction, setInstruction] = useState('');
  const noteEnd = useRef<HTMLDivElement>(null);
  const append = useMutation({
    mutationFn: (text: string) => api.noteAppend(date, text, model),
    onSuccess: (saved) => {
      qc.setQueryData<Note[]>(notesKey, (list = []) => [saved, ...list.filter(({ id }) => id !== saved.id)]
        .sort((a, b) => b.noteDate.localeCompare(a.noteDate)));
      setInstruction('');
    },
  });

  useEffect(() => {
    noteEnd.current?.scrollIntoView?.({ block: 'nearest' });
  }, [note?.body]);

  function send() {
    const text = instruction.trim();
    if (text && !append.isPending) append.mutate(text);
  }

  const title = date === today() ? `Today · ${dayFormat.format(new Date())}` : dayLabel(date);

  return (
    <DialogContent className="w-[min(860px,calc(100%-32px))]" onInteractOutside={(event) => { if (instruction.trim() || append.isPending) event.preventDefault(); }}>
      <DialogHeader title={title} description="Tell Claude what you learned. It adds the points to this note as bullets." />
      <div aria-label="Note" role="region" className="max-h-80 min-h-24 overflow-y-auto rounded-lg border border-border bg-surface px-4 py-3 text-sm">
        {note?.body.trim() ? <Markdown text={note.body} /> : <p className="text-muted-foreground">Nothing noted yet.</p>}
        <div ref={noteEnd} />
      </div>
      {append.isError && <Alert variant="destructive"><AlertDescription>{errMsg(append.error)}</AlertDescription></Alert>}
      <PromptInput onSubmit={(e) => { e.preventDefault(); send(); }}>
        <PromptInputTextarea aria-label="Instruction for Claude" rows={4} autoFocus value={instruction} disabled={append.isPending}
          wrap="soft"
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Note that a closure captures variables from its scope, with a short example…"
          className="max-h-60 w-full resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60" />
        <PromptInputFooter className="justify-between px-1">
          <span role="status" className="truncate text-xs text-muted-foreground">{append.isPending ? 'Claude is writing…' : 'Enter to add · Shift+Enter for a new line'}</span>
          <div className="flex shrink-0 items-center gap-2">
            <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}
              className="h-7 rounded-md border-[1.5px] border-input bg-surface px-2 text-xs font-medium text-foreground hover:bg-accent">
              {NOTE_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <Button type="submit" size="icon" aria-label="Add to note" disabled={!instruction.trim() || append.isPending}>
              <ArrowUp aria-hidden="true" />
            </Button>
          </div>
        </PromptInputFooter>
      </PromptInput>
    </DialogContent>
  );
}

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { NotebookPen, Plus, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Markdown } from '@/components/conversation/Markdown';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { api, errMsg, type Note } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { dayLabel, notesKey, today, useNotes } from './NoteDialog';

export function NotesView() {
  const notes = useNotes();
  const openDialog = useUiStore((s) => s.setNoteDialog);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const needle = query.trim().toLowerCase();
  const list = (notes.data ?? []).filter((n) => !needle || `${dayLabel(n.noteDate)}\n${n.noteDate}\n${n.body}`.toLowerCase().includes(needle));
  const selected = list.find(({ id }) => id === selectedId) ?? list[0];
  const hasToday = notes.data?.some((n) => n.noteDate === today());

  return (
    <section aria-labelledby="notes-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ModuleHeader id="notes-title" title="Notes" />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-code px-4 py-2">
        <Input aria-label="Search notes" placeholder="Search notes…" className="max-w-xs bg-surface" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Button onClick={() => openDialog({})}>
          <Plus aria-hidden="true" data-icon="inline-start" />{hasToday ? 'Open today’s note' : 'Write today’s note'}
        </Button>
      </div>
      {notes.isError && (
        <div className="px-4 pt-4"><Alert variant="destructive"><AlertDescription>{errMsg(notes.error)}</AlertDescription></Alert></div>
      )}
      {notes.isSuccess && list.length === 0 ? (
        <div className="p-4">
          <Empty>
            <EmptyMedia><NotebookPen aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>
              {needle ? 'No notes match your search.'
                : 'One note per day for what you learn. Start today’s note here, with ⌘⇧N, or “New note” in ⌘K.'}
            </EmptyDescription>
          </Empty>
        </div>
      ) : list.length > 0 && (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Notes" className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-r border-border p-2">
            <ul className="flex flex-col gap-0.5">
              {list.map((n) => (
                <li key={n.id}>
                  <button type="button" aria-current={n.id === selected?.id ? 'true' : undefined} onClick={() => setSelectedId(n.id)}
                    className={cn('w-full cursor-pointer rounded-md border-[1.5px] border-transparent px-2 py-1.5 text-left text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      n.id === selected?.id && 'border-edge bg-selected font-semibold hover:bg-selected')}>
                    <span className="block truncate">{dayLabel(n.noteDate)}</span>
                    <span className="line-clamp-1 text-xs font-normal text-muted-foreground wrap-anywhere">{n.body.replace(/[#*`>-]/g, '').trim() || 'Empty'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {selected && <NoteDetail key={selected.id} note={selected} onRemoved={() => setSelectedId(undefined)} />}
        </div>
      )}
    </section>
  );
}

function NoteDetail({ note, onRemoved }: { note: Note; onRemoved: () => void }) {
  const qc = useQueryClient();
  const openDialog = useUiStore((s) => s.setNoteDialog);
  const [confirming, setConfirming] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  async function remove() {
    try {
      await api.noteRemove(note.id);
      onRemoved();
      await qc.invalidateQueries({ queryKey: notesKey });
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }
  return (
    <article aria-labelledby="note-detail-title" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-6">
        <div className="min-w-0 flex-1">
          <h2 id="note-detail-title" className="font-display text-[17px] font-extrabold wrap-anywhere">{dayLabel(note.noteDate)}</h2>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => openDialog({ date: note.noteDate })}>
            <NotebookPen aria-hidden="true" data-icon="inline-start" />Add with AI
          </Button>
          <Button ref={deleteButton} variant="outline" size="sm" aria-label={`Delete the note for ${dayLabel(note.noteDate)}`} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4 text-sm">
        {note.body.trim() ? <Markdown text={note.body} /> : <p className="text-muted-foreground">This note is empty.</p>}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this note?"
        description={`Deleting the note for ${dayLabel(note.noteDate)} cannot be undone.`}
        confirmLabel="Delete note"
        destructive
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          deleteButton.current?.focus();
        }}
        onConfirm={() => {
          setConfirming(false);
          void remove();
        }}
      />
    </article>
  );
}

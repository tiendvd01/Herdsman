import { useState } from 'react';
import { CircleCheck, NotebookPen, Plus } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { errMsg, type Note } from '@/lib/api';
import { dueLabel, isDue, startOfDay } from '@/lib/noteSchedule';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { NoteCard, useNotes } from './NoteCard';
import { language, t } from '@/lib/i18n';

/** The day on which a note was added: "Today", or the day written out. */
const dayLabel = (time: number) => startOfDay(time) === startOfDay() ? t('Today') : new Date(time).toLocaleDateString(language() === 'en' ? undefined : language(), { dateStyle: 'full' });

/** Another one after each review, so that the answer closes and the next note takes the place of the one that was chosen. */
const keyOf = ({ id, reviewedAt }: Note) => `${id}:${reviewedAt}`;

/** The notes that wait for a review come first, and the first of them is on view. */
export function NotesView() {
  const notes = useNotes();
  const openDialog = useUiStore((s) => s.setNoteDialog);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string>();
  const needle = query.trim().toLowerCase();
  const found = (notes.data ?? []).filter(({ question, answer }) => `${question}\n${answer}`.toLowerCase().includes(needle));
  const due = found.filter((note) => isDue(note)).sort((a, b) => a.dueAt - b.dueAt);
  const days = new Map<string, Note[]>();
  for (const note of found) {
    if (due.includes(note)) continue;
    const day = dayLabel(note.createdAt);
    days.set(day, [...days.get(day) ?? [], note]);
  }
  const selected = found.find((note) => keyOf(note) === chosen) ?? due[0] ?? (needle ? found[0] : undefined);

  const row = (note: Note) => (
    <li key={note.id}>
      <button type="button" aria-current={note === selected ? 'true' : undefined} onClick={() => setChosen(keyOf(note))}
        className={cn('w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          note === selected && 'bg-selected font-semibold hover:bg-selected')}>
        <span className="line-clamp-2 wrap-anywhere">{note.question.replace(/`|\*\*/g, '')}</span>
        {!due.includes(note) && <span className="block text-xs font-normal text-muted-foreground">{t('Review {dueAt}', { dueAt: dueLabel(note.dueAt) })}</span>}
      </button>
    </li>
  );

  return (
    <section aria-labelledby="notes-title" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ModuleHeader id="notes-title" title={t('Notes')} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-2">
        <Input aria-label={t('Search notes')} placeholder={t('Search notes…')} className="max-w-xs rounded-full px-4" value={query}
          onChange={(event) => { setQuery(event.target.value); setChosen(undefined); }} />
        <Button variant="outline" onClick={() => openDialog({})}><Plus aria-hidden="true" data-icon="inline-start" />{t('New note')}</Button>
      </div>
      {notes.isError && (
        <div className="px-4 pt-2"><Alert variant="destructive"><AlertDescription>{errMsg(notes.error)}</AlertDescription></Alert></div>
      )}
      {notes.isSuccess && found.length === 0 ? (
        <div className="grid flex-1 place-items-center p-4">
          <Empty className="max-w-md">
            <EmptyMedia><NotebookPen aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>
              {needle ? t('No notes match your search.')
                : t('Select a passage in a conversation and choose Note, or press ⌘⇧N and write a few words. Claude writes the notes, and each one comes back for review just before you forget it.')}
            </EmptyDescription>
          </Empty>
        </div>
      ) : found.length > 0 && (
        <div className="flex min-h-0 flex-1">
          <nav aria-label={t('Notes')} className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto px-2 pt-1 pb-4">
            {due.length > 0 && (
              <section aria-label={t('To review')}>
                <h2 className="flex items-center gap-2 px-2 pt-1 pb-1.5 text-xs font-medium">{t('To review')} <Count attention>{due.length}</Count></h2>
                <ul className="flex flex-col gap-0.5">{due.map(row)}</ul>
              </section>
            )}
            {[...days].map(([day, list]) => (
              <section key={day} aria-label={day}>
                <h2 className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">{day}</h2>
                <ul className="flex flex-col gap-0.5">{list.map(row)}</ul>
              </section>
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pt-1">
            <div className="max-w-3xl pb-4">
              {selected ? <NoteCard key={keyOf(selected)} note={selected} /> : (
                <Empty>
                  <EmptyMedia><CircleCheck aria-hidden="true" /></EmptyMedia>
                  <EmptyDescription>{t('Nothing left to review today. The next note comes back {day}.', { day: dueLabel(Math.min(...found.map(({ dueAt }) => dueAt))) })}</EmptyDescription>
                </Empty>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

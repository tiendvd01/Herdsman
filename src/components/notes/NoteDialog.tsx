// Claude writes notes about a few words or a passage, and the dialog shows them to check.
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { NativeSelect } from '@/components/ui/input';
import { PromptInput, PromptInputFooter, PromptInputTextarea } from '@/components/composer/PromptInput';
import { writeNotes } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';
import { NoteCard, useNotes } from './NoteCard';
import { t } from '@/lib/i18n';

export const NOTE_MODELS = [
  { value: 'haiku', label: 'Haiku' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
];

export function NoteDialog() {
  const dialog = useUiStore((s) => s.noteDialog);
  const setDialog = useUiStore((s) => s.setNoteDialog);
  return (
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open) setDialog(null); }}>
      {dialog && <NewNotes text={dialog.text} written={dialog.written} onWritten={(written) => setDialog({ written })} />}
    </Dialog>
  );
}

/** `written`: the IDs of the notes that Claude has just written, here or from a conversation. */
function NewNotes({ text = '', written = [], onWritten }: { text?: string; written?: string[]; onWritten: (written: string[]) => void }) {
  const qc = useQueryClient();
  /** What had the focus before the dialog, such as a message box. */
  const opener = useRef(document.activeElement);
  const defaultModel = useUiStore((s) => s.notesModel);
  const [model, setModel] = useState(NOTE_MODELS.some((m) => m.value === defaultModel) ? defaultModel : 'haiku');
  const [material, setMaterial] = useState(text);
  const notes = useNotes().data?.filter(({ id }) => written.includes(id)) ?? [];
  const write = useMutation({ mutationFn: () => writeNotes(qc, material.trim(), model), networkMode: 'always' });

  function send() {
    if (!material.trim() || write.isPending) return;
    // Not called when the user has closed the dialog, which must stay closed.
    write.mutate(undefined, { onSuccess: (added) => {
      if (!added.length) return;
      onWritten([...added.map(({ id }) => id), ...written]);
      setMaterial('');
    } });
  }

  return (
    <DialogContent className="w-[min(720px,calc(100%-32px))]" onInteractOutside={(event) => { if (material.trim() || write.isPending) event.preventDefault(); }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
      }}>
      <DialogHeader title={t('New note')} description={t('Write a few words or paste a text. Claude turns it into questions with answers, which come back for review from tomorrow.')} />
      {notes.length > 0 && (
        <div role="group" aria-label={t('New notes')} className="flex flex-col gap-3">{notes.map((note) => <NoteCard key={note.id} note={note} />)}</div>
      )}
      {write.isError && <Alert variant="destructive"><AlertDescription>{errMsg(write.error)}</AlertDescription></Alert>}
      <PromptInput onSubmit={(event) => { event.preventDefault(); send(); }}>
        <PromptInputTextarea aria-label={t('What to remember')} rows={4} autoFocus value={material} readOnly={write.isPending} wrap="soft"
          onChange={(event) => { setMaterial(event.target.value); write.reset(); }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          placeholder="git rebase --onto, when to use it"
          className="max-h-60 w-full resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground read-only:opacity-60" />
        <PromptInputFooter className="justify-between pl-2">
          <span role="status" className="truncate text-xs text-muted-foreground">
            {write.isPending ? t('Claude is writing…') : write.data?.length === 0 ? t('Claude found nothing to remember here.') : t('Enter to write · Shift+Enter for a new line')}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <NativeSelect aria-label={t('Model')} value={model} onChange={(event) => setModel(event.target.value)} className="h-7 w-auto text-xs font-medium">
              {NOTE_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </NativeSelect>
            <Button type="submit" size="icon" aria-label={t('Write notes')} disabled={!material.trim() || write.isPending}><ArrowUp aria-hidden="true" /></Button>
          </div>
        </PromptInputFooter>
      </PromptInput>
    </DialogContent>
  );
}

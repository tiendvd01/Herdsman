// Asks about unsaved edits before their file leaves the drawer, before its session is closed and before the app quits.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { errMsg } from '@/lib/api';
import { isDirty, useFileStore, type FileItem } from '@/stores/useFileStore';

export function UnsavedEditsDialog() {
  const question = useFileStore((s) => s.question);
  const file = useFileStore((s) => question && s.items[question.view]);
  return question && file?.kind === 'file' && <Question key={file.id} file={file} {...question} />;
}

function Question({ file, view, then }: { file: FileItem; view: string; then: () => void }) {
  const invoker = useRef(document.activeElement);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const cancel = () => useFileStore.setState({ question: null });

  function goOn() {
    cancel();
    then();
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      await useFileStore.getState().save(view);
      void qc.invalidateQueries({ queryKey: ['files'] });
      if (isDirty(useFileStore.getState().items[view])) throw new Error(`Save the latest edits to ${file.name} before closing.`);
      goOn();
    } catch (failure) {
      setError(errMsg(failure));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => { if (!busy) cancel(); }}>
      <DialogContent hideClose onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (document.activeElement === document.body && invoker.current instanceof HTMLElement) invoker.current.focus();
      }}>
        <DialogHeader title={`Save changes to ${file.name}?`} description="Save your changes before closing, or discard them." />
        {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={cancel}>Cancel</Button>
          <Button variant="outline" disabled={busy} onClick={() => {
            useFileStore.getState().edit(view, file.document!.text);
            goOn();
          }}>Discard</Button>
          <Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

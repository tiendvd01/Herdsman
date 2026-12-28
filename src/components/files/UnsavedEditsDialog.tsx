// Asks about unsaved edits before the tab of their file closes, before its session is closed and before the app quits.
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { errMsg } from '@/lib/api';
import { refreshSaved } from '@/lib/queries';
import { isDirty, usePanelStore, type FileTab } from '@/stores/usePanelStore';
import { t } from '@/lib/i18n';

export function UnsavedEditsDialog() {
  const question = usePanelStore((s) => s.question);
  const file = usePanelStore((s) => question && s.panels[question.view]?.tabs.find(({ id }) => id === question.id));
  return question && file?.kind === 'file' && <Question key={file.id} file={file} {...question} />;
}

function Question({ file, view, then }: { file: FileTab; view: string; then: () => void }) {
  const invoker = useRef(document.activeElement);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const cancel = () => usePanelStore.setState({ question: null });

  function goOn() {
    cancel();
    then();
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      await usePanelStore.getState().save(view, file.id);
      refreshSaved(qc, file);
      if (isDirty(usePanelStore.getState().panels[view]?.tabs.find(({ id }) => id === file.id))) throw new Error(t('Save the latest edits to {name} before closing.', { name: file.name }));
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
        <DialogHeader title={t('Save changes to {name}?', { name: file.name })} description={t('Save your changes before closing, or discard them.')} />
        {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={cancel}>{t('Cancel')}</Button>
          <Button variant="outline" disabled={busy} onClick={() => {
            usePanelStore.getState().edit(view, file.id, file.document!.text);
            goOn();
          }}>{t('Discard')}</Button>
          <Button disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

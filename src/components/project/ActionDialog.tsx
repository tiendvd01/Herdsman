// Adds or edits an action: a command that the user saves for a project.
import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { codeHighlightStyle, languageForFile } from '@/lib/highlightCode';
import { qk } from '@/lib/queries';
import type { ProjectAction } from '@/lib/types';
import { t } from '@/lib/i18n';

const shellEditorLanguage = new Compartment();
const shellEditorReadOnly = new Compartment();
const shellEditorTheme = EditorView.theme({
  '&': { color: 'var(--foreground)', background: 'var(--surface)' },
  '.cm-scroller': {
    minHeight: '8rem',
    maxHeight: 'min(16rem, 40vh)',
    overflow: 'auto',
    fontFamily: 'var(--font-mono)',
    fontSize: 'var(--code-content-size)',
  },
  '.cm-gutters': { color: 'var(--muted-foreground)', background: 'none', border: '0' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-line': { paddingInline: '0.5rem' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '&.cm-focused': { outline: 'none' },
});

function ShellCommandEditor({ initialCommand, editor, disabled, onChange }: {
  initialCommand: string;
  editor: MutableRefObject<EditorView | null>;
  disabled: boolean;
  onChange: (command: string) => void;
}) {
  const [initial] = useState(initialCommand);
  const host = useRef<HTMLDivElement>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const fieldId = useId();
  useEffect(() => {
    if (!host.current) return;
    const lineEnding = initial.includes('\r\n') && !initial.replaceAll('\r\n', '').includes('\n') ? '\r\n' : '\n';
    const view = new EditorView({
      parent: host.current,
      doc: initial,
      extensions: [
        EditorState.lineSeparator.of(lineEnding),
        EditorView.contentAttributes.of({ 'aria-labelledby': `${fieldId}-label`, 'aria-describedby': `${fieldId}-help`, spellcheck: 'false' }),
        EditorView.updateListener.of(({ docChanged, state }) => { if (docChanged) change.current(state.sliceDoc()); }),
        lineNumbers(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        shellEditorLanguage.of([]),
        shellEditorReadOnly.of([]),
        syntaxHighlighting(codeHighlightStyle),
        shellEditorTheme,
      ],
    });
    editor.current = view;
    void languageForFile('action.sh').then((support) => {
      if (editor.current === view && support) view.dispatch({ effects: shellEditorLanguage.reconfigure(support) });
    }).catch(() => {});
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [editor, fieldId, initial]);

  useEffect(() => {
    editor.current?.dispatch({ effects: shellEditorReadOnly.reconfigure([
      EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled),
    ]) });
  }, [editor, disabled]);

  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span id={`${fieldId}-label`} className="font-medium">{t('Shell command')}</span>
      <div ref={host} className="min-w-0 overflow-hidden rounded-lg focus-within:ring-2 focus-within:ring-ring" />
      <span id={`${fieldId}-help`} className="text-xs text-muted-foreground">
        {t('Runs in a terminal of the folder on view.')} <code>$HERDSMAN_PROJECT_ROOT</code> {t('is the project folder.')}
      </span>
    </div>
  );
}

export function ActionDialog({ projectId, action, onClose }: { projectId: string; action?: ProjectAction; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const editor = useRef<EditorView | null>(null);
  const [draft, setDraft] = useState<Omit<ProjectAction, 'id'>>(action ?? { name: '', command: '', on_worktree_create: false });
  const change = (values: Partial<typeof draft>) => setDraft((draft) => ({ ...draft, ...values }));
  const refresh = () => qc.invalidateQueries({ queryKey: qk.projectActions(projectId) });
  const save = useMutation({
    mutationFn: () => api.projectActionSave(projectId, { ...draft, id: action?.id }),
    onSuccess: () => { void refresh(); onClose(); },
  });
  const remove = useMutation({
    mutationFn: (action: ProjectAction) => api.projectActionDelete(projectId, action.id),
    onSuccess: (_, action) => {
      void refresh();
      onClose();
      toast(t('Deleted “{name}”.', { name: action.name }), 'info', { label: t('Undo'), run: () =>
        void api.projectActionSave(projectId, action).then(refresh).catch((error) => toast(errMsg(error), 'error')) });
    },
  });
  const busy = save.isPending || remove.isPending;
  const complete = !!draft.name.trim() && !!draft.command.trim();
  const error = save.error ?? remove.error;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader title={action ? t('Edit action') : t('Add action')} />
        <form className="flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault();
          if (complete && !busy) save.mutate();
        }}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>{t('Name')}</Label>
            <Input id={`${id}-name`} autoFocus autoComplete="off" value={draft.name} disabled={busy} placeholder={t('Dev server')}
              onChange={(event) => change({ name: event.target.value })} />
          </div>
          <ShellCommandEditor initialCommand={draft.command} editor={editor} disabled={busy} onChange={(command) => change({ command })} />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={draft.on_worktree_create} disabled={busy} onChange={(event) => change({ on_worktree_create: event.target.checked })} />
            {t('Run automatically in new worktrees')}
          </label>
          {error && <p role="alert" className="text-sm wrap-anywhere text-destructive">{errMsg(error)}</p>}
          <DialogFooter>
            {action && <Button variant="outline" className="mr-auto text-destructive" disabled={busy} onClick={() => remove.mutate(action)}>{t('Delete')}</Button>}
            <Button variant="outline" disabled={busy} onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={!complete || busy}>{t('Save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

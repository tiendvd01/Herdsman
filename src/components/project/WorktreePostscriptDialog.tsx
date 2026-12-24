import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { codeHighlightStyle, languageForFile } from '@/lib/highlightCode';

const shellEditorLanguage = new Compartment();
const shellEditorReadOnly = new Compartment();
const shellEditorTheme = EditorView.theme({
  '&': { color: 'var(--foreground)', background: 'var(--code)' },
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

function ShellCommandEditor({ initialCommand, editor, disabled, autoFocus }: {
  initialCommand: string;
  editor: MutableRefObject<EditorView | null>;
  disabled: boolean;
  autoFocus: boolean;
}) {
  const [initial] = useState(initialCommand);
  const host = useRef<HTMLDivElement>(null);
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
    if (autoFocus) view.focus();
    void languageForFile('postscript.sh').then((support) => {
      if (editor.current === view && support) view.dispatch({ effects: shellEditorLanguage.reconfigure(support) });
    }).catch(() => {});
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [autoFocus, editor, fieldId, initial]);

  useEffect(() => {
    editor.current?.dispatch({ effects: shellEditorReadOnly.reconfigure([
      EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled),
    ]) });
  }, [editor, disabled]);

  return (
    <div className="flex flex-col gap-2 text-sm">
      <span id={`${fieldId}-label`} className="font-medium">Shell command</span>
      <div ref={host} className="min-w-0 overflow-hidden rounded-md border-[1.5px] border-input focus-within:ring-2 focus-within:ring-ring" />
      <span id={`${fieldId}-help`} className="text-xs text-muted-foreground">
        Runs in each new worktree after creation. Save an empty command to turn it off.
      </span>
    </div>
  );
}

export function WorktreePostscriptDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  return <WorktreePostscriptSettings projectId={projectId} onClose={onClose} />;
}

export function WorktreePostscriptSettings({ projectId, onClose }: { projectId: string; onClose?: () => void }) {
  const editor = useRef<EditorView | null>(null);
  const qc = useQueryClient();
  const queryKey = ['project-postscript', projectId];
  const query = useQuery({
    queryKey,
    queryFn: () => api.projectPostscriptGet(projectId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const save = useMutation({
    mutationFn: (command: string) => api.projectPostscriptSet(projectId, command),
    onSuccess: (_, command) => {
      if (onClose) {
        onClose();
      } else {
        qc.setQueryData(queryKey, command.trim() ? command : null);
        toast('Saved worktree postscript');
      }
    },
  });
  const error = save.error ?? query.error;

  const submit = <Button type="submit" disabled={!query.isSuccess || save.isPending}>{onClose ? 'Save' : 'Save command'}</Button>;
  const form = (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (editor.current && query.isSuccess && !save.isPending) save.mutate(editor.current.state.sliceDoc());
    }}>
      {query.isPending && <Spinner label="Loading postscript" />}
      {query.data !== undefined && (
        <ShellCommandEditor key={projectId} initialCommand={query.data ?? ''} editor={editor} disabled={save.isPending} autoFocus={!!onClose} />
      )}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{errMsg(error)}</p>}
      {onClose ? (
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          {submit}
        </DialogFooter>
      ) : (
        <div className="mt-3">
          {query.isError ? <Button type="button" variant="outline" onClick={() => void query.refetch()}>Retry</Button> : submit}
        </div>
      )}
    </form>
  );
  if (!onClose) return form;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader title="Worktree Postscript" />
        {form}
      </DialogContent>
    </Dialog>
  );
}

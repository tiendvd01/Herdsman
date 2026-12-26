import { useEffect, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button, Kbd } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { errMsg } from '@/lib/api';
import {
  effectiveShortcut, eventBinding, saveShortcut, shortcutLabel, shortcuts, syncShortcutMenu, useShortcutBindings,
  type ShortcutId,
} from '@/lib/keyboardShortcuts';
import { useUiStore } from '@/stores/useUiStore';
import { Row } from './Row';

const VIM_KEYS = 'Vim keys in the file editor';

export function KeyboardShortcutsSection() {
  const bindings = useShortcutBindings();
  const vimMode = useUiStore((s) => s.vimMode);
  const setVimMode = useUiStore((s) => s.setVimMode);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ShortcutId>();
  const [candidate, setCandidate] = useState('');
  // Without an id the error belongs to "Reset all".
  const [error, setError] = useState<{ id?: ShortcutId; message: string }>();
  const [pending, setPending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const editor = useRef<HTMLInputElement>(null);
  const editButtonId = useRef<string | undefined>(undefined);
  const resetAllButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!editing) return;
    editor.current?.focus();
    void syncShortcutMenu(undefined, true).catch((cause) => setError({ id: editing, message: errMsg(cause) }));
    return () => { void syncShortcutMenu().catch(() => {}); };
  }, [editing]);

  function stopEditing() {
    setEditing(undefined);
    requestAnimationFrame(() => document.getElementById(editButtonId.current ?? '')?.focus());
  }

  async function save(id?: ShortcutId, binding?: string) {
    setError(undefined);
    setPending(true);
    try {
      await saveShortcut(id, binding);
      if (editing) stopEditing();
    } catch (cause) {
      if (editing && editor.current) void syncShortcutMenu(undefined, true).catch(() => {});
      setError({ id, message: errMsg(cause) });
    } finally {
      setPending(false);
    }
  }

  const search = query.trim().toLowerCase();
  const matches = shortcuts.filter(({ id, label, defaultKey }) => {
    const binding = effectiveShortcut(id, bindings);
    return [label, binding, shortcutLabel(binding), shortcutLabel(defaultKey)]
      .some((value) => value.toLowerCase().includes(search));
  });
  return (
    <div className="flex flex-col gap-3 py-2">
      <Row label={VIM_KEYS} hint="A file opens in normal mode. “jk” leaves insert mode, “:w” saves and “:q” closes.">
        <Switch aria-label={VIM_KEYS} checked={vimMode} onCheckedChange={setVimMode} />
      </Row>
      <div className="flex items-center gap-2">
        <Input type="search" className="h-8" aria-label="Search shortcuts" placeholder="Search shortcuts" value={query}
          disabled={!!editing || pending} onChange={(event) => setQuery(event.target.value)} />
        <Button ref={resetAllButton} variant="outline" size="sm" disabled={!!editing || pending} onClick={() => setConfirmReset(true)}>
          Reset all
        </Button>
      </div>
      {error && !error.id && <Alert variant="destructive"><AlertDescription>{error.message}</AlertDescription></Alert>}
      <ConfirmDialog open={confirmReset} onOpenChange={(open) => { if (!pending) setConfirmReset(open); }}
        title="Reset all shortcuts?" description="Every shortcut goes back to its default." confirmLabel="Reset all"
        busy={pending} onConfirm={() => void save().finally(() => setConfirmReset(false))}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          resetAllButton.current?.focus();
        }} />
      <ul>
        {matches.map(({ id, group, label, defaultKey }, index) => {
          const binding = effectiveShortcut(id, bindings);
          const rowError = error?.id === id ? error.message : undefined;
          const errorId = `shortcut-error-${id}`;
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2">
              {group !== matches[index - 1]?.group && <h3 className="basis-full pt-4 font-display text-[15px] font-extrabold">{group}</h3>}
              <div>
                <div className="text-sm font-semibold">{label}</div>
                <div className="text-xs text-muted-foreground">Default {shortcutLabel(defaultKey)}</div>
              </div>
              {editing === id ? (
                <div data-record-shortcut="" className="flex items-center gap-2">
                  <Input ref={editor} className="h-8" aria-label={`Record shortcut for ${label}`} placeholder="Press shortcut"
                    aria-describedby={rowError ? errorId : undefined}
                    value={candidate ? shortcutLabel(candidate) : ''} readOnly
                    onKeyDown={(event) => {
                      if (event.key === 'Tab') return;
                      event.preventDefault();
                      event.stopPropagation();
                      if (pending || event.repeat || event.nativeEvent.isComposing) return;
                      if (event.key === 'Escape') {
                        setError(undefined);
                        stopEditing();
                        return;
                      }
                      const recorded = eventBinding(event.nativeEvent);
                      if (['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)) return;
                      setCandidate(recorded ?? '');
                      setError(recorded ? undefined : { id, message: 'Press a supported key with Command, Ctrl, or Alt.' });
                    }} />
                  <Button size="sm" disabled={!candidate || pending} onClick={() => void save(id, candidate)}>Save</Button>
                  <Button variant="ghost" size="sm" disabled={pending} onClick={() => { setError(undefined); stopEditing(); }}>Cancel</Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Kbd>{shortcutLabel(binding)}</Kbd>
                  <Button variant="outline" size="sm" id={`edit-shortcut-${id}`} aria-label={`Change ${label} shortcut`}
                    disabled={!!editing || pending} onClick={(event) => {
                      editButtonId.current = event.currentTarget.id;
                      setEditing(id);
                      setCandidate('');
                      setError(undefined);
                    }}>Change</Button>
                  <Button variant="ghost" size="sm" aria-label={`Reset ${label} shortcut`}
                    disabled={binding === defaultKey || !!editing || pending} onClick={() => void save(id)}>Reset</Button>
                </div>
              )}
              {rowError && <Alert id={errorId} variant="destructive" className="basis-full"><AlertDescription>{rowError}</AlertDescription></Alert>}
            </li>
          );
        })}
      </ul>
      {!matches.length && <p className="text-sm text-muted-foreground">No matching shortcuts.</p>}
    </div>
  );
}

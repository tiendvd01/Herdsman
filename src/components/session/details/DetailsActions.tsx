import { useState } from 'react';
import { Pencil, Plus, SquareArrowOutUpRight } from 'lucide-react';
import { ActionDialog } from '@/components/project/ActionDialog';
import { actionIcon, useRunAction } from '@/components/project/ProjectActions';
import { actionState, useTerminals } from '@/components/terminal/TerminalPanel';
import { Button, Kbd } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { openInZed } from '@/lib/actions';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useProjectActions } from '@/lib/queries';
import type { Folder, ProjectAction } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { DetailsBlock, DetailsRow, leaveDetails } from './DetailsBlock';
import { t } from '@/lib/i18n';

/** `folder`: where the actions run; null while they cannot. */
export function DetailsActions({ projectId, folder }: { projectId: string; folder: Folder | null }) {
  const { data: actions } = useProjectActions(projectId);
  const { terminals } = useTerminals(folder, true);
  const { run, pending } = useRunAction(projectId, folder);
  const [editing, setEditing] = useState<ProjectAction | 'new'>();
  const zedKey = effectiveShortcut('open-in-zed', useShortcutBindings());
  if (!actions) return null;
  return (
    <DetailsBlock title={t('Actions')} aside={
      <Button variant="muted" size="icon-sm" className="-mr-1" aria-label={t('Add action')} title={t('Add action')} onClick={() => setEditing('new')}><Plus aria-hidden="true" /></Button>
    }>
      {actions.length > 0 && (
        <ul>
          {actions.map((action) => {
            const Icon = actionIcon(action);
            const terminal = terminals.filter(({ labels }) => labels?.['herdsman.action'] === action.id).pop();
            const state = terminal && actionState(terminal);
            const word = state === 'error' ? t('Failed') : t('Running');
            return (
              <li key={action.id} className="group/action flex items-center pr-2">
                <DetailsRow className="w-auto flex-1" aria-label={t('Run {name}', { name: action.name })} title={action.command} disabled={!folder || pending}
                  onClick={() => { run(action); leaveDetails(); }}>
                  {state ? <StatusDot status={state} label="" className="appear" /> : <Icon aria-hidden="true" />}
                  <span className="truncate">{action.name}</span>
                </DetailsRow>
                {folder && state && (
                  <Button variant="muted" size="xs" className="shrink-0 appear" aria-label={t('Show the terminal of {name}, {word}', { name: action.name, word: word.toLowerCase() })} title={t('Show the terminal')}
                    onClick={() => { usePanelStore.getState().showTerminal(folder, terminal.address); leaveDetails(); }}>
                    {word}
                  </Button>
                )}
                <Button variant="muted" size="icon-sm" className="shrink-0 opacity-0 group-hover/action:opacity-100 focus-visible:opacity-100"
                  aria-label={t('Edit {name}', { name: action.name })} title={t('Edit {name}', { name: action.name })} onClick={() => setEditing(action)}>
                  <Pencil aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <DetailsRow disabled={!folder} aria-keyshortcuts={shortcutLabel(zedKey, true)} onClick={() => { if (folder) openInZed(folder); leaveDetails(); }}>
        <SquareArrowOutUpRight aria-hidden="true" />
        {t('Open in Zed')}
        {zedKey && <Kbd aria-hidden="true" className="ml-auto">{shortcutLabel(zedKey)}</Kbd>}
      </DetailsRow>
      {editing && <ActionDialog projectId={projectId} action={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </DetailsBlock>
  );
}

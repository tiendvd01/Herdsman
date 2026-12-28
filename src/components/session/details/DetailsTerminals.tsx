import { ActionState, actionState, useTerminals } from '@/components/terminal/TerminalPanel';
import { useProjectActions } from '@/lib/queries';
import type { Folder } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { DetailsBlock, DetailsRow, leaveDetails } from './DetailsBlock';
import { t } from '@/lib/i18n';

/** The terminals of the folder that belong to none of the actions of the project. */
export function DetailsTerminals({ projectId, folder }: { projectId: string; folder: Folder }) {
  const { data: actions } = useProjectActions(projectId);
  const { terminals } = useTerminals(folder, true);
  const others = terminals.filter(({ labels }) => !actions?.some(({ id }) => id === labels?.['herdsman.action']));
  if (!actions || !others.length) return null;
  return (
    <DetailsBlock title={t('Terminals')}>
      <ul>
        {others.map((terminal) => {
          const state = actionState(terminal);
          return (
            <li key={terminal.address}>
              <DetailsRow title={terminal.name} onClick={() => { usePanelStore.getState().showTerminal(folder, terminal.address); leaveDetails(); }}>
                <ActionState terminals={[terminal]} />
                <span className="min-w-0 flex-1 truncate text-left">{terminal.name}</span>
                {/* The robot already says it to screen readers. */}
                {state && <span aria-hidden="true" className="text-xs text-muted-foreground">{state === 'error' ? t('Failed') : t('Running')}</span>}
              </DetailsRow>
            </li>
          );
        })}
      </ul>
    </DetailsBlock>
  );
}

// The actions that still prepare the worktree of a session, and those that failed.
import { useQuery } from '@tanstack/react-query';
import { SquareTerminal } from 'lucide-react';
import { terminalName } from '@/components/terminal/TerminalPanel';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { sessionFolder } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { COLUMN } from './MessageList';
import { t } from '@/lib/i18n';

export function SetupStrip({ session, visible }: { session: Session; visible: boolean }) {
  const folder = sessionFolder(session);
  const names = useUiStore((s) => s.terminalNames);
  // terminals:changed refreshes the list.
  const { data: terminals = [] } = useQuery({
    queryKey: qk.folderTerminals(folder.path),
    queryFn: () => api.folderTerminalList(folder),
    enabled: visible && session.worktree && session.listed && !session.folder_missing,
    retry: false,
  });
  // 130: the user stopped it with Ctrl+C.
  const setups = terminals.filter(({ labels }) => labels?.['herdsman.setup'] && !['0', '130'].includes(labels['herdsman.exit'] ?? ''));
  if (!setups.length) return null;
  return (
    <section aria-label={t('Worktree setup')} className={`${COLUMN} pb-2 appear`}>
      {/* In a thread that is not on view the system would still draw the glass. */}
      <ul className="glass divide-y divide-border rounded-2xl">
        {setups.map((terminal) => {
          const code = terminal.labels?.['herdsman.exit'];
          return (
            <li key={terminal.address} className="flex min-h-9 items-center gap-2 px-3 py-1">
              <StatusDot status={code ? 'error' : 'working'} label="" />
              <span className="min-w-0 flex-1 truncate text-xs">
                <span className="font-semibold">{terminalName(terminal, names, 1)}</span>
                {code ? t(' failed with exit code {code}', { code }) : t(' prepares the worktree')}
              </span>
              <Button size="xs" variant="ghost" onClick={() => usePanelStore.getState().showTerminal(folder, terminal.address)}>
                <SquareTerminal aria-hidden="true" /> {t('Show terminal')}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

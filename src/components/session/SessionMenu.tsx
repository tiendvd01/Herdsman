// What the user can do with a session, as the context menu of its row or as a button in the title line.
import { useRef, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { RenameDialog } from '@/components/project/RenameDialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { requestClose, requestDelete } from '@/lib/actions';
import { api } from '@/lib/api';
import { qk } from '@/lib/queries';
import { sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { usePanelStore } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';

export function SessionMenu({ session, onView, row }: { session: Session; onView: boolean; row?: ReactElement }) {
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const logChosen = useRef(false);
  const label = `Options for thread ${sessionTitle(session)}`;

  /** The log takes the focus, so it opens after the menu has given the focus back. */
  function onClosed() {
    if (!logChosen.current) return;
    logChosen.current = false;
    if (!onView) useUiStore.getState().showSession(session.project_id, session.id);
    usePanelStore.getState().openLog(session.id);
  }
  const items = (
    <>
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => { logChosen.current = true; }}>View log</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
        {session.listed && <DropdownMenuItem onSelect={() => requestClose(qc, session)}>Settle thread</DropdownMenuItem>}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem destructive onSelect={() => requestDelete(session)}>Delete thread</DropdownMenuItem>
    </>
  );

  return (
    <>
      {row ? <SidebarContextMenu row={row} label={label} onClosed={onClosed}>{items}</SidebarContextMenu> : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="muted" size="icon-sm" className="shrink-0" aria-label={label} title="Thread menu"><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
            onClosed();
          }}>{items}</DropdownMenuContent>
        </DropdownMenu>
      )}
      <RenameDialog open={renaming} onOpenChange={setRenaming} title="Rename thread" initial={session.title ?? ''}
        onSave={async (title) => {
          await api.sessionRename(session.id, title);
          void qc.invalidateQueries({ queryKey: qk.allSessions });
        }} />
    </>
  );
}

// What the user can do with a session, as the context menu of its row or as a button in the title line.
import { useRef, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { ProjectCodegraphDialog } from '@/components/project/ProjectCodegraphDialog';
import { RenameDialog } from '@/components/project/RenameDialog';
import { Button, Kbd } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { openInNeovim, openInRex, openInZed, requestClose } from '@/lib/actions';
import { api } from '@/lib/api';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { qk } from '@/lib/queries';
import { sessionFolder, sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';

/** `onView`: the shortcuts for the session on view work for this one. */
export function SessionMenu({ session, onView, row }: { session: Session; onView: boolean; row?: ReactElement }) {
  const qc = useQueryClient();
  const bindings = useShortcutBindings();
  const [dialog, setDialog] = useState<'rename' | 'codegraph'>();
  const closeDialog = () => setDialog(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const logChosen = useRef(false);
  const folder = sessionFolder(session);
  const gone = session.folder_missing;
  const label = `Options for session ${sessionTitle(session)}`;

  const editor = (name: string, id: 'open-in-zed' | 'open-in-neovim', open: typeof openInZed) => {
    const shortcut = onView && !gone ? effectiveShortcut(id, bindings) : undefined;
    return (
      <DropdownMenuItem disabled={gone} aria-keyshortcuts={shortcut && shortcutLabel(shortcut, true)} onSelect={() => open(folder)}>
        {name}
        {shortcut && <Kbd aria-hidden="true" className="ml-auto">{shortcutLabel(shortcut)}</Kbd>}
      </DropdownMenuItem>
    );
  };
  /** The drawer takes the focus, so it opens after the menu has given the focus back. */
  function onClosed() {
    if (!logChosen.current) return;
    logChosen.current = false;
    if (!onView) useUiStore.getState().showSession(session.project_id, session.id);
    useFileStore.getState().openLog(session.id);
  }
  const items = (
    <>
      <DropdownMenuGroup>
        {editor('Open in Zed', 'open-in-zed', openInZed)}
        {editor('Open in Neovim', 'open-in-neovim', openInNeovim)}
        <DropdownMenuItem disabled={gone} onSelect={() => openInRex(folder)}>Open in Terminal</DropdownMenuItem>
        {session.worktree && (
          <DropdownMenuItem disabled={gone} onSelect={() => setDialog('codegraph')}>CodeGraph Index…</DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => { logChosen.current = true; }}>View log</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog('rename')}>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => requestClose(qc, session)}>Close session</DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );

  return (
    <>
      {row ? <SidebarContextMenu row={row} label={label} onClosed={onClosed}>{items}</SidebarContextMenu> : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="muted" size="icon-sm" className="shrink-0" aria-label={label} title="Session menu"><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
            onClosed();
          }}>{items}</DropdownMenuContent>
        </DropdownMenu>
      )}
      <RenameDialog open={dialog === 'rename'} onOpenChange={closeDialog} title="Rename session" initial={session.title ?? ''}
        onSave={async (title) => {
          await api.sessionRename(session.id, title);
          void qc.invalidateQueries({ queryKey: qk.allSessions });
        }} />
      {dialog === 'codegraph' && <ProjectCodegraphDialog session={session} onClose={closeDialog} />}
    </>
  );
}

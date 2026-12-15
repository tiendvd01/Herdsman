// rename, archive, delete a workspace; warns when the worktree has uncommitted changes.
import { useEffect, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import { Button, Kbd } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarContextMenu } from '@/components/layout/SidebarContextMenu';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { ProjectCodegraphDialog } from '@/components/project/ProjectCodegraphDialog';
import { RenameDialog } from '@/components/project/RenameDialog';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { openInRex, openWorkspaceInNeovim, openWorkspaceInZed } from '@/lib/actions';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import type { Project, Workspace } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';

export function WorkspaceMenu({ ws, row, moveTo }: {
  ws: Workspace;
  row?: ReactElement;
  moveTo?: { projects: Project[]; run: (projectId: string) => void };
}) {
  const qc = useQueryClient();
  const bindings = useShortcutBindings();
  const zedShortcut = effectiveShortcut('open-in-zed', bindings);
  const neovimShortcut = effectiveShortcut('open-in-neovim', bindings);
  const neovimDisabled = ws.worktree_removed || ws.archived_at != null;
  const isCurrent = useUiStore((s) => s.screen === 'projects' && s.workspaceId === ws.id);
  const [codegraphOpen, setCodegraphOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [choosingProject, setChoosingProject] = useState(false);
  const [action, setAction] = useState<'archive' | 'delete' | null>(null);
  const [removeWt, setRemoveWt] = useState(false);
  const [dirty, setDirty] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const isWt = ws.dir_kind === 'worktree' && !ws.worktree_removed;

  useEffect(() => {
    if (!action) return;
    setRemoveWt(false);
    setDirty(null);
    if (isWt) api.workspaceDirtyCheck(ws.id).then((d) => setDirty(d.files)).catch(() => setDirty([]));
  }, [action, isWt, ws.id]);

  async function run() {
    setBusy(true);
    try {
      const confirmDirty = removeWt && !!dirty?.length;
      if (action === 'archive') {
        await api.workspaceArchive(ws.id, removeWt, confirmDirty);
        toast('Workspace archived. Find it again via history search.');
      } else {
        await api.workspaceDelete(ws.id, removeWt, confirmDirty);
        toast('Workspace deleted. Find its sessions under All sessions.');
      }
      // Only leave the workspace when it is the one being viewed.
      const ui = useUiStore.getState();
      ui.hideReopenedWorkspace(ws.id);
      if (ui.workspaceId === ws.id) ui.selectWorkspace(ws.project_id, null);
      qc.invalidateQueries({ queryKey: ['workspaces'] });
      setAction(null);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  const label = `Options for workspace ${ws.name ?? 'New workspace'}`;
  const items = (
    <>
      <DropdownMenuGroup>
        <DropdownMenuItem
          disabled={ws.worktree_removed}
          aria-keyshortcuts={isCurrent ? shortcutLabel(zedShortcut, true) : undefined}
          onSelect={() => void openWorkspaceInZed(ws.id)}
        >
          Open in Zed
          {isCurrent && <Kbd aria-hidden="true" className="ml-auto">{shortcutLabel(zedShortcut)}</Kbd>}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={neovimDisabled}
          aria-keyshortcuts={isCurrent && !neovimDisabled && neovimShortcut ? shortcutLabel(neovimShortcut, true) : undefined}
          onSelect={() => void openWorkspaceInNeovim(ws.id)}
        >
          Open in Neovim
          {isCurrent && !neovimDisabled && neovimShortcut && <Kbd aria-hidden="true" className="ml-auto">{shortcutLabel(neovimShortcut)}</Kbd>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={ws.worktree_removed || ws.archived_at != null}
          onSelect={() => void openInRex(ws.id)}>
          Open in Terminal
        </DropdownMenuItem>
        {isWt && ws.deleted_at == null && (
          <DropdownMenuItem onSelect={() => setCodegraphOpen(true)}>CodeGraph Index…</DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
        {moveTo && <DropdownMenuItem onSelect={() => setChoosingProject(true)}>Move to project…</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => setAction('archive')}>Archive</DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem destructive onSelect={() => setAction('delete')}>
          Delete workspace
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );

  return (
    <>
      {row ? (
        <SidebarContextMenu row={row} label={label}>{items}</SidebarContextMenu>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={label} onClick={(event) => event.stopPropagation()}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">{items}</DropdownMenuContent>
        </DropdownMenu>
      )}
      {codegraphOpen && isWt && ws.deleted_at == null && (
        <ProjectCodegraphDialog workspace={ws} onClose={() => setCodegraphOpen(false)} />
      )}
      <RenameDialog
        open={renaming}
        onOpenChange={setRenaming}
        title="Rename workspace"
        initial={ws.name ?? ''}
        onSave={async (name) => {
          await api.workspaceRename(ws.id, name);
          qc.invalidateQueries({ queryKey: ['workspaces'] });
        }}
      />
      {moveTo && (
        <Dialog open={choosingProject} onOpenChange={setChoosingProject}>
          <DialogContent>
            <DialogHeader title="Move workspace to project" description="The workspace keeps its working folder and conversations." />
            {moveTo.projects.map((project) => (
              <Button key={project.id} variant="outline" title={project.path} onClick={() => {
                setChoosingProject(false);
                moveTo.run(project.id);
              }}>{project.name}</Button>
            ))}
          </DialogContent>
        </Dialog>
      )}
      <ConfirmDialog
        open={!!action}
        onOpenChange={(o) => !o && setAction(null)}
        destructive={action === 'delete'}
        busy={busy}
        title={action === 'archive' ? 'Archive workspace?' : 'Delete workspace?'}
        description={
          action === 'archive'
            ? 'The workspace is hidden from the sidebar; its conversation history is kept and still searchable. Running sessions will stop.'
            : 'Running sessions will stop. Their conversations will be kept under All sessions.'
        }
        confirmLabel={action === 'archive' ? 'Archive' : 'Delete'}
        onConfirm={run}
      >
        {isWt ? (
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={removeWt} onChange={(e) => setRemoveWt(e.target.checked)} />
              Also delete worktree <span className="font-mono text-xs text-muted-foreground">{ws.branch}</span>
            </label>
            {removeWt && dirty && dirty.length ? (
              <div className="rounded-md border border-warn-border bg-warn-bg p-3 text-xs text-warn-fg">
                <p className="mb-1 font-medium">The worktree has {dirty.length} uncommitted {dirty.length === 1 ? 'file' : 'files'} — they will be lost if deleted:</p>
                <ul className="max-h-28 overflow-y-auto font-mono">
                  {dirty.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  );
}

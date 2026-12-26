// The actions of a project in the title line: a button for the one used last, and a menu with all of them.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Pencil, Play, Plus, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { openTerminal } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { useProjectActions } from '@/lib/queries';
import type { Folder, ProjectAction } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { ActionDialog } from './ActionDialog';

export const actionIcon = (action: ProjectAction) => action.on_worktree_create ? Wrench : Play;

/** Runs an action in the folder and shows its terminal. Nothing happens while the folder is null or another one starts. */
export function useRunAction(projectId: string, folder: Folder | null) {
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: ({ folder, action }: { folder: Folder; action: ProjectAction }) => api.projectActionRun(folder, action.id),
    onSuccess: (terminal, { folder }) => openTerminal(qc, folder, terminal),
    onError: (error) => toast(errMsg(error), 'error'),
  });
  function run(action: ProjectAction) {
    if (!folder || start.isPending) return;
    useUiStore.setState((s) => ({ lastActions: { ...s.lastActions, [projectId]: action.id } }));
    start.mutate({ folder, action });
  }
  return { run, pending: start.isPending };
}

/** `folder`: where the actions run; null while they cannot. */
export function ProjectActions({ projectId, folder }: { projectId: string; folder: Folder | null }) {
  const { data: actions } = useProjectActions(projectId);
  const last = useUiStore((s) => s.lastActions[projectId]);
  const [editing, setEditing] = useState<ProjectAction | 'new'>();
  const { run, pending } = useRunAction(projectId, folder);

  if (!actions) return null;
  const main = actions.find(({ id }) => id === last) ?? actions.find((action) => !action.on_worktree_create) ?? actions[0];
  const MainIcon = main && actionIcon(main);
  return (
    <>
      {main ? (
        <div role="group" aria-label="Actions" className="flex shrink-0">
          <Button variant="outline" size="xs" className="max-w-40 rounded-r-none focus-visible:z-10 @max-md/title:w-7 @max-md/title:px-0"
            aria-label={`Run ${main.name}`} title={`Run ${main.name}`} disabled={!folder || pending} onClick={() => run(main)}>
            <MainIcon aria-hidden="true" className="size-3.5!" />
            <span className="truncate @max-md/title:hidden">{main.name}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="xs" className="rounded-l-none border-l-0 px-1 focus-visible:z-10" aria-label="All actions" title="All actions">
                <ChevronDown aria-hidden="true" className="size-3.5!" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-72">
              <DropdownMenuGroup>
                {actions.map((action) => {
                  const Icon = actionIcon(action);
                  return (
                    <div key={action.id} role="none" className="flex items-center gap-0.5">
                      <DropdownMenuItem className="min-w-0 flex-1" title={action.command} disabled={!folder || pending} onSelect={() => run(action)}>
                        <Icon aria-hidden="true" className="shrink-0" />
                        <span className="truncate">{action.name}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem className="w-8 shrink-0 justify-center px-0 text-muted-foreground" aria-label={`Edit ${action.name}`} title={`Edit ${action.name}`}
                        onSelect={() => setEditing(action)}>
                        <Pencil aria-hidden="true" className="size-3.5!" />
                      </DropdownMenuItem>
                    </div>
                  );
                })}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => setEditing('new')}><Plus aria-hidden="true" /> Add action</DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        <Button variant="muted" size="xs" className="shrink-0" aria-label="Add action" title="Add action" onClick={() => setEditing('new')}>
          <Plus aria-hidden="true" className="size-3.5!" /> <span className="@max-md/title:hidden">Add action</span>
        </Button>
      )}
      {editing && <ActionDialog projectId={projectId} action={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />}
    </>
  );
}

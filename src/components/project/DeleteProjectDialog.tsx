import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { agentsKeepRunning, projectAgentCount } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import type { Project } from '@/lib/types';
import { useUiStore } from '@/stores/useUiStore';
import { toast } from '@/components/ui/toast';

export function DeleteProjectDialog({ project, open, onOpenChange, permanent = false }: { project: Project; open: boolean; onOpenChange: (o: boolean) => void; permanent?: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const agents = useQuery({
    queryKey: ['project-agents', project.id],
    queryFn: () => projectAgentCount(qc, project.id),
    enabled: open && !permanent,
    gcTime: 0,
    retry: false,
  });
  return (
    <ConfirmDialog
      // Waits for the agent count, so a screen reader announces the whole description.
      open={open && (permanent || !agents.isPending)}
      onOpenChange={(next) => { if (!busy) onOpenChange(next); }}
      busy={busy}
      title={permanent ? `Permanently delete “${project.name}”?` : `Close project “${project.name}”?`}
      description={permanent
        ? 'Running processes will be stopped. The project, its workspaces, and session history will be deleted from Herdsman. Project files and worktree folders stay on disk.'
        : `The project will stay in Herdsman. You can reopen it from Closed projects.${agents.isError
          ? ' Could not check for running agents.' : agentsKeepRunning(agents.data ?? 0)}`}
      confirmLabel={permanent ? 'Delete permanently' : 'Close project'}
      destructive={permanent}
      onConfirm={async () => {
        setBusy(true);
        try {
          await api.projectDelete(project.id, permanent);
          const ui = useUiStore.getState();
          if (ui.projectId === project.id) ui.selectWorkspace('', null);
          qc.invalidateQueries();
          onOpenChange(false);
          toast(`${permanent ? 'Deleted' : 'Closed'} project ${project.name}`);
        } catch (e) {
          toast(errMsg(e), 'error');
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

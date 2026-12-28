import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { agentsWillStop, projectAgentCount } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import type { Project } from '@/lib/types';
import { toast } from '@/components/ui/toast';
import { t } from '@/lib/i18n';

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
      title={permanent ? t('Permanently delete “{name}”?', { name: project.name }) : t('Close project “{name}”?', { name: project.name })}
      description={permanent
        ? t('Running processes will be stopped. The project and its threads will be deleted from Herdsman. Project files and worktree folders stay on disk.')
        : `${t('The project will stay in Herdsman. You can reopen it from Closed projects.')}${agents.isError
          ? t(' Could not check for running agents. Any that run will be stopped.') : agentsWillStop(agents.data ?? 0)}`}
      confirmLabel={permanent ? t('Delete permanently') : agents.data ? t('Stop and close') : t('Close project')}
      destructive={permanent}
      onConfirm={async () => {
        setBusy(true);
        try {
          await api.projectDelete(project.id, permanent);
          qc.invalidateQueries();
          onOpenChange(false);
          toast(permanent ? t('Deleted project {name}', { name: project.name }) : t('Closed project {name}', { name: project.name }));
        } catch (e) {
          toast(errMsg(e), 'error');
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

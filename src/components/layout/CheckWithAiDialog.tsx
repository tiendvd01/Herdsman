import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setComposerDraft } from '@/components/composer/Composer';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Label, NativeSelect } from '@/components/ui/input';
import { createSession, reopenSavedProject } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useGitHubProjects, useWorktrees } from '@/lib/queries';
import { folderName } from '@/lib/sessions';
import { useUiStore } from '@/stores/useUiStore';

export function promptExcerpt(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit)}\n[Truncated. See GitHub for the full text.]` : text;
}

export function CheckWithAiDialog({
  repository, number, title, projectId, preferredBranch, action = 'Check', getPrompt, onClose, onReturnFocus,
}: {
  repository: string;
  number: number;
  title: string;
  projectId?: string;
  preferredBranch?: string | null;
  action?: 'Check' | 'Rebase';
  getPrompt: () => string | Promise<string>;
  onClose: () => void;
  onReturnFocus: () => void;
}) {
  const currentProject = useUiStore((state) => state.projectId);
  const qc = useQueryClient();
  const projects = useGitHubProjects();
  const projectOptions = projects.data ?? [];
  const [chosenProject, setChosenProject] = useState<string>();
  const matches = projectOptions.filter((option) => option.repository.toLowerCase() === repository.toLowerCase());
  const match = matches.find(({ id }) => id === currentProject) ?? (matches.length === 1 ? matches[0] : undefined);
  const project = projectOptions.find(({ id }) => id === (chosenProject ?? projectId ?? match?.id));
  const worktrees = useWorktrees(project?.id ?? null);
  // The path of a worktree, '' for the project folder, undefined until the user chooses.
  const [chosenPath, setChosenPath] = useState<string>();
  const path = chosenPath ?? (preferredBranch && worktrees.data?.find(({ branch }) => branch === preferredBranch)?.path) ?? '';
  const [engine, setEngine] = useState<'claude' | 'codex'>('claude');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const inFlight = useRef(false);

  async function openSession() {
    if (!project || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    try {
      const prompt = await getPrompt();
      if (project.closed) await reopenSavedProject(qc, project.id);
      const session = await createSession(qc, {
        projectId: project.id, place: path ? { kind: 'worktree', path } : { kind: 'project' }, engine,
        title: `${action} ${repository} #${number}`,
      });
      setComposerDraft(session.id, prompt);
      useUiStore.getState().showSession(project.id, session.id);
    } catch (error) {
      setFailure(errMsg(error));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const loading = projects.isPending || worktrees.isLoading;
  const loadError = projects.isError ? 'Could not load projects.' : worktrees.isError && 'Could not load worktrees.';
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !inFlight.current) onClose(); }}>
      <DialogContent hideClose={pending} onCloseAutoFocus={(event) => {
        event.preventDefault();
        onReturnFocus();
      }}>
        <DialogHeader title={action === 'Rebase' ? 'Rebase' : 'Check with AI'} description={`${repository} #${number} · ${title}`} />
        <div className="flex flex-col gap-2">
          <Label htmlFor="ai-check-project">Project</Label>
          <NativeSelect id="ai-check-project" value={project?.id ?? ''} disabled={pending || !projectOptions.length} onChange={(event) => {
            setChosenProject(event.target.value);
            setChosenPath(undefined);
          }}>
            <option value="" disabled>{projects.isPending ? 'Loading projects…' : 'Choose a project'}</option>
            {projectOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
          <Label htmlFor="ai-check-place">Where to run</Label>
          <NativeSelect id="ai-check-place" value={path} disabled={pending || !project} onChange={(event) => setChosenPath(event.target.value)}>
            <option value="">Project folder</option>
            {worktrees.data?.map((tree) => <option key={tree.path} value={tree.path}>{tree.branch ?? folderName(tree.path)}</option>)}
          </NativeSelect>
          <Label htmlFor="ai-check-engine">Engine</Label>
          <NativeSelect id="ai-check-engine" value={engine} disabled={pending} onChange={(event) => setEngine(event.target.value === 'codex' ? 'codex' : 'claude')}>
            <option value="claude">Claude</option>
            <option value="codex">Codex</option>
          </NativeSelect>
        </div>
        {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}
        {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button disabled={loading || !project || pending} onClick={() => void openSession()}>
            {pending ? 'Preparing session…' : 'Open session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

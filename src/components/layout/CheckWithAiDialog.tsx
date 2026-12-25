import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { setComposerDraft } from '@/components/composer/Composer';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Label, NativeSelect } from '@/components/ui/input';
import { createSession, reopenSavedProject } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk, useGitHubProjects, useWorktrees } from '@/lib/queries';
import { folderName } from '@/lib/sessions';
import { isOn, TURN_ON, useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';

/** No path, because it does not start with a slash. */
const NEW_WORKTREE = 'new';

export function promptExcerpt(text: string, limit: number) {
  return text.length > limit ? `${text.slice(0, limit)}\n[Truncated. See GitHub for the full text.]` : text;
}

export function CheckWithAiDialog({
  repository, number, title, projectId, account, preferredBranch, branchPending = false, action = 'Check', getPrompt, onClose, onReturnFocus,
}: {
  repository: string;
  number: number;
  title: string;
  projectId?: string;
  /** The account that reads the pull request for a new worktree. Without one there is no pull request. */
  account?: string;
  /** The local branch of the pull request. */
  preferredBranch?: string | null;
  /** Its branch is known soon. */
  branchPending?: boolean;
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
  const isOfRepository = (option: { repository: string }) => option.repository.toLowerCase() === repository.toLowerCase();
  const matches = projectOptions.filter(isOfRepository);
  const match = matches.find(({ id }) => id === currentProject) ?? (matches.length === 1 ? matches[0] : undefined);
  const project = projectOptions.find(({ id }) => id === (chosenProject ?? projectId ?? match?.id));
  const worktrees = useWorktrees(project?.id ?? null);
  const branches = useQuery({
    queryKey: qk.branches(project?.id ?? ''),
    queryFn: () => api.gitBranches({ projectId: project!.id }),
    enabled: !!project && !!preferredBranch,
  });
  const existing = preferredBranch ? worktrees.data?.find(({ branch }) => branch === preferredBranch) : undefined;
  const inProjectFolder = !!preferredBranch && branches.data?.current === preferredBranch;
  // In another repository, the number is that of another pull request. A branch can only be in one place.
  const canCheckOut = !!account && !!project && isOfRepository(project) && !existing && !inProjectFolder;
  // The path of a worktree, '' for the project folder, NEW_WORKTREE for one with the pull request, undefined until the user chooses.
  const [chosenPath, setChosenPath] = useState<string>();
  const path = chosenPath ?? existing?.path ?? (canCheckOut ? NEW_WORKTREE : '');
  const providers = useProviderStore((s) => s.providers).filter(isOn);
  const [chosenProvider, setChosenProvider] = useState<string>();
  const provider = chosenProvider ?? providers[0]?.id;
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const inFlight = useRef(false);

  async function openSession() {
    if (!project || !provider || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    try {
      const prompt = await getPrompt();
      if (project.closed) await reopenSavedProject(qc, project.id);
      const session = await createSession(qc, {
        projectId: project.id, provider,
        place: path === NEW_WORKTREE && canCheckOut ? { kind: 'pull_request', number, account } : path ? { kind: 'worktree', path } : { kind: 'project' },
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

  const loading = branchPending || projects.isPending || worktrees.isLoading || branches.isLoading;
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
          <NativeSelect id="ai-check-place" aria-describedby={path === NEW_WORKTREE ? 'ai-check-place-hint' : undefined} value={path} disabled={pending || !project} onChange={(event) => setChosenPath(event.target.value)}>
            <option value="">Project folder</option>
            {canCheckOut && <option value={NEW_WORKTREE}>New worktree of #{number}</option>}
            {worktrees.data?.map((tree) => <option key={tree.path} value={tree.path}>{tree.branch ?? folderName(tree.path)}</option>)}
          </NativeSelect>
          {path === NEW_WORKTREE && (
            <p id="ai-check-place-hint" className="text-xs text-muted-foreground">The actions that prepare new worktrees run on the code of the pull request.</p>
          )}
          <Label htmlFor="ai-check-provider">Provider</Label>
          <NativeSelect id="ai-check-provider" value={provider ?? ''} disabled={pending || !provider} onChange={(event) => setChosenProvider(event.target.value)}>
            {!provider && <option value="">{TURN_ON}</option>}
            {providers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </NativeSelect>
        </div>
        {loadError && <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert>}
        {failure && <Alert variant="destructive"><AlertDescription>{failure}</AlertDescription></Alert>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
          <Button disabled={loading || !project || !provider || pending} onClick={() => void openSession()}>
            {pending ? 'Preparing session…' : 'Open session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

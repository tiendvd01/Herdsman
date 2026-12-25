// The Projects screen: every saved project, the closed ones apart. Choosing one opens it as a tab of the title bar.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Folders, Plus, Trash2 } from 'lucide-react';
import { useObjectUrl } from '@/components/layout/GitHubDetailMarkdown';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { ProjectLetter } from '@/components/layout/ProjectPickerSidebar';
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { openProject } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { usePathLabel } from '@/lib/homePath';
import { useSavedProjects } from '@/lib/queries';
import type { Project } from '@/lib/types';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';

export function ProjectsView() {
  const projects = useSavedProjects();
  const pathLabel = usePathLabel();
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<Project | null>(null);
  const query = search.trim().toLowerCase();
  const byId = new Map((projects.data ?? []).map((project) => [project.id, project]));
  const shown = readProjectOrder([...byId.keys()]).map((id) => byId.get(id)!)
    .filter(({ name, path }) => !query || [name, path, pathLabel(path)].some((text) => text.toLowerCase().includes(query)));
  // The open ones come first, in the order of their tabs.
  const open = shown.filter((project) => !project.closed);
  const closed = shown.filter((project) => project.closed);

  return (
    <section aria-labelledby="projects-title" className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader id="projects-title" title="Projects" />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-code px-4 py-2">
        <Input aria-label="Search projects" placeholder="Search projects…" className="max-w-xs bg-surface" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button onClick={() => useUiStore.getState().setAddProjectOpen(true)}>
          <Plus aria-hidden="true" data-icon="inline-start" />Add project
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {projects.isPending && <p role="status" className="text-sm text-muted-foreground">Loading projects…</p>}
        {projects.isError && (
          <div className="flex items-center gap-2">
            <p role="alert" className="text-sm">Could not load projects.</p>
            <Button size="sm" variant="outline" onClick={() => void projects.refetch()}>Retry</Button>
          </div>
        )}
        {projects.isSuccess && shown.length === 0 && (
          <Empty>
            <EmptyMedia><Folders aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>{query ? 'No projects match your search.' : 'No projects yet. Add a folder from this machine.'}</EmptyDescription>
          </Empty>
        )}
        {open.length > 0 && (
          <ul aria-label="Open projects" className={GRID}>
            {open.map((project) => <ProjectCard key={project.id} project={project} />)}
          </ul>
        )}
        {closed.length > 0 && (
          <section aria-labelledby="closed-projects-title" className={cn('flex flex-col gap-2', open.length > 0 && 'mt-6')}>
            <h2 id="closed-projects-title" className="text-xs font-medium text-muted-foreground">Closed projects</h2>
            <ul aria-labelledby="closed-projects-title" className={GRID}>
              {closed.map((project) => <ProjectCard key={project.id} project={project} onDelete={() => setDeleting(project)} />)}
            </ul>
          </section>
        )}
      </div>
      {deleting && <DeleteProjectDialog project={deleting} open permanent onOpenChange={() => setDeleting(null)} />}
    </section>
  );
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-2';

/** Opens the project on a click. A closed one can also be deleted for good. */
function ProjectCard({ project, onDelete }: { project: Project; onDelete?: () => void }) {
  const qc = useQueryClient();
  const pathLabel = usePathLabel();
  return (
    <li className="relative">
      <button type="button" onClick={() => void openProject(qc, project.id).catch((error) => toast(errMsg(error), 'error'))}
        className="flex h-full w-full items-center gap-3 rounded-lg border-[1.5px] border-edge bg-surface p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ProjectIcon project={project} className="size-9 rounded-md text-lg" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <TruncatedText className="truncate text-sm font-semibold">{project.name}</TruncatedText>
          <TruncatedText className="truncate font-mono text-xs text-muted-foreground">{pathLabel(project.path)}</TruncatedText>
          {project.missing && <span className="text-xs text-muted-foreground">Folder missing</span>}
        </span>
        {/* Room for the delete button, which cannot sit inside this button. */}
        {onDelete && <span aria-hidden="true" className="size-7 shrink-0" />}
      </button>
      {onDelete && (
        <Tooltip content="Delete permanently">
          <Button variant="ghost" size="icon-sm" className="absolute top-1/2 right-3 -translate-y-1/2"
            aria-label={`Delete ${project.name} permanently`} onClick={onDelete}>
            <Trash2 />
          </Button>
        </Tooltip>
      )}
    </li>
  );
}

/** The favicon or logo that the project has in its folder, else its letter. */
export function ProjectIcon({ project: { id, name, sort }, className }: { project: Project; className?: string }) {
  const icon = useQuery({
    queryKey: ['project-icon', id],
    queryFn: async () => {
      const bytes = await api.projectIcon(id);
      // The webview knows the other formats by their bytes.
      const svg = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().startsWith('<');
      return bytes.byteLength ? new Blob([bytes], { type: svg ? 'image/svg+xml' : '' }) : null;
    },
    networkMode: 'always',
    retry: false,
    // The tabs always show it, and each new answer loads the picture again.
    refetchOnWindowFocus: false,
  });
  const url = useObjectUrl(icon.data);
  const [broken, setBroken] = useState(false);
  if (url && !broken) return <img src={url} alt="" className={cn('size-5 shrink-0 rounded-[5px] object-contain', className)} onError={() => setBroken(true)} />;
  return <ProjectLetter name={name} sort={sort} className={cn(className, icon.isPending && 'invisible')} />;
}

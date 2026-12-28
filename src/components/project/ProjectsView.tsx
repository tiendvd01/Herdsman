// The Projects screen: every saved project, the closed ones apart. Choosing one opens it as a tab of the title bar.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Folders, Plus, Trash2 } from 'lucide-react';
import { ModuleHeader } from '@/components/layout/ModuleHeader';
import { DeleteProjectDialog } from '@/components/project/DeleteProjectDialog';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyMedia } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { openProject } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { usePathLabel } from '@/lib/homePath';
import { projectIconQuery, useSavedProjects } from '@/lib/queries';
import type { Project } from '@/lib/types';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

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
      <ModuleHeader id="projects-title" title={t('Projects')} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-2">
        <Input aria-label={t('Search projects')} placeholder={t('Search projects…')} className="max-w-xs rounded-full px-4" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button onClick={() => useUiStore.getState().setAddProjectOpen(true)}>
          <Plus aria-hidden="true" data-icon="inline-start" />{t('Add project')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-4">
        {projects.isPending && <p role="status" className="m-auto text-sm text-muted-foreground">{t('Loading projects…')}</p>}
        {projects.isError && (
          <div className="m-auto flex items-center gap-2">
            <p role="alert" className="text-sm">{t('Could not load projects.')}</p>
            <Button size="sm" variant="outline" onClick={() => void projects.refetch()}>{t('Retry')}</Button>
          </div>
        )}
        {projects.isSuccess && shown.length === 0 && (
          <Empty className="m-auto">
            <EmptyMedia><Folders aria-hidden="true" /></EmptyMedia>
            <EmptyDescription>{query ? t('No projects match your search.') : t('No projects yet. Add a folder from this machine.')}</EmptyDescription>
          </Empty>
        )}
        {open.length > 0 && (
          <ul aria-label={t('Open projects')} className={GRID}>
            {open.map((project) => <ProjectCard key={project.id} project={project} />)}
          </ul>
        )}
        {closed.length > 0 && (
          <section aria-labelledby="closed-projects-title" className={cn('flex flex-col gap-2', open.length > 0 && 'mt-6')}>
            <h2 id="closed-projects-title" className="text-xs font-medium text-muted-foreground">{t('Closed projects')}</h2>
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

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-3';

/** Opens the project on a click. A closed one can also be deleted for good. */
function ProjectCard({ project, onDelete }: { project: Project; onDelete?: () => void }) {
  const qc = useQueryClient();
  const pathLabel = usePathLabel();
  return (
    <li className="relative">
      <button type="button" onClick={() => void openProject(qc, project.id).catch((error) => toast(errMsg(error), 'error'))}
        className="flex h-full w-full items-center gap-3 rounded-2xl bg-card p-3 text-left hover:bg-bubble focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ProjectIcon project={project} className="size-9 rounded-lg text-lg" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <TruncatedText className="truncate text-sm font-semibold">{project.name}</TruncatedText>
          <TruncatedText className="truncate font-mono text-xs text-muted-foreground">{pathLabel(project.path)}</TruncatedText>
          {project.missing && <span className="text-xs text-muted-foreground">{t('Folder missing')}</span>}
        </span>
        {/* Room for the delete button, which cannot sit inside this button. */}
        {onDelete && <span aria-hidden="true" className="size-7 shrink-0" />}
      </button>
      {onDelete && (
        <Tooltip content={t('Delete permanently')}>
          <Button variant="ghost" size="icon-sm" className="absolute top-1/2 right-3 -translate-y-1/2"
            aria-label={t('Delete {name} permanently', { name: project.name })} onClick={onDelete}>
            <Trash2 />
          </Button>
        </Tooltip>
      )}
    </li>
  );
}

/** The picture of the project. Without one, or when the user chose a colour, its first letter. */
export function ProjectIcon({ project, className }: { project: Project; className?: string }) {
  const { id, name, color } = project;
  const { data: url, isPending } = useQuery({ ...projectIconQuery(id), enabled: !color });
  const [broken, setBroken] = useState<string>();
  if (!color && url && url !== broken) return <img src={url} alt="" className={cn('size-5 shrink-0 rounded-[5px] object-contain', className)} onError={() => setBroken(url)} />;
  return (
    <span aria-hidden="true" style={color ? { background: `var(--project-${color})` } : undefined}
      className={cn('grid size-5 shrink-0 place-items-center rounded-[5px] text-[11px] leading-none font-bold', color ? 'text-project-foreground' : 'bg-secondary', className, !color && isPending && 'invisible')}>
      {(name.match(/\p{L}/u)?.[0] ?? name[0])?.toUpperCase()}
    </span>
  );
}

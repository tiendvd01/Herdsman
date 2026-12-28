import { Globe } from 'lucide-react';
import { SidebarLayout } from './SidebarLayout';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription } from '@/components/ui/empty';
import type { Project } from '@/lib/types';
import { t } from '@/lib/i18n';

interface Props {
  projects: Project[];
  selectedId?: string;
  /** Offers what belongs to no project under this ID. */
  globalId?: string;
  pending: boolean;
  onRetry?: () => void;
  onSelect: (id: string) => void;
}

const row = 'h-auto min-h-9 shrink-0 justify-start gap-2 rounded-lg px-2 py-1 text-left aria-[current]:bg-selected aria-[current]:font-semibold';

export function ProjectPickerSidebar({ projects, selectedId, globalId, pending, onRetry, onSelect }: Props) {
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of projects) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }

  return (
    <SidebarLayout className="mr-2 w-57 px-0">
      <div className="flex h-panel-bar shrink-0 items-center px-4 text-sm font-semibold">{t('Projects')}</div>
      <nav aria-label={t('Select project')} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        {globalId !== undefined && (
          <Button size="sm" variant="ghost"
            aria-current={selectedId === globalId ? 'true' : undefined}
            className={row} onClick={() => onSelect(globalId)}>
            <span className="grid size-5 shrink-0 place-items-center"><Globe aria-hidden="true" /></span>
            {t('Global')}
          </Button>
        )}
        {pending && <p role="status" className="px-2 py-6 text-center text-xs text-muted-foreground">{t('Loading projects…')}</p>}
        {onRetry && (
          <div className="flex shrink-0 flex-col items-center gap-2 px-2 py-6">
            <p role="alert" className="text-xs">{t('Could not load projects.')}</p>
            <Button variant="outline" size="xs" onClick={onRetry}>{t('Retry')}</Button>
          </div>
        )}
        {!pending && !onRetry && projects.length === 0 && (
          <Empty><EmptyDescription>{t('No projects yet.')}</EmptyDescription></Empty>
        )}
        {projects.map((project) => (
          <Button key={project.id} size="sm" variant="ghost"
            aria-current={selectedId === project.id ? 'true' : undefined} title={project.path}
            className={row} onClick={() => onSelect(project.id)}>
            <ProjectIcon project={project} />
            <span className="min-w-0">
              <span className="block truncate">{project.name}</span>
              {duplicates.has(project.name) && <span className="block whitespace-normal break-all text-xs text-muted-foreground">{project.path}</span>}
            </span>
          </Button>
        ))}
      </nav>
    </SidebarLayout>
  );
}

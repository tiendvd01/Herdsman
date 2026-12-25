import { SidebarLayout } from './SidebarLayout';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription } from '@/components/ui/empty';
import { cn } from '@/lib/utils';
import type { Project } from '@/lib/types';

interface Props {
  projects: Project[];
  selectedId?: string;
  allProjectsId?: string;
  pending: boolean;
  onRetry?: () => void;
  onSelect: (id: string) => void;
}

const row = 'h-auto min-h-8.5 shrink-0 justify-start gap-2 px-2 py-1 text-left aria-[current]:border-edge aria-[current]:bg-selected aria-[current]:font-semibold';

/** The first letter of a project, also on its tab in the title bar when it has no picture. `sort` is its number, which moving the tabs does not change, so it keeps its colour. */
export function ProjectLetter({ name, sort, className }: { name: string; sort: number; className?: string }) {
  return (
    <span aria-hidden="true" style={{ background: `var(--project-${sort % 6 + 1})` }}
      className={cn('grid size-5 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-edge font-display text-[11px] leading-none font-extrabold text-project-foreground', className)}>
      {(name.match(/\p{L}/u)?.[0] ?? name[0])?.toUpperCase()}
    </span>
  );
}

export function ProjectPickerSidebar({ projects, selectedId, allProjectsId, pending, onRetry, onSelect }: Props) {
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const { name } of projects) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }

  return (
    <SidebarLayout className="mr-2 w-57 px-0">
      <div className="flex h-panel-bar shrink-0 items-center border-b-[1.5px] border-edge px-4 font-display text-[17px] font-extrabold">Projects</div>
      <nav aria-label="Select project" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {pending && <p role="status" className="px-2 text-xs text-muted-foreground">Loading projects…</p>}
        {onRetry && (
          <div className="flex shrink-0 flex-col items-start gap-2 px-2">
            <p role="alert" className="text-xs">Could not load projects.</p>
            <Button variant="outline" size="xs" onClick={onRetry}>Retry</Button>
          </div>
        )}
        {!pending && !onRetry && projects.length === 0 && (
          <Empty><EmptyDescription>No projects yet.</EmptyDescription></Empty>
        )}
        {allProjectsId !== undefined && projects.length > 0 && (
          <Button size="sm" variant="ghost"
            aria-current={selectedId === allProjectsId ? 'true' : undefined}
            className={row} onClick={() => onSelect(allProjectsId)}>
            All projects
          </Button>
        )}
        {projects.map(({ id, name, path, sort }) => (
          <Button key={id} size="sm" variant="ghost"
            aria-current={selectedId === id ? 'true' : undefined} title={path}
            className={row} onClick={() => onSelect(id)}>
            <ProjectLetter name={name} sort={sort} />
            <span className="min-w-0">
              <span className="block truncate">{name}</span>
              {duplicates.has(name) && <span className="block whitespace-normal break-all text-xs text-muted-foreground">{path}</span>}
            </span>
          </Button>
        ))}
      </nav>
    </SidebarLayout>
  );
}

import { useQuery } from '@tanstack/react-query';
import { ChevronDown, RefreshCw, Terminal } from 'lucide-react';
import { ProjectIcon } from '@/components/project/ProjectsView';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge, Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { api, errMsg, type OpenHcTerminal } from '@/lib/api';
import { useProjects } from '@/lib/queries';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { useUiStore } from '@/stores/useUiStore';
import { useFolds } from './GitHubListLayout';
import { ModuleHeader } from './ModuleHeader';
import { t, type Text } from '@/lib/i18n';

const kindLabels: Record<OpenHcTerminal['kind'], Text> = {
  session: 'Agent session',
  terminal: 'Terminal',
  'floating-terminal': 'Floating terminal',
  child: 'Child terminal',
};

export function HcTerminals() {
  const terminals = useQuery({
    queryKey: ['open-hc-terminals'],
    queryFn: api.hcTerminalList,
    refetchInterval: 3000,
    retry: false,
  });
  const names = useUiStore((s) => s.terminalNames);
  const rows = terminals.isSuccess ? terminals.data : [];
  const folds = useFolds();
  const { data: projects = [] } = useProjects();
  const byId = new Map(projects.map((project) => [project.id, project]));
  // The open projects in the order of their tabs, then what belongs to none of them.
  const groups = [
    ...readProjectOrder([...byId.keys()]).map((id) => ({ project: byId.get(id), terminals: rows.filter(({ project_id }) => project_id === id) })),
    { project: undefined, terminals: rows.filter(({ project_id }) => !project_id || !byId.has(project_id)) },
  ].filter(({ terminals }) => terminals.length > 0);

  return (
    <section aria-labelledby="hc-terminals-title" className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader id="hc-terminals-title" title={t('HC Terminals')} />
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2">
        <span role="status" className="text-xs text-muted-foreground tabular-nums">
          {terminals.isSuccess && (rows.length === 1 ? t('1 open HC terminal') : t('{count} open HC terminals', { count: rows.length }))}
        </span>
        <Button variant="outline" size="icon-sm" aria-label={t('Refresh HC terminals')} title={t('Refresh HC terminals')}
          disabled={terminals.isFetching} onClick={() => void terminals.refetch()}>
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        {terminals.isPending && <Spinner label={t('Loading HC terminals')} className="m-auto text-muted-foreground" />}
        {terminals.isError && <Alert variant="destructive"><AlertDescription>{errMsg(terminals.error)}</AlertDescription></Alert>}
        {terminals.isSuccess && rows.length === 0 && (
          <Empty className="m-auto">
            <EmptyHeader>
              <EmptyMedia><Terminal aria-hidden="true" /></EmptyMedia>
              <EmptyDescription>{t('No open HC terminals.')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {groups.map(({ project, terminals }) => {
          const key = project?.id ?? '';
          const title = project?.name ?? t('Other terminals');
          const expanded = !folds.folded.has(key);
          return (
            <section key={key} aria-label={title} className="flex flex-col gap-0.5 rounded-2xl bg-card p-1.5">
              <h2 className="text-sm font-semibold">
                <button type="button" aria-expanded={expanded} onClick={() => folds.toggle(key)}
                  className="flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-left transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  {project ? <ProjectIcon project={project} /> : <Terminal aria-hidden="true" className="size-5 shrink-0 p-0.5 text-muted-foreground" />}
                  <span className="wrap-anywhere">{title}</span>
                  <Count>{terminals.length}</Count>
                  <ChevronDown aria-hidden="true" className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? '' : '-rotate-90'}`} />
                </button>
              </h2>
              {expanded && <ul className="divide-y divide-border">
                {terminals.map((terminal) => {
                  const kind = t(kindLabels[terminal.kind]);
                  const name = names[terminal.address] || terminal.name;
                  return (
                    <li key={`${terminal.address}:${terminal.created_ms}`} className="flex flex-col gap-0.5 px-2 py-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="break-all text-sm font-medium">{name || kind}</span>
                        {name && <Badge variant="outline">{kind}</Badge>}
                      </div>
                      <p className="break-all font-mono text-xs text-muted-foreground">
                        {terminal.address}{terminal.parent && t(' · Parent {parent}', { parent: terminal.parent })}
                      </p>
                      {terminal.cwd && <p className="font-mono text-xs break-all text-muted-foreground">{terminal.cwd}</p>}
                    </li>
                  );
                })}
              </ul>}
            </section>
          );
        })}
      </div>
    </section>
  );
}

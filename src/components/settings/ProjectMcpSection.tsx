// MCP servers per project. Herdsman servers can be enabled per project.
// servers Claude loads by itself can be turned off per project, by name.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { api, errMsg, type McpServerInput, type McpServerRef, type McpServerView } from '@/lib/api';
import { McpServerDialog } from './McpServerDialog';
import { McpToolsDrawer } from './McpToolsDrawer';
import { cn } from '@/lib/utils';
import { t, translated } from '@/lib/i18n';

const SCOPE = { project: 'Claude project', local: 'Claude local', user: 'Claude user' } as const;

const target = (server: McpServerView) =>
  server.transport === 'stdio' ? [server.command, ...server.args].filter(Boolean).join(' ') : server.url ?? '';
const LIST = 'divide-y divide-border overflow-clip rounded-2xl bg-card';
const BUILT_IN_NAME = 'herdsman';
const BUILT_IN_DESCRIPTION = 'Lets agents inspect their thread, create Git worktrees and start workers in this project. Available in Claude and Codex.';

const sameServer = (a: McpServerRef | undefined, b: McpServerRef) => a?.name === b.name && a.id === b.id && a.scope === b.scope;
const row = (current: boolean) => cn('group relative hover:bg-accent', current && 'bg-selected hover:bg-selected');

/** Its button takes the presses of the whole row. */
function ServerName({ server, current, onOpen }: { server: McpServerRef; current: boolean; onOpen: (server: McpServerRef, row: HTMLElement) => void }) {
  return (
    <>
    <button type="button" data-drawer-trigger aria-label={t('Show the tools of {name}', { name: server.name })} aria-current={current || undefined}
      className="min-w-0 break-words text-left font-mono outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
      onClick={(event) => onOpen(server, event.currentTarget)}>
      {server.name}
    </button>
    <ChevronRight aria-hidden="true" className="order-last -ml-1 size-3.5 shrink-0 text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" />
    </>
  );
}

export function ProjectMcpSection({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ['project-mcp', projectId] as const;
  const catalog = useQuery({ queryKey, queryFn: () => api.mcpCatalog(projectId) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['project-mcp'] });
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState<McpServerRef>();
  const opener = useRef<HTMLElement>();
  const show = (server: McpServerRef, row: HTMLElement) => { opener.current = row; setShown(server); };
  const [editing, setEditing] = useState<{ server?: McpServerView }>();
  const [removing, setRemoving] = useState<{ server: McpServerView; projects: string[] }>();
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => api.mcpProjectToggle(projectId, id, enabled),
    onSettled: refresh,
  });
  const nativeToggle = useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) => api.mcpNativeToggle(projectId, name, enabled),
    onSettled: refresh,
  });
  const save = useMutation({
    mutationFn: (input: McpServerInput) => api.mcpServerSave(input),
    onSuccess: () => {
      setEditing(undefined);
      queryClient.removeQueries({ queryKey: ['mcp-tools'] });
    },
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async ({ server, confirmed }: { server: McpServerView; confirmed: boolean }) => {
      const impact = await api.mcpServerRemove(server.id, !confirmed);
      if (!confirmed) setRemoving({ server, projects: impact.affected_projects });
    },
    onSettled: (_, __, { confirmed }) => (confirmed ? refresh() : undefined),
  });
  const term = search.trim().toLowerCase();
  const matches = (name: string, detail: string) => name.toLowerCase().includes(term) || detail.toLowerCase().includes(term);
  const servers = catalog.data?.servers.filter((server) => matches(server.name, target(server)));
  const native = catalog.data?.native.filter((server) => matches(server.name, server.source));
  const showBuiltIn = matches(BUILT_IN_NAME, `${t('Built in')} ${t(BUILT_IN_DESCRIPTION)}`);
  const failed = [toggle, nativeToggle, remove].find((mutation) => mutation.isError);
  const error = failed ? errMsg(failed.error) : '';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-44 flex-1 rounded-full px-4" aria-label={t('Search MCP servers')} placeholder={t('Search MCP servers')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button variant="outline" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
          <RefreshCw data-icon="inline-start" /> {t('Refresh')}
        </Button>
        <Button onClick={() => { save.reset(); setEditing({}); }}>
          <Plus data-icon="inline-start" /> {t('Add server')}
        </Button>
      </div>
      {catalog.isPending && <p role="status" className="py-8 text-center text-sm text-muted-foreground">{t('Loading MCP servers…')}</p>}
      {catalog.isError && <Alert variant="destructive"><AlertDescription>{t('Could not load MCP servers. {error}', { error: errMsg(catalog.error) })}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {catalog.data && (
        <>
          <p className="px-4 text-xs text-muted-foreground">{t('Servers you add and enable apply to new Claude threads in this project.')}</p>
          {!showBuiltIn && servers?.length === 0 && native?.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('No matching MCP servers.')}</p>
          )}
          <ul aria-label={t('Herdsman MCP servers')} className={LIST}>
            {showBuiltIn && (
              <li className={cn(row(sameServer(shown, { name: BUILT_IN_NAME })), 'flex flex-col gap-1 px-4 py-3')}>
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <ServerName server={{ name: BUILT_IN_NAME }} current={sameServer(shown, { name: BUILT_IN_NAME })} onOpen={show} />
                  <Badge variant="outline">{t('Built in')}</Badge>
                </span>
                <span className="text-xs text-muted-foreground">{t(BUILT_IN_DESCRIPTION)}</span>
              </li>
            )}
            {servers?.map((server) => (
              <li key={server.id} className={cn(row(sameServer(shown, { name: server.name, id: server.id })), 'flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3')}>
                <div className="flex min-w-40 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <ServerName server={{ name: server.name, id: server.id }} current={sameServer(shown, { name: server.name, id: server.id })} onOpen={show} />
                    <Badge variant="muted">{server.transport}</Badge>
                  </span>
                  <span className="break-all font-mono text-xs text-muted-foreground">{target(server)}</span>
                  {[...server.env, ...server.headers].length > 0 && (
                    <span className="break-all text-xs text-muted-foreground">
                      {[...server.env, ...server.headers].map((item) => `${item.key}=••••`).join('  ')}
                    </span>
                  )}
                  {server.conflict && (
                    <span className="flex items-center gap-1.5 text-xs">
                      <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" /> {translated(server.conflict)}
                    </span>
                  )}
                </div>
                <div className="relative flex shrink-0 items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => { save.reset(); setEditing({ server }); }}>{t('Edit')}</Button>
                  <Button variant="outline" size="sm" disabled={remove.isPending}
                    onClick={() => remove.mutate({ server, confirmed: false })}>{t('Remove')}</Button>
                  <Switch aria-label={t('Enable {name}', { name: server.name })} checked={server.enabled} disabled={toggle.isPending}
                    onCheckedChange={(enabled) => toggle.mutate({ id: server.id, enabled })} />
                </div>
              </li>
            ))}
          </ul>
          <section aria-labelledby="mcp-native-title" className="flex flex-col gap-2 pt-3">
            <h3 id="mcp-native-title" className="px-4 text-sm font-semibold">{t('Loaded by Claude')}</h3>
            <p className="px-4 text-xs text-muted-foreground">{t("Turn a server off to keep it out of new Claude threads in this project. Claude's config files stay unchanged.")}</p>
            {!term && native?.length === 0 && <p className="px-4 text-xs text-muted-foreground">{t('Claude loads no MCP servers of its own for this project.')}</p>}
            <ul className={LIST}>
              {native?.map((server) => (
                <li key={`${server.scope}:${server.name}`} className={cn(row(sameServer(shown, { name: server.name, scope: server.scope })), 'flex items-start justify-between gap-4 px-4 py-3')}>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <ServerName server={{ name: server.name, scope: server.scope, target: server.target }} current={sameServer(shown, { name: server.name, scope: server.scope })} onOpen={show} />
                      <Badge variant="outline">{translated(SCOPE[server.scope] ?? server.scope)}</Badge>
                    </span>
                    <span className="break-all text-xs text-muted-foreground">{server.transport} · {server.source}</span>
                  </div>
                  <Switch aria-label={t('Enable {name}', { name: `${server.name} (${translated(SCOPE[server.scope] ?? server.scope)})` })} className="relative" checked={server.enabled}
                    disabled={nativeToggle.isPending}
                    onCheckedChange={(enabled) => nativeToggle.mutate({ name: server.name, enabled })} />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {editing && (
        <McpServerDialog
          key={editing.server?.id ?? 'new'}
          open
          server={editing.server}
          busy={save.isPending}
          error={save.isError ? errMsg(save.error) : ''}
          onOpenChange={(open) => { if (!open) setEditing(undefined); }}
          onSave={(input) => save.mutate(input)}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => { if (!open) setRemoving(undefined); }}
        title={t('Remove MCP server?')}
        description={removing?.projects.length
          ? t('New Claude threads in these projects stop getting {name}: {projects}.', { name: removing.server.name, projects: removing.projects.join(', ') })
          : t('No projects use this server.')}
        confirmLabel={t('Remove server')}
        destructive
        onConfirm={() => {
          if (!removing) return;
          remove.mutate({ server: removing.server, confirmed: true });
          setRemoving(undefined);
        }}
      />
    </div>
    </div>
    {shown && <McpToolsDrawer key={JSON.stringify(shown)} projectId={projectId} server={shown} opener={opener} onClose={() => setShown(undefined)} />}
    </div>
  );
}

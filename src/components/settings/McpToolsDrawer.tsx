// The tools of an MCP server with their inputs, in a drawer over the list of servers.
import { useEffect, useState, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, RefreshCw, X } from 'lucide-react';
import { useDrawerWidth } from '@/components/layout/useDrawerWidth';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge, Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errMsg, type McpInput, type McpServerRef } from '@/lib/api';
import { t } from '@/lib/i18n';

const formsOf = (input: McpInput) => input.anyOf ?? input.oneOf ?? input.allOf ?? [];

const typeOf = (input: McpInput): string => {
  const forms = formsOf(input);
  if (forms.length > 0) return [...new Set(forms.map(typeOf))].join(' | ');
  if (input.type === 'array') {
    const item = input.items ? typeOf(input.items) : 'any';
    return item.includes(' ') ? `(${item})[]` : `${item}[]`;
  }
  return [input.type ?? (input.properties ? 'object' : [input.const, ...(input.enum ?? [])].some((value) => typeof value === 'string') ? 'string' : 'any')].flat().join(' | ');
};

/** The objects with inputs of their own: the input itself, the items of a list, or each of its forms. */
const objectsOf = (input: McpInput): McpInput[] => input.properties ? [input] : [...(input.items ? [input.items] : []), ...formsOf(input)].flatMap(objectsOf);

function Inputs({ schema }: { schema: McpInput }) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {Object.entries(schema.properties ?? {}).map(([name, input]) => {
        const values = input.const !== undefined ? [input.const] : input.enum ?? input.items?.enum;
        return (
          <li key={name} className="flex flex-col gap-1 py-2">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono text-xs font-semibold break-all">{name}</span>
              <span className="font-mono text-xs text-muted-foreground">{typeOf(input)}</span>
              {input.maxLength !== undefined && <span className="text-xs text-muted-foreground">{t('up to {count} characters', { count: input.maxLength })}</span>}
              {schema.required?.includes(name) && <Badge>{t('Required')}</Badge>}
            </span>
            {input.description && <span className="text-xs whitespace-pre-line text-muted-foreground">{input.description}</span>}
            {values && <span className="text-xs text-muted-foreground">{t('One of:')} <span className="font-mono break-words">{values.join(', ')}</span></span>}
            {objectsOf(input).map((object, index) => <div key={index} className="mt-1 border-l border-border pl-3"><Inputs schema={object} /></div>)}
          </li>
        );
      })}
    </ul>
  );
}

export function McpToolsDrawer({ projectId, server, opener, onClose }: { projectId: string; server: McpServerRef; opener: RefObject<HTMLElement | undefined>; onClose: () => void }) {
  const { area, width, resizeHandle, expandButton } = useDrawerWidth(t('Tools'), true, onClose);
  // Its row has the focus again after it is closed.
  useEffect(() => () => { if (document.activeElement === document.body) opener.current?.focus({ preventScroll: true }); }, [opener]);
  const queryKey = ['mcp-tools', projectId, server];
  const queryClient = useQueryClient();
  // A repository can name any program in its .mcp.json, so that one runs only after the user has seen it.
  const [allowed, setAllowed] = useState(() => !server.target || queryClient.getQueryData(queryKey) !== undefined);
  const tools = useQuery({ queryKey, queryFn: () => api.mcpTools(projectId, server), enabled: allowed, retry: false, staleTime: Infinity });
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const rows = tools.data?.filter((tool) => `${tool.name} ${tool.description ?? ''}`.toLowerCase().includes(term));
  return (
    <div ref={area} className="pointer-events-none absolute inset-0 z-10">
      <section aria-label={t('Tools of {name}', { name: server.name })} style={{ width }}
        className="glass pointer-events-auto absolute inset-y-0 right-0 flex flex-col overflow-clip rounded-2xl bg-background/40 motion-safe:animate-[github-detail-enter_220ms_ease-out_both]">
        <header className="flex h-panel-bar shrink-0 items-center gap-2 pr-3 pl-4">
          <h2 className="min-w-0 truncate font-mono text-sm font-semibold">{server.name}</h2>
          {tools.data && <Count className="bg-secondary">{tools.data.length}</Count>}
          <span className="flex-1" />
          <Button variant="ghost" size="icon-sm" aria-label={t('Refresh')} title={t('Refresh')} disabled={!allowed || tools.isFetching} onClick={() => void tools.refetch()}>
            <RefreshCw aria-hidden="true" />
          </Button>
          {expandButton}
          <Button variant="muted" size="icon-sm" aria-label={t('Close')} title={t('Close')} onClick={onClose}><X aria-hidden="true" /></Button>
        </header>
        <div className="shrink-0 px-4 pb-2">
          <Input autoFocus className="rounded-full px-4" aria-label={t('Search tools')} placeholder={t('Search tools')} value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [&>details+details]:mt-0.5">
          {!allowed && (
            <div className="mx-2 flex flex-col items-start gap-3 rounded-2xl bg-muted p-4">
              <p className="text-sm">{t('To read the tools, Herdsman has to run or call this from the .mcp.json of the repository:')}</p>
              <code className="w-full rounded-xl bg-code px-3 py-2 font-mono text-xs break-all">{server.target}</code>
              <Button onClick={() => setAllowed(true)}>{t('Show tools')}</Button>
            </div>
          )}
          {allowed && tools.isPending && <p role="status" className="py-8 text-center text-sm text-muted-foreground">{t('Loading tools…')}</p>}
          {tools.isError && <div className="px-2"><Alert variant="destructive"><AlertDescription>{t('Could not load tools. {error}', { error: errMsg(tools.error) })}</AlertDescription></Alert></div>}
          {rows?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{term ? t('No matching tools.') : t('This server has no tools.')}</p>}
          {rows?.map((tool) => {
            const count = Object.keys(tool.inputSchema.properties ?? {}).length;
            return (
              <details key={tool.name} className="hs-opens group rounded-lg open:bg-muted">
                <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-2 py-2 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                  <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-mono text-sm font-semibold break-all">{tool.name}</span>
                    {tool.description && <span className="line-clamp-2 text-xs text-muted-foreground group-open:hidden">{tool.description}</span>}
                  </span>
                </summary>
                <div className="flex min-w-0 flex-col gap-3 pr-3 pb-3 pl-8">
                  {tool.description && <p className="text-sm whitespace-pre-line break-words">{tool.description}</p>}
                  <section>
                    <h3 className="flex items-center gap-1 text-sm font-semibold">{t('Inputs')} {count > 0 && <Count>{count}</Count>}</h3>
                    {count > 0 ? <Inputs schema={tool.inputSchema} /> : <p className="pt-1 text-xs text-muted-foreground">{t('It takes no inputs.')}</p>}
                  </section>
                </div>
              </details>
            );
          })}
        </div>
        {resizeHandle}
      </section>
    </div>
  );
}

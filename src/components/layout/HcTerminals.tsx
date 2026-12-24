import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Terminal } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { api, errMsg, type OpenHcTerminal } from '@/lib/api';
import { useUiStore } from '@/stores/useUiStore';
import { ModuleHeader } from './ModuleHeader';

const kindLabels: Record<OpenHcTerminal['kind'], string> = {
  session: 'Agent session',
  terminal: 'Terminal',
  'floating-terminal': 'Floating terminal',
  codegraph: 'CodeGraph',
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

  return (
    <section aria-labelledby="hc-terminals-title" className="flex min-h-0 flex-1 flex-col">
      <ModuleHeader id="hc-terminals-title" title="HC Terminals" />
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-code px-4 py-2">
        <span role="status" className="text-xs font-semibold tabular-nums">
          {terminals.isSuccess && `${rows.length} open HC ${rows.length === 1 ? 'terminal' : 'terminals'}`}
        </span>
        <Button variant="outline" size="icon-sm" aria-label="Refresh HC terminals" title="Refresh HC terminals"
          disabled={terminals.isFetching} onClick={() => void terminals.refetch()}>
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {terminals.isPending && <Spinner label="Loading HC terminals" className="text-muted-foreground" />}
        {terminals.isError && <Alert variant="destructive" className="my-2"><AlertDescription>{errMsg(terminals.error)}</AlertDescription></Alert>}
        {terminals.isSuccess && rows.length === 0 && (
          <Empty className="my-2">
            <EmptyHeader>
              <EmptyMedia><Terminal aria-hidden="true" /></EmptyMedia>
              <EmptyDescription>No open HC terminals.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {rows.length > 0 && (
          <ul aria-label="Open HC terminals" className="divide-y divide-border">
            {rows.map((terminal) => {
              const kind = kindLabels[terminal.kind];
              const name = names[terminal.address] || terminal.name;
              return (
                <li key={`${terminal.address}:${terminal.created_ms}`} className="flex flex-col gap-0.5 py-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="break-all text-sm font-semibold">{name || kind}</span>
                    {name && <Badge variant="outline">{kind}</Badge>}
                  </div>
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    {terminal.address}{terminal.parent && ` · Parent ${terminal.parent}`}
                  </p>
                  {terminal.cwd && <p className="font-mono text-xs break-all text-muted-foreground">{terminal.cwd}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

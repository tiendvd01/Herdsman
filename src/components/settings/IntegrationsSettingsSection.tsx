import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errMsg } from '@/lib/api';
import { GROUP } from './Row';

const statuses = {
  connected: { label: 'Connected', variant: 'success' },
  disconnected: { label: 'Disconnected', variant: 'danger' },
  detected: { label: 'Detected', variant: 'success' },
  missing: { label: 'Not found', variant: 'outline' },
} as const;

export function IntegrationsSettingsSection() {
  const integrations = useQuery({
    queryKey: ['binary-integrations'],
    queryFn: api.binaryIntegrations,
    retry: false,
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pl-4">
        <p className="text-xs text-muted-foreground">Local tools available to Herdsman.</p>
        <Button variant="outline" size="sm" disabled={integrations.isFetching} onClick={() => void integrations.refetch()}>
          {integrations.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
          Refresh
        </Button>
      </div>
      {integrations.isPending && <p role="status" className="py-6 text-center text-xs text-muted-foreground">Checking binaries…</p>}
      {integrations.isError && <Alert variant="destructive">
        <AlertDescription>{errMsg(integrations.error)}</AlertDescription>
      </Alert>}
      {integrations.data && (
        <ul aria-label="Binary integrations" className={GROUP}>
          {integrations.data.map(({ name, path, status, version }) => (
            <li key={name} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium">{name}</span>
                {path && <code className="font-mono text-xs break-all text-muted-foreground">{path}</code>}
                {version && <span className="text-xs text-muted-foreground">{version}</span>}
              </div>
              <Badge variant={statuses[status].variant}>{statuses[status].label}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

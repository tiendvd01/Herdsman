// The accounts of Claude and Codex: a list with the state of each one, next to the settings of the selected one.
import { useRef, useState, type MouseEvent } from 'react';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { CircleArrowUp, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { errMsg } from '@/lib/api';
import type { Provider, ProviderStatus } from '@/lib/types';
import { clockTime, cn } from '@/lib/utils';
import { useProviderStore } from '@/stores/useProviderStore';
import { AddProviderDialog } from './AddProviderDialog';
import { ProviderDetails } from './ProviderDetails';
import { isOutdated, statusQuery, useProviderChange } from './providerSettings';

export function ProvidersSettingsSection() {
  const qc = useQueryClient();
  const providers = useProviderStore((s) => s.providers).filter(({ removed }) => !removed);
  const states = useQueries({ queries: providers.map(({ id }) => statusQuery(id)) });
  const [selectedId, setSelectedId] = useState<string>();
  const [adding, setAdding] = useState(false);
  /** The button that opened the dialog to add a provider, until one was added. */
  const opener = useRef<HTMLElement>();
  const list = useRef<HTMLUListElement>(null);
  const focusSelected = () => list.current?.querySelector<HTMLElement>('[aria-current]')?.focus();
  const add = (event: MouseEvent<HTMLElement>) => {
    opener.current = event.currentTarget;
    setAdding(true);
  };
  const index = Math.max(0, providers.findIndex(({ id }) => id === selectedId));
  const checking = states.some(({ isFetching }) => isFetching);
  const checkedAt = Math.max(...states.map(({ dataUpdatedAt, errorUpdatedAt }) => Math.max(dataUpdatedAt, errorUpdatedAt)));

  return (
    <div className="@container flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          The accounts that threads run with. <span role="status">{checkedAt ? `Checked at ${clockTime(checkedAt)}.` : 'Checking…'}</span>
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={checking} onClick={() => {
            for (const key of ['provider-status', 'model-catalog']) void qc.invalidateQueries({ queryKey: [key] });
          }}>
            {checking ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={add}><Plus data-icon="inline-start" /> Add provider</Button>
        </div>
      </div>
      <div className="flex flex-col border-t border-border @min-[40rem]:flex-row">
        <div className="shrink-0 border-b border-border @min-[40rem]:w-[15rem] @min-[40rem]:border-r @min-[40rem]:border-b-0 @min-[40rem]:pr-3">
          {/* The details are long, so the list stays on view next to them. */}
          <ul ref={list} aria-label="Providers" className="flex flex-col gap-0.5 py-3 @min-[40rem]:sticky @min-[40rem]:top-0">
            {providers.map((provider, i) => (
              <ProviderRow key={provider.id} provider={provider} status={states[i]} selected={i === index} onSelect={() => setSelectedId(provider.id)} />
            ))}
            <li>
              <Button variant="muted" className="w-full justify-start gap-2 px-2" onClick={add}><Plus aria-hidden="true" className="mx-0.5" />Add provider</Button>
            </li>
          </ul>
        </div>
        <div className="min-w-0 flex-1 pt-4 @min-[40rem]:pl-6">
          <ProviderDetails key={providers[index].id} provider={providers[index]} status={states[index]} onRemoved={() => {
            // The first one is selected now. Its row is there already, while that of the removed one may still be.
            setSelectedId(undefined);
            list.current?.querySelector('button')?.focus();
          }} />
        </div>
      </div>
      {adding && (
        <AddProviderDialog onClose={(added) => {
          setAdding(false);
          if (!added) return;
          setSelectedId(added);
          opener.current = undefined;
        }} onCloseAutoFocus={(event) => {
          // The dialog has no trigger, so it would leave the focus nowhere.
          event.preventDefault();
          if (opener.current) opener.current.focus();
          else focusSelected();
        }} />
      )}
    </div>
  );
}

function stateOf({ data, isPending, isError }: UseQueryResult<ProviderStatus>) {
  if (isPending) return 'Checking…';
  if (isError || (data.signed_in === null && data.problem)) return 'Could not check';
  if (!data.binary) return 'Not installed';
  return data.signed_in ? 'Signed in' : data.signed_in === false ? 'Not signed in' : 'Sign-in unknown';
}

function ProviderRow({ provider: { id, engine, name, enabled }, status, selected, onSelect }: {
  provider: Provider; status: UseQueryResult<ProviderStatus>; selected: boolean; onSelect: () => void;
}) {
  const change = useProviderChange(id);
  const state = enabled ? stateOf(status) : 'Off';
  const outdated = isOutdated(status.data);
  return (
    <li className={cn('relative flex items-center gap-2 rounded-md border-[1.5px] border-transparent px-2 py-1.5 transition-colors motion-reduce:transition-none hover:bg-accent', selected && 'border-edge bg-selected hover:bg-selected')}>
      <button type="button" aria-label={[name, state, outdated && 'Newer version available'].filter(Boolean).join(', ')} aria-current={selected ? 'true' : undefined}
        title={state === 'Could not check' ? status.error ? errMsg(status.error) : status.data?.problem ?? undefined : undefined} onClick={onSelect}
        className="absolute inset-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" />
      <span aria-hidden="true" className={cn('pointer-events-none flex', !enabled && 'opacity-50')}><EngineIcon engine={engine} provider={id} tooltip={false} className="size-5" /></span>
      <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5', !enabled && 'text-muted-foreground')}>
        <span className="flex items-center gap-1.5">
          <span className={cn('truncate text-sm font-medium', selected && 'font-semibold')}>{name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{status.data?.version}</span>
          {outdated && <CircleArrowUp aria-hidden="true" className="size-3.5 shrink-0" />}
        </span>
        <span className="flex h-5 items-center text-xs text-muted-foreground">
          {state === 'Signed in' ? <Badge variant="success">{state}</Badge> : state === 'Not signed in' ? <Badge variant="warn">{state}</Badge> : state === 'Could not check' ? <Badge variant="danger">{state}</Badge> : state}
        </span>
      </span>
      <Switch className="relative" aria-label={`Enable ${name}`} checked={enabled} onCheckedChange={(enabled) => change.mutate(() => ({ enabled }))} />
    </li>
  );
}

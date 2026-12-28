// What the parts of the Providers page share: the state of a provider, how a setting is saved, and the choice of a color.
import { queryOptions, useMutation } from '@tanstack/react-query';
import { Ban } from 'lucide-react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { api, errMsg } from '@/lib/api';
import type { Provider, ProviderStatus } from '@/lib/types';
import { findProvider, loadProviders, putProvider, useProviderStore } from '@/stores/useProviderStore';
import { t } from '@/lib/i18n';

/** Each check starts the CLI, so only the page asks for one when it opens, and the user. */
export const statusQuery = (id: string) => queryOptions({
  queryKey: ['provider-status', id],
  queryFn: () => api.providerStatus(id),
  refetchOnMount: 'always',
  refetchOnWindowFocus: false,
  networkMode: 'always',
  retry: false,
});

/** Whether there is a version to which the program can be updated. */
export const isOutdated = (status?: ProviderStatus) =>
  !!status?.version && !!status.newest && status.newest.localeCompare(status.version, 'en', { numeric: true }) > 0;

type Change = Parameters<typeof api.providerChange>[1];

/** Saves a setting at once. It shows before it is saved, and each change waits for the one before and adds to it. */
export function useProviderChange(id: string) {
  const current = () => findProvider(useProviderStore.getState().providers, id);
  return useMutation({
    scope: { id: `provider:${id}` },
    mutationFn: (change: (provider: Provider) => Change) => api.providerChange(id, change(current())),
    networkMode: 'always',
    onMutate: (change) => putProvider({ ...current(), ...change(current()) }),
    onSuccess: (saved) => putProvider(saved),
    onError: (error) => {
      toast(errMsg(error), 'error');
      void loadProviders().catch(console.error);
    },
  });
}

/** By their numbers. */
const COLORS = ['None', 'Violet', 'Teal', 'Orange', 'Pink', 'Lime', 'Sky'] as const;

export function ColorPicker({ value, onChange }: { value: number | null; onChange: (color: number | null) => void }) {
  return (
    <RadioGroup aria-label={t('Color')} orientation="horizontal" value={String(value ?? 0)} onValueChange={(color) => onChange(Number(color) || null)} className="flex gap-0.5">
      {COLORS.map((name, color) => (
        <Tooltip key={name} content={t(name)}>
          <RadioGroupItem value={String(color)} aria-label={t(name)} className="grid size-9 cursor-pointer place-items-center hover:bg-accent">
            {color ? <span style={{ background: `var(--project-${color})` }} className="size-4.5 rounded-full" /> : <Ban aria-hidden="true" className="size-4.5" />}
          </RadioGroupItem>
        </Tooltip>
      ))}
    </RadioGroup>
  );
}

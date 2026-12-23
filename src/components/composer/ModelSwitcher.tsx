import { TruncatedText } from '@/components/ui/truncated-text';
// Per-session model picker next to the permission mode menu.
// The list comes from the session's engine; the label only changes once the agent has acked.
import { useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Loader2, RotateCw } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errCode, errMsg } from '@/lib/api';
import { findModel, modelLabel } from '@/lib/model';
import { qk } from '@/lib/queries';
import type { ModelOption, Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast';

export const modelsKey = (sessionId: string) => ['models', sessionId] as const;

export function useModelList(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: modelsKey(sessionId),
    enabled,
    queryFn: () => api.sessionListModels(sessionId),
    staleTime: Infinity,
    retry: (n, e) => errCode(e) !== 'unsupported' && n < 1,
  });
}

export function ModelSwitcher({ session, disabled }: { session: Session; disabled?: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const reportedModel = useSessionStore((s) => s.sessions[session.id]?.model);
  const model = reportedModel === undefined ? session.model : reportedModel;

  const list = useModelList(session.id);
  const unsupported = list.isError && errCode(list.error) === 'unsupported' ? errMsg(list.error) : null;

  const change = useMutation({
    mutationFn: (value: string) => api.sessionSetModel(session.id, value),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const models = list.data?.models;
  // No model set means the engine default; show which model that actually is.
  const effective = model ?? list.data?.default_model ?? null;
  const label = modelLabel(effective, models);
  const current = findModel(effective, models);
  // The model in use is always listed, even when the engine's list doesn't name it.
  const options: ModelOption[] = models && effective && !current ? [{ value: effective, display_name: label, description: 'Current model' }, ...models] : (models ?? []);
  const isCurrent = (o: ModelOption) => o.value === (current?.value ?? effective);

  // Once the menu is open and positioned, focus the model in use: it scrolls into view and
  // arrow keys continue from there (Radix would otherwise start at the top of a long list).
  const hasList = !!models;
  useEffect(() => {
    if (!open || !hasList) return;
    const id = requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-model-menu="${session.id}"] [data-current]`)?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, hasList, session.id]);

  function pick(o: ModelOption) {
    if (isCurrent(o) || change.isPending) return;
    change.mutate(o.value);
  }

  const button = (
    <Button
      variant="ghost"
      size="xs"
      className="min-w-16 max-w-[180px] justify-start gap-1 font-normal [&_svg]:size-[15px]"
      aria-label={`Model: ${label}`}
      title={label}
      disabled={disabled || !!unsupported || change.isPending}
    >
      {change.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
      <TruncatedText className="truncate">{label}</TruncatedText>
      <ChevronDown aria-hidden="true" className="ml-auto text-muted-foreground" />
    </Button>
  );

  if (unsupported) {
    return (
      <Tooltip content={unsupported} side="top">
        {/* span: a disabled button gets no pointer events, so the tooltip needs a wrapper */}
        <span tabIndex={0} className="flex min-w-16 max-w-[180px]">{button}</span>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      {/* Long lists scroll: cap at 360px or the space Radix says is available, whichever is smaller. */}
      <DropdownMenuContent data-model-menu={session.id} side="top" className="max-h-[min(360px,var(--popup-height))] w-72 overflow-y-auto">
        {list.isPending ? (
          <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-3.5 animate-spin" />
            Loading models…
          </div>
        ) : list.isError ? (
          <>
            <div className="flex items-start gap-2 px-2 py-1.5 text-sm text-muted-foreground" role="alert">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>Couldn't load models: {errMsg(list.error)}</span>
            </div>
            <DropdownMenuItem
              onSelect={(e) => {
                e.preventDefault();
                list.refetch();
              }}
            >
              <RotateCw />
              Retry
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuRadioGroup value={options.find(isCurrent)?.value ?? ''} aria-label="Model">
            {options.map((o) => (
              <DropdownMenuRadioItem
                key={o.value}
                value={o.value}
                onSelect={() => pick(o)}
                className="items-start"
                data-current={isCurrent(o) ? '' : undefined}
              >
                {/* shrink-0: a two-line description must not squeeze the check column */}
                <Check className={isCurrent(o) ? 'mt-0.5 shrink-0' : 'mt-0.5 shrink-0 invisible'} />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium [overflow-wrap:anywhere]">{o.display_name}</span>
                  {o.description ? <span className="text-xs text-muted-foreground">{o.description}</span> : null}
                </div>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

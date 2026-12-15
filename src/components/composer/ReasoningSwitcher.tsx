import { useEffect, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BrainCircuit, Check, ChevronDown, Loader2, RotateCw } from 'lucide-react';
import { api, errMsg } from '@/lib/api';
import { findModel } from '@/lib/model';
import { qk } from '@/lib/queries';
import type { Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { modelsKey, useModelList } from './ModelSwitcher';

const effortLabel = (value: string | null) => value ? value[0].toUpperCase() + value.slice(1) : 'Default';

export function ReasoningSwitcher({ session, disabled }: { session: Session; disabled: boolean }) {
  const qc = useQueryClient();
  const list = useModelList(session.id);
  const reported = useSessionStore((state) => state.sessions[session.id]?.model);
  const model = reported ?? session.model ?? list.data?.current ?? null;
  const current = session.reasoning_effort ?? null;
  const capabilityModel = model ?? (session.engine === 'claude' ? list.data?.default_model : null);
  const options = list.isError ? undefined : findModel(capabilityModel, list.data?.models)?.reasoning_efforts;
  const listedModel = list.data?.current ?? list.data?.default_model;
  const defaultEffort = !list.isError && (!model || model === listedModel) ? list.data?.default_reasoning_effort : null;
  const effectiveEffort = current ?? defaultEffort;
  const label = effectiveEffort ? effortLabel(effectiveEffort) : 'Auto';
  const resetAttempt = useRef<string | null>(null);

  const { mutate, isPending } = useMutation({
    mutationKey: ['reasoning-effort', session.id],
    mutationFn: ({ effort, automatic }: { effort: string | null; automatic?: boolean }) =>
      automatic
        ? api.sessionSetReasoningEffort(session.id, effort, model, current, true)
        : api.sessionSetReasoningEffort(session.id, effort, model, current),
    onSuccess: (_, { effort, automatic }) => {
      qc.setQueryData<Session[]>(qk.sessions(session.workspace_id), (sessions) =>
        sessions?.map((entry) => entry.id === session.id ? { ...entry, reasoning_effort: effort } : entry));
      void qc.invalidateQueries({ queryKey: qk.sessions(session.workspace_id) });
      if (session.engine === 'claude') void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
      if (automatic) toast('Reasoning level reset to Default because the current model does not support the previous level.');
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  const incompatible = !!current && !!options && !options.some(({ value }) => value === current);
  useEffect(() => {
    if (!incompatible) {
      resetAttempt.current = null;
      return;
    }
    if (disabled || isPending || list.isFetching) return;
    const key = JSON.stringify([session.id, model, current]);
    if (resetAttempt.current === key) return;
    resetAttempt.current = key;
    mutate({ effort: null, automatic: true });
  }, [current, disabled, incompatible, isPending, list.isFetching, model, mutate, session.id]);

  if (session.engine === 'claude' && !current && !options?.length) return null;

  const choices = [{ value: null, description: undefined }, ...(options ?? [])];
  return (
    <DropdownMenu onOpenChange={(open) => {
      if (open && !list.isFetching && (!options || Date.now() - list.dataUpdatedAt > 30_000)) void list.refetch();
    }}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" disabled={disabled || isPending}
          className="shrink-0 gap-1 font-normal [&_svg]:size-[15px] @max-[34rem]/composer:w-7 @max-[34rem]/composer:px-0"
          aria-label={`Reasoning: ${label}`} title={`Reasoning: ${label}`}>
          {isPending
            ? <Loader2 className="animate-spin" aria-hidden />
            : <BrainCircuit aria-hidden />}
          <span className="@max-[34rem]/composer:hidden">
            {label}
          </span>
          <ChevronDown className="@max-[34rem]/composer:hidden" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top">
        <DropdownMenuRadioGroup value={current ?? ''} aria-label="Reasoning Level">
          {choices.map(({ value, description }) => (
            <DropdownMenuRadioItem key={value ?? ''} value={value ?? ''}
              disabled={value !== null && list.isFetching}
              onSelect={() => mutate({ effort: value })}>
              <Check aria-hidden className={current === value ? 'shrink-0' : 'invisible shrink-0'} />
              <div className="flex min-w-0 flex-col">
                <span>{effortLabel(value)}</span>
                {description && <span className="text-muted-foreground">{description}</span>}
              </div>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {list.isFetching && !options ? (
          <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Loading reasoning levels…</p>
        ) : !options ? (
          <>
            <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">Could not load reasoning levels.</p>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={(event) => {
                event.preventDefault();
                void list.refetch();
              }}>
                <RotateCw aria-hidden />
                Retry
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : options.length === 0 ? (
          <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">This model has no adjustable reasoning levels.</p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The model picker of a session, in its message box.
// The list comes from the agent of the session; the label only changes once the agent has acked.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { listSession } from '@/lib/actions';
import { api, errCode, errMsg } from '@/lib/api';
import { findModel } from '@/lib/model';
import { qk, refreshChoices } from '@/lib/queries';
import type { ModelList, PermissionMode, Session } from '@/lib/types';
import { useProvider } from '@/stores/useProviderStore';
import { agentView, useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { toast } from '@/components/ui/toast';
import { ModelPicker, offeredModels, useModelCatalog } from './ModelPicker';
import { ModeSwitcher } from './ModeSwitcher';
import { t } from '@/lib/i18n';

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

/**
 * `busy`: a turn runs or starts, so the reasoning level has to stay. `ended`: the agent does not run, so only another provider can be picked.
 * `asleep`: the lists are those of a new session, and only a choice wakes the agent, with `onWake`.
 */
export function ModelSwitcher({ session, mode, disabled, busy, ended, onSwitched, asleep, onWake }: {
  session: Session; mode: PermissionMode; disabled?: boolean; busy?: boolean; ended?: boolean; onSwitched?: () => void;
  asleep?: boolean; onWake?: () => Promise<void>;
}) {
  const qc = useQueryClient();
  const provider = useProvider(session.provider_id, session.engine);
  const reported = useSessionStore((s) => agentView(s, session)?.model);
  const hasMessages = useSessionStore((s) => !!s.sessions[session.id]?.items.some(({ kind }) => kind === 'user'));
  const agentList = useModelList(session.id, !ended && !asleep);
  const [opened, setOpened] = useState(false);
  const catalog = useModelCatalog(session.project_id, provider, !!asleep && opened);
  // What the catalog names as current is for new sessions.
  const list = asleep ? { ...catalog, data: catalog.data && { ...catalog.data, current: null } } as UseQueryResult<ModelList> : agentList;
  // No model set means the engine default; show which model that actually is.
  const inUse = (reported === undefined ? session.model : reported) ?? list.data?.default_model ?? null;

  const changeModel = useMutation({
    mutationFn: async (value: string) => {
      await onWake?.();
      return api.sessionSetModel(session.id, value);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
      refreshChoices(qc);
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const changeSpeed = useMutation({
    mutationFn: async (enabled: boolean) => {
      await onWake?.();
      return api.sessionSetFastMode(session.id, enabled);
    },
    onSuccess: (_, fast_mode) => qc.setQueryData<ModelList>(modelsKey(session.id), (data) => data && { ...data, fast_mode }),
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const switchAgent = useMutation({
    mutationKey: qk.switchAgent(session.id),
    // `reopen` goes along, because the session has no ended agent any more when this is done.
    mutationFn: ({ to, model }: { to: string; model: string; reopen?: () => void }) => api.sessionSwitchAgent(session.id, to, model),
    onSuccess: async (switched, { to, reopen }) => {
      useUiStore.getState().setLastProvider(session.project_id, to);
      refreshChoices(qc);
      // These come from the agent, so nothing of the earlier one may stay on view.
      void qc.resetQueries({ queryKey: modelsKey(session.id) });
      void qc.resetQueries({ queryKey: qk.sessionCommands(session.id) });
      await listSession(qc, switched);
      reopen?.();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const model = reported ?? session.model ?? list.data?.current ?? null;
  const effort = session.reasoning_effort ?? null;
  const capabilityModel = model ?? (session.engine === 'claude' ? list.data?.default_model : null);
  const efforts = ended ? undefined : findModel(capabilityModel, offeredModels(list, provider, inUse))?.reasoning_efforts;
  const listedModel = list.data?.current ?? list.data?.default_model;
  const defaultEffort = !list.isError && (!model || model === listedModel) ? list.data?.default_reasoning_effort : null;
  const resetAttempt = useRef<string | null>(null);

  const { mutate: changeEffort, isPending: changingEffort } = useMutation({
    mutationKey: ['reasoning-effort', session.id],
    mutationFn: async ({ effort: next, automatic }: { effort: string | null; automatic?: boolean }) => {
      await onWake?.();
      return automatic
        ? api.sessionSetReasoningEffort(session.id, next, model, effort, true)
        : api.sessionSetReasoningEffort(session.id, next, model, effort);
    },
    onSuccess: (_, { effort: next, automatic }) => {
      qc.setQueryData<Session[]>(qk.sessionList, (sessions) =>
        sessions?.map((entry) => entry.id === session.id ? { ...entry, reasoning_effort: next } : entry));
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      if (session.engine === 'claude') void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
      refreshChoices(qc);
      if (automatic) toast(t('Reasoning level reset to Default because the current model does not support the previous level.'));
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  const incompatible = !!effort && !!efforts && !efforts.some(({ value }) => value === effort);
  useEffect(() => {
    if (!incompatible) {
      resetAttempt.current = null;
      return;
    }
    // Nobody chose anything, so a sleeping agent is not woken for it.
    if (asleep || disabled || busy || changingEffort || list.isFetching) return;
    const key = JSON.stringify([session.id, model, effort]);
    if (resetAttempt.current === key) return;
    resetAttempt.current = key;
    changeEffort({ effort: null, automatic: true });
  }, [asleep, busy, changeEffort, changingEffort, disabled, effort, incompatible, list.isFetching, model, session.id]);

  return (
    <ModelPicker provider={provider} list={list} disabled={disabled}
      onOpen={asleep ? () => setOpened(true) : undefined}
      locked={!ended ? undefined : provider.removed ? t('{name} was removed.', { name: provider.name }) : t('Resume the thread to change its model.')}
      pending={changeModel.isPending || changeSpeed.isPending || changingEffort || switchAgent.isPending}
      onSwitch={session.side_of || (session.coordinator_id && !(ended && provider.removed)) ? undefined : {
        projectId: session.project_id, pick: (to, model) => switchAgent.mutate({ to, model, reopen: onSwitched }),
        hint: (name) => hasMessages ? t('{name} gets the conversation so far.', { name }) : t('Pick a model to go on with {name}.', { name }),
        locked: busy ? t('The agent can change after this turn.') : undefined,
      }}
      model={inUse} onModel={changeModel.mutate}
      efforts={efforts} effort={effort} defaultEffort={defaultEffort} onEffort={(value) => { if (value !== effort) changeEffort({ effort: value }); }}
      effortLocked={busy ? t('The level can change after this turn.') : undefined}
      fast={list.data?.fast_mode ?? null} onFast={changeSpeed.mutate}
      mode={mode} permissions={<ModeSwitcher session={session} mode={mode} onWake={onWake} />} />
  );
}

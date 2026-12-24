// The model picker of a session, in its message box.
// The list comes from the agent of the session; the label only changes once the agent has acked.
import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listSession } from '@/lib/actions';
import { api, errCode, errMsg } from '@/lib/api';
import { findModel } from '@/lib/model';
import { qk } from '@/lib/queries';
import type { Engine, ModelList, PermissionMode, Session } from '@/lib/types';
import { useSessionStore } from '@/stores/useSessionStore';
import { toast } from '@/components/ui/toast';
import { ModelPicker } from './ModelPicker';
import { ModeSwitcher } from './ModeSwitcher';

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

/** `busy`: a turn runs or starts, so the reasoning level has to stay. */
export function ModelSwitcher({ session, mode, disabled, busy }: { session: Session; mode: PermissionMode; disabled?: boolean; busy?: boolean }) {
  const qc = useQueryClient();
  const reported = useSessionStore((s) => s.sessions[session.id]?.model);
  const hasMessages = useSessionStore((s) => !!s.sessions[session.id]?.items.some(({ kind }) => kind === 'user'));
  const list = useModelList(session.id);
  // No model set means the engine default; show which model that actually is.
  const inUse = (reported === undefined ? session.model : reported) ?? list.data?.default_model ?? null;

  const changeModel = useMutation({
    mutationFn: (value: string) => api.sessionSetModel(session.id, value),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const changeSpeed = useMutation({
    mutationFn: (enabled: boolean) => api.sessionSetFastMode(session.id, enabled),
    onSuccess: (_, fast_mode) => qc.setQueryData<ModelList>(modelsKey(session.id), (data) => data && { ...data, fast_mode }),
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const switchAgent = useMutation({
    mutationKey: qk.switchAgent(session.id),
    mutationFn: ({ engine, model }: { engine: Engine; model: string }) => api.sessionSwitchAgent(session.id, engine, model),
    onSuccess: async (switched) => {
      // These come from the agent, so nothing of the earlier one may stay on view.
      void qc.resetQueries({ queryKey: modelsKey(session.id) });
      void qc.resetQueries({ queryKey: qk.sessionCommands(session.id) });
      await listSession(qc, switched);
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const model = reported ?? session.model ?? list.data?.current ?? null;
  const effort = session.reasoning_effort ?? null;
  const capabilityModel = model ?? (session.engine === 'claude' ? list.data?.default_model : null);
  const efforts = list.isError ? undefined : findModel(capabilityModel, list.data?.models)?.reasoning_efforts;
  const listedModel = list.data?.current ?? list.data?.default_model;
  const defaultEffort = !list.isError && (!model || model === listedModel) ? list.data?.default_reasoning_effort : null;
  const resetAttempt = useRef<string | null>(null);

  const { mutate: changeEffort, isPending: changingEffort } = useMutation({
    mutationKey: ['reasoning-effort', session.id],
    mutationFn: ({ effort: next, automatic }: { effort: string | null; automatic?: boolean }) =>
      automatic
        ? api.sessionSetReasoningEffort(session.id, next, model, effort, true)
        : api.sessionSetReasoningEffort(session.id, next, model, effort),
    onSuccess: (_, { effort: next, automatic }) => {
      qc.setQueryData<Session[]>(qk.sessionList, (sessions) =>
        sessions?.map((entry) => entry.id === session.id ? { ...entry, reasoning_effort: next } : entry));
      void qc.invalidateQueries({ queryKey: qk.allSessions });
      if (session.engine === 'claude') void qc.invalidateQueries({ queryKey: modelsKey(session.id) });
      if (automatic) toast('Reasoning level reset to Default because the current model does not support the previous level.');
    },
    onError: (error) => toast(errMsg(error), 'error'),
  });

  const incompatible = !!effort && !!efforts && !efforts.some(({ value }) => value === effort);
  useEffect(() => {
    if (!incompatible) {
      resetAttempt.current = null;
      return;
    }
    if (disabled || busy || changingEffort || list.isFetching) return;
    const key = JSON.stringify([session.id, model, effort]);
    if (resetAttempt.current === key) return;
    resetAttempt.current = key;
    changeEffort({ effort: null, automatic: true });
  }, [busy, changeEffort, changingEffort, disabled, effort, incompatible, list.isFetching, model, session.id]);

  return (
    <ModelPicker engine={session.engine} list={list} disabled={disabled}
      pending={changeModel.isPending || changeSpeed.isPending || changingEffort || switchAgent.isPending}
      onSwitch={session.coordinator_id ? undefined : {
        projectId: session.project_id, pick: (engine, model) => switchAgent.mutate({ engine, model }),
        hint: (agent) => hasMessages ? `${agent} gets the conversation so far.` : `Pick a model to go on with ${agent}.`,
        locked: busy ? 'The agent can change after this turn.' : undefined,
      }}
      model={inUse} onModel={changeModel.mutate}
      efforts={efforts} effort={effort} defaultEffort={defaultEffort} onEffort={(value) => { if (value !== effort) changeEffort({ effort: value }); }}
      effortLocked={busy ? 'The level can change after this turn.' : undefined}
      fast={list.data?.fast_mode ?? null} onFast={changeSpeed.mutate}
      mode={mode} permissions={<ModeSwitcher session={session} mode={mode} />} />
  );
}

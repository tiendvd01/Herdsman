// The chat of a session that does not exist yet: its first message starts it.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GitBranch } from 'lucide-react';
import { Composer, useDrafts } from '@/components/composer/Composer';
import { ModelPicker, useModelCatalog } from '@/components/composer/ModelPicker';
import { ModePicker, modesFor } from '@/components/composer/ModeSwitcher';
import { COLUMN, MessageList } from '@/components/conversation/MessageList';
import { OverMessages } from '@/components/conversation/MessageScroller';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { toast } from '@/components/ui/toast';
import { startSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { findModel } from '@/lib/model';
import { useNewSessionChats } from '@/lib/sessions';
import type { PermissionMode, Project, Provider } from '@/lib/types';
import { useDetailsBeside } from '@/lib/useLayoutWidths';
import { cn } from '@/lib/utils';
import { chatProvider, ENGINE_LABEL, isOn, TURN_ON, useProviderStore } from '@/stores/useProviderStore';
import { NEW_SESSION, useUiStore, type NewSession } from '@/stores/useUiStore';
import { STARTING } from './StartSteps';
import { BasePicker, PlaceLabel, PlacePicker, usePlace } from './PlacePicker';
import { t } from '@/lib/i18n';

/** What the user last chose for this provider: in the project when it keeps something, as `preference` in src-tauri/src/store.rs. */
const useSaved = ({ id, engine }: Provider, choice: 'model' | 'permission_mode' | 'reasoning_effort', projectId?: string) => {
  const key = `${id}_${choice}_preference`;
  return useQuery({
    queryKey: ['settings', key, projectId],
    queryFn: async () => (projectId ? await api.settingsGet(`${key}:${projectId}`) : null) ?? api.settingsGet(key),
    enabled: engine !== 'echo',
    staleTime: 0,
  });
};

export function NewSessionChat(props: { project: Project; visible?: boolean }) {
  const { current } = useNewSessionChats(props.project.id);
  return <Chat key={current} chat={current} {...props} />;
}

function Chat({ chat, project, visible = true }: { chat: string; project: Project; visible?: boolean }) {
  const qc = useQueryClient();
  const chosen = useUiStore((s) => s.newSessions[chat]) ?? NEW_SESSION;
  const { model, effort, mode, error } = chosen;
  const starting = chosen.startedAt > 0;
  const providers = useProviderStore((s) => s.providers);
  const provider = chatProvider(providers, chosen.provider, useUiStore((s) => s.lastProviders[project.id]));
  const { engine } = provider;
  const usable = isOn(provider);
  const cannotStart = usable ? undefined : !providers.some(isOn) ? t(TURN_ON)
    : provider.removed ? t('{name} was removed. Pick another provider.', { name: provider.name }) : t('{name} is turned off. Pick another provider.', { name: provider.name });
  const [picking, setPicking] = useState(false);
  const [pickingBase, setPickingBase] = useState(false);
  const where = usePlace(project.id, chosen.place, pickingBase);
  const choose = (values: Partial<NewSession>) => useUiStore.getState().setNewSession(chat, { ...(usable && { provider: provider.id }), ...values, error: '' });
  // The message is meant for the provider that is on view, also when that one is turned off later.
  const written = useDrafts((drafts) => drafts.has(chat));
  useEffect(() => {
    if (written && usable && !chosen.provider) useUiStore.getState().setNewSession(chat, { provider: provider.id });
  }, [chat, chosen.provider, provider.id, usable, written]);
  const catalog = useModelCatalog(project.id, provider, usable);
  const savedMode = useSaved(provider, 'permission_mode');
  const savedEffort = useSaved(provider, 'reasoning_effort', project.id).data;
  const savedModel = useSaved(provider, 'model', project.id).data;
  // New sessions take the saved mode, else DEFAULT_MODE in src-tauri/src/store.rs.
  const defaultMode = savedMode.isSuccess ? (savedMode.data ?? 'auto') as PermissionMode : null;
  const inUse = mode || defaultMode;
  const models = catalog.data?.models;
  // The list is kept for a minute, and the user can have chosen another model since.
  const preferredModel = catalog.data && savedModel;
  const defaultModel = preferredModel || catalog.data?.default_model;
  const efforts = (!model && !preferredModel && catalog.data?.default_reasoning_efforts)
    || findModel(model || defaultModel, models)?.reasoning_efforts || [];
  const { place } = where;
  const worktree = place?.kind === 'worktree' ? place.path : undefined;
  const inProject = where.choice.kind === 'project';
  const cancellable = !!chosen.steps.worktree && !chosen.steps.agent;
  const [cancelling, setCancelling] = useState(false);
  const besideDetails = useDetailsBeside();
  async function cancel() {
    setCancelling(true);
    try {
      await api.sessionCreateCancel(chat);
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div data-slot="chat" className="flex min-h-0 flex-1 flex-col">
      {/* In a low window the herd goes, so that the text and the message box keep their place. */}
      {starting ? <MessageList sessionId={chat} visible={visible} besideDetails={besideDetails} working={false} starting={{ label: t(STARTING), steps: chosen.steps }} agentName={ENGINE_LABEL[engine] ?? t('Agent')} />
      : <div className="@container-[size] flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-4 text-center">
        <div className="mb-3 hidden items-end [@container(min-height:13rem)]:flex">
          <StatusDot status="idle" label="" className="-mr-2 size-12" />
          <StatusDot status="idle" label="" className="z-10 size-18" />
          <StatusDot status="idle" label="" className="-ml-2 size-12" />
        </div>
        <h2 className="text-xl leading-tight font-bold text-balance [@container(min-height:13rem)]:text-[29px]">{t('What do you want to work on?')}</h2>
        <p className="mt-1 max-w-full truncate text-sm text-muted-foreground">{project.name}</p>
      </div>}
      <OverMessages>
        <div className={cn(COLUMN, 'flex shrink-0 flex-col gap-1 pb-2 text-xs empty:hidden')}>
          {error && usable && <p role="alert" className="text-sm break-words text-destructive">{error}</p>}
          {cannotStart && !project.missing && <p role="status" className="text-destructive">{cannotStart}</p>}
          {catalog.isError && usable && !project.missing && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <span role="status">{t('Could not load models. You can use the agent default.')}</span>
              <Button variant="ghost" size="xs" disabled={starting} onClick={() => void catalog.refetch()}>{t('Retry')}</Button>
            </div>
          )}
          {project.missing ? <p role="status" className="text-destructive">{t('The project folder no longer exists.')}</p>
            : !inProject && !picking && !pickingBase && !starting && (
              <p role="status" className={cn('break-words', where.problem ? 'text-destructive' : 'text-muted-foreground')}>{where.hint}</p>
            )}
        </div>
        <Composer visible={visible} disabled={starting} agentName={ENGINE_LABEL[engine] ?? t('Agent')}
          place={starting ? <PlaceLabel icon={chosen.steps.worktree?.detail ? GitBranch : where.icon} label={chosen.steps.worktree?.detail || where.label} /> : <>
            <PlacePicker where={where} disabled={project.missing} open={picking} onOpenChange={setPicking} onChange={(place) => choose({ place })} />
            <BasePicker where={where} disabled={project.missing} open={pickingBase} onOpenChange={setPickingBase} onChange={(place) => choose({ place })} />
          </>} launch={{
          onCancel: starting && cancellable && !cancelling ? () => void cancel() : undefined,
          draftKey: chat, engine, catalog,
          folder: { projectId: project.id, path: worktree ?? project.path, worktree },
          onSend: place && usable && !project.missing ? (prompt) => void startSession(qc, project.id, chat, place, prompt) : undefined,
          controls: (
            <ModelPicker provider={provider} locked={cannotStart} list={catalog} disabled={starting}
              onProvider={(id) => choose({ provider: id, model: '', effort: '', fast: false, mode: '' })}
              model={model || defaultModel || null}
              // The default stays unset, so that it can still change before the session starts.
              onModel={(value) => choose({ model: value === (findModel(defaultModel, models)?.value ?? defaultModel) ? '' : value, effort: '' })}
              efforts={efforts} effort={effort || null} onEffort={(value) => choose({ effort: value ?? '' })}
              // The session starts with the default model, and takes the saved level when that model has it.
              defaultEffort={!model && efforts.some(({ value }) => value === savedEffort) ? savedEffort : null}
              fast={chosen.fast} onFast={(fast) => choose({ fast })}
              mode={inUse} permissions={engine !== 'echo' && (
                // Bypass is only turned on from a session, behind its confirmation. Here it can only stay the default.
                <ModePicker engine={engine} mode={inUse} defaultMode={defaultMode}
                  modes={Object.keys(modesFor(engine)).filter((m) => m !== 'bypass' || defaultMode === 'bypass')}
                  onMode={(m) => choose({ mode: m === 'bypass' ? '' : m })} />
              )} />
          ),
        }} />
      </OverMessages>
    </div>
  );
}

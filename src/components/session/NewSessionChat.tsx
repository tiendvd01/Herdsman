// The chat of a session that does not exist yet: its first message starts it.
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Composer } from '@/components/composer/Composer';
import { modeLabel, modesFor } from '@/components/composer/ModeSwitcher';
import { COLUMN } from '@/components/conversation/MessageList';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { startSession } from '@/lib/actions';
import { api } from '@/lib/api';
import { findModel, modelLabel } from '@/lib/model';
import { useNewSessionChats } from '@/lib/sessions';
import type { Engine, PermissionMode, Project } from '@/lib/types';
import { cn } from '@/lib/utils';
import { NEW_SESSION, useUiStore, type NewSession } from '@/stores/useUiStore';
import { HerdDrawing } from './HerdDrawing';
import { BasePicker, PlacePicker, usePlace } from './PlacePicker';
import { StartSteps } from './StartSteps';

export function NewSessionChat(props: { project: Project; visible?: boolean }) {
  const { current } = useNewSessionChats(props.project.id);
  return <Chat key={current} chat={current} {...props} />;
}

function Chat({ chat, project, visible = true }: { chat: string; project: Project; visible?: boolean }) {
  const qc = useQueryClient();
  const chosen = useUiStore((s) => s.newSessions[chat]) ?? NEW_SESSION;
  const { engine, model, effort, mode, error } = chosen;
  const starting = chosen.startedAt > 0;
  const [picking, setPicking] = useState(false);
  const [pickingBase, setPickingBase] = useState(false);
  const where = usePlace(project.id, chosen.place, pickingBase);
  const choose = (values: Partial<NewSession>) => useUiStore.getState().setNewSession(chat, { ...values, error: '' });
  const catalog = useQuery({
    queryKey: ['model-catalog', project.id, engine],
    queryFn: () => api.modelCatalog(project.id, engine),
    enabled: engine !== 'echo',
    staleTime: 60_000,
    retry: false,
  });
  const modeSetting = `${engine}_permission_mode_preference`;
  const savedMode = useQuery({
    queryKey: ['settings', modeSetting],
    queryFn: () => api.settingsGet(modeSetting),
    enabled: engine !== 'echo',
    staleTime: 0,
  });
  // New sessions take the saved mode, else DEFAULT_MODE in src-tauri/src/store.rs.
  const defaultMode = savedMode.isSuccess ? `Default (${modeLabel(engine, savedMode.data ?? 'auto')})` : 'Default permissions';
  const models = catalog.data?.models;
  const preferredModel = catalog.data?.current;
  const defaultModel = preferredModel ?? catalog.data?.default_model;
  const efforts = (!model && !preferredModel && catalog.data?.default_reasoning_efforts)
    || findModel(model || defaultModel, models)?.reasoning_efforts || [];
  const { place } = where;

  return (
    <div data-slot="chat" className="flex min-h-0 flex-1 flex-col">
      {/* In a low window the drawing shrinks, and then it goes, so that the text and the message box keep their place. */}
      <div className="@container-[size] flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-4 text-center">
        {starting
          ? <StartSteps chat={chat} steps={chosen.steps} />
          : <>
            <HerdDrawing className="mb-4 hidden min-h-0 w-130 max-w-full [@container(min-height:13rem)]:block" />
            <h2 className="font-display text-xl leading-tight font-extrabold text-balance [@container(min-height:13rem)]:text-[29px]">What do you want to work on?</h2>
            <p className="mt-1 max-w-full truncate text-sm text-muted-foreground">{project.name}</p>
          </>}
      </div>
      <div className={cn(COLUMN, 'flex shrink-0 flex-col gap-1 pb-2 text-xs empty:hidden')}>
        {error && <p role="alert" className="text-sm break-words text-destructive">{error}</p>}
        {catalog.isError && !project.missing && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <span role="status">Could not load models. You can use the agent default.</span>
            <Button variant="ghost" size="xs" disabled={starting} onClick={() => void catalog.refetch()}>Retry</Button>
          </div>
        )}
        {project.missing ? <p role="status" className="text-destructive">The project folder no longer exists.</p>
          : where.choice.kind !== 'project' && !picking && !pickingBase && !starting && (
            <p role="status" className={cn('break-words', where.problem ? 'text-destructive' : 'text-muted-foreground')}>{where.hint}</p>
          )}
      </div>
      <Composer visible={visible} disabled={starting} launch={{
        draftKey: chat,
        onSend: place && !project.missing ? (prompt) => void startSession(qc, project.id, chat, place, prompt) : undefined,
        controls: <>
          <PlacePicker where={where} disabled={starting || project.missing} open={picking} onOpenChange={setPicking}
            onChange={(place) => choose({ place })} />
          <BasePicker where={where} disabled={starting || project.missing} open={pickingBase} onOpenChange={setPickingBase}
            onChange={(place) => choose({ place })} />
          <ToolbarSelect aria-label="Agent" icon={engine} value={engine} disabled={starting}
            onChange={(value) => choose({ engine: value as Engine, model: '', effort: '', mode: '' })}>
            <SelectItem value="claude">Claude</SelectItem>
            <SelectItem value="codex">Codex</SelectItem>
            {import.meta.env.DEV && <SelectItem value="echo">Echo</SelectItem>}
          </ToolbarSelect>
          {engine !== 'echo' && <>
            <ToolbarSelect aria-label="Model" value={model} disabled={starting || !models?.length}
              onChange={(value) => choose({ model: value, effort: '' })}>
              <SelectItem value="default">{catalog.isPending ? 'Loading models…' : defaultModel ? modelLabel(defaultModel, models) + (preferredModel ? ' (saved)' : ' (default)') : 'Default model'}</SelectItem>
              {models?.map((option) => <SelectItem key={option.value} value={option.value}>{option.display_name}</SelectItem>)}
            </ToolbarSelect>
            <ToolbarSelect aria-label="Reasoning effort" value={effort} disabled={starting || !efforts.length}
              onChange={(value) => choose({ effort: value })}>
              <SelectItem value="default">Default effort</SelectItem>
              {efforts.map(({ value }) => <SelectItem key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</SelectItem>)}
            </ToolbarSelect>
            <ToolbarSelect aria-label="Permission mode" value={mode} disabled={starting}
              onChange={(value) => choose({ mode: value as PermissionMode | '' })}>
              <SelectItem value="default">{defaultMode}</SelectItem>
              {/* Bypass is only turned on from the session menu, behind its confirmation. */}
              {Object.keys(modesFor(engine)).filter((m) => m !== 'bypass').map((m) => <SelectItem key={m} value={m}>{modeLabel(engine, m)}</SelectItem>)}
            </ToolbarSelect>
          </>}
        </>,
      }} />
    </div>
  );
}

function ToolbarSelect({ 'aria-label': label, icon, value, disabled, onChange, children }: {
  'aria-label': string;
  icon?: Engine;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Select value={value || 'default'} disabled={disabled} onValueChange={(next) => onChange(next === 'default' ? '' : next)}>
      <SelectTrigger aria-label={label} className="h-7 min-w-0 max-w-40 justify-start gap-1.5 border-0 bg-transparent px-1.5 text-xs font-medium disabled:opacity-50 [&>span:last-child]:shrink-0">
        {icon && <span aria-hidden="true" className="flex shrink-0"><EngineIcon engine={icon} tooltip={false} /></span>}
        <span className="min-w-0 truncate"><SelectValue /></span>
      </SelectTrigger>
      <SelectContent side="top" aria-label={label}>{children}</SelectContent>
    </Select>
  );
}

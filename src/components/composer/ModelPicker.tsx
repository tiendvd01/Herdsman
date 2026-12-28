// One button for the provider, its model, the reasoning level, the speed and the permission mode. The panel has the providers
// on the left, their models next to them, the reasoning levels on the right, and the speed and the permissions at the bottom.
import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Check, ChevronDown, Search, Star, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip } from '@/components/ui/tooltip';
import { api, errMsg } from '@/lib/api';
import { findModel, modelLabel, pickerModels } from '@/lib/model';
import type { ModelList, ModelOption, PermissionMode, Provider } from '@/lib/types';
import { cn } from '@/lib/utils';
import { findProvider, isOn, needsName, useProviderStore } from '@/stores/useProviderStore';
import { ModeIcon, modeLabel } from './ModeSwitcher';
import { t, translated } from '@/lib/i18n';

/** The models of a provider that no session has to run. */
export function useModelCatalog(projectId: string | null, { id, engine }: Provider, enabled = true) {
  return useQuery({
    queryKey: ['model-catalog', projectId, id],
    queryFn: () => api.modelCatalog(projectId, id),
    enabled: enabled && engine !== 'echo',
    networkMode: 'always',
    staleTime: 60_000,
    retry: false,
  });
}

/** What the picker offers of a list. */
export const offeredModels = ({ data, isError }: UseQueryResult<ModelList>, { models }: Provider, inUse?: string | null) =>
  data && !isError ? pickerModels(data, models, inUse) : undefined;

interface ModelPickerProps {
  provider: Provider;
  /** Why nothing of the provider can be chosen now. Its models are not listed then. */
  locked?: string;
  /** Missing where the provider cannot be chosen at once. */
  onProvider?: (id: string) => void;
  /** For a session: the models of another provider come on view first, and only a pick changes the provider. */
  onSwitch?: { projectId: string; pick: (provider: string, model: string) => void; hint: (name: string) => string; locked?: string };
  list: UseQueryResult<ModelList>;
  /** The model in use, also when it is the default. Null while it is not known. */
  model: string | null;
  onModel: (value: string) => void;
  /** Undefined while the levels of the model are not known. */
  efforts: ModelOption['reasoning_efforts'];
  /** Null: the default of the agent. */
  effort: string | null;
  defaultEffort?: string | null;
  onEffort: (value: string | null) => void;
  /** Why the level cannot change now. */
  effortLocked?: string;
  /** Null: the agent is from an app version without fast mode. */
  fast: boolean | null;
  onFast: (enabled: boolean) => void;
  /** The permission mode in use, for the button. Null while it is not known. */
  mode?: PermissionMode | null;
  /** The control that changes the permission mode. */
  permissions?: ReactNode;
  disabled?: boolean;
  /** A choice is being applied. */
  pending?: boolean;
  /** Called instead of reading the list again when the picker opens: a sleeping agent wakes, and its list follows. */
  onOpen?: () => void;
}

const effortLabel = (value: string) => value === 'xhigh' ? t('Extra high') : translated(value[0].toUpperCase() + value.slice(1));
const HEADER = 'flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-sm';
const HINT = 'px-2 py-1 text-xs text-muted-foreground';
const CHOICE = 'cursor-pointer rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-selected disabled:cursor-not-allowed disabled:opacity-50';

export function ModelPicker({
  provider, locked, onProvider, onSwitch, list, model, onModel, efforts, effort, defaultEffort, onEffort, effortLocked, fast, onFast, mode, permissions, disabled, pending, onOpen,
}: ModelPickerProps) {
  const { engine } = provider;
  const providers = useProviderStore((s) => s.providers);
  const [open, setOpen] = useState(false);
  const [browsed, setBrowsed] = useState(provider.id);
  const other = onSwitch && browsed !== provider.id ? { ...onSwitch, provider: findProvider(providers, browsed) } : undefined;
  const catalog = useModelCatalog(onSwitch?.projectId ?? '', other?.provider ?? provider, open && !!other);
  const models = offeredModels(list, provider, model);
  const current = findModel(model, models);
  const label = modelLabel(model, models);
  const isFast = !!fast && !!current?.fast_tier;
  const level = effort ?? defaultEffort;
  const permission = mode && t('Permissions: {modeLabel}', { modeLabel: modeLabel(engine, mode) });
  const note = other ? other.locked ?? other.hint(other.provider.name) : locked;
  const speedHint = fast === null ? t('Restart the agent session to use fast mode.')
    : current && !current.fast_tier ? t('{label} has no fast mode.', { label })
    : t('Faster replies at a higher cost.');

  const trigger = useRef<HTMLButtonElement>(null);
  const focused = useRef<Element | null>(null);
  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) focused.current = document.activeElement;
    // A session can only leave a provider that was removed, so the models of another one come on view.
    setBrowsed(((locked && provider.removed && onSwitch && providers.find(isOn)) || provider).id);
    if (next && onOpen) onOpen();
    else if (next && !locked && engine !== 'echo' && !list.isFetching && (!models || list.isStale || Date.now() - list.dataUpdatedAt > 30_000)) void list.refetch();
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button ref={trigger} variant="ghost" size="xs" className="min-w-16 max-w-72 px-1.5" disabled={disabled} data-model-picker=""
          aria-label={[t('Model: {label}', { label }), level && t('{level} effort', { level: effortLabel(level) }), isFast && t('Fast'), permission,
            needsName(providers, provider) && t('Provider: {name}', { name: provider.name })].filter(Boolean).join(', ')}
          title={[provider.name, label, level && effortLabel(level), isFast && t('Fast'), permission].filter(Boolean).join(' · ')}>
          {pending ? <Spinner className="size-3.5" /> : <span aria-hidden="true" className="flex shrink-0"><EngineIcon engine={engine} provider={provider.id} tooltip={false} /></span>}
          <span className="min-w-0 truncate">{label}</span>
          {level && <span className="shrink-0 font-normal text-muted-foreground @max-[24rem]/composer:hidden">{effortLabel(level)}</span>}
          {isFast && <Zap aria-hidden="true" className="size-3! fill-current" />}
          {mode && <ModeIcon engine={engine} mode={mode} className={mode === 'bypass'
            ? 'size-3.5! text-warn-icon' : 'size-3.5! text-muted-foreground'} />}
          <ChevronDown aria-hidden="true" className="size-3.5! text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label={t('Model')} className="flex flex-col overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          if (document.activeElement !== document.body) return;
          // Back to the control that had the focus. After the command palette or a click that is none, and the user goes on writing.
          const { current } = focused;
          const target = current instanceof HTMLElement && current.isConnected && current.tabIndex >= 0 ? current
            : trigger.current?.form?.querySelector<HTMLElement>('[id^="composer-"]');
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}>
        <div className="flex h-86 min-h-0">
          <Providers own={provider} shown={other?.provider ?? provider} onProvider={onSwitch ? setBrowsed : onProvider} />
          {other ? (
            <Models key={other.provider.id} provider={other.provider} list={catalog} models={offeredModels(catalog, other.provider)} model={null}
              disabled={!!pending || !!other.locked} onModel={(value) => { onOpenChange(false); other.pick(other.provider.id, value); }} />
          ) : locked ? (
            <Models key={provider.id} provider={provider} models={[{ value: model ?? '', display_name: label, description: t('Current model') }]} model={model ?? ''}
              disabled onModel={onModel} />
          ) : <Models key={provider.id} provider={provider} list={list} models={models} model={model} disabled={!!pending} onModel={onModel} />}
          <div className="flex w-46 shrink-0 flex-col border-l border-border">
            <div className={HEADER}>
              <span className="text-muted-foreground">{t('Effort')}</span>
              {!other && <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{label}</span>}
            </div>
            {other ? <p className={cn(HINT, 'p-3')}>{t('Effort and speed can change once {name} runs here.', { name: other.provider.name })}</p> : <div role="group" aria-label={t('Reasoning level')} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
              {locked ? <Level selected disabled>{level ? effortLabel(level) : t('Default')}</Level> : <>
                <Level selected={effort === null} disabled={!!effortLocked || pending} note={defaultEffort && effortLabel(defaultEffort)}
                  onClick={() => onEffort(null)}>{t('Default')}</Level>
                {efforts?.map(({ value, description }) => (
                  <Level key={value} selected={effort === value} disabled={!!effortLocked || pending || list.isFetching} title={description}
                    onClick={() => onEffort(value)}>{effortLabel(value)}</Level>
                ))}
                {effortLocked ? <p className={HINT}>{effortLocked}</p>
                  : list.isError ? <p role="status" className={HINT}>{t('Could not load reasoning levels.')}</p>
                  : efforts?.length === 0 && !list.isLoading ? <p role="status" className={HINT}>{t('This model has no adjustable reasoning levels.')}</p> : null}
              </>}
            </div>}
          </div>
        </div>
        {note ? (
          <p role="status" className="flex min-h-11.5 shrink-0 items-center border-t border-border px-3 py-2 text-xs text-muted-foreground">{note}</p>
        ) : (engine !== 'echo' || permissions) && (
          <div className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-2">
            {engine !== 'echo' && <>
              <div role="group" aria-label={t('Speed')} className="flex shrink-0 rounded-full bg-surface p-0.5">
                {[false, true].map((value) => (
                  <button key={String(value)} type="button" aria-pressed={isFast === value} disabled={pending || (value && (fast === null || !current?.fast_tier))}
                    onClick={() => { if (isFast !== value) onFast(value); }} className={cn(CHOICE, 'flex h-6 items-center gap-1 rounded-full px-3 text-xs')}>
                    {value && <Zap aria-hidden="true" className="size-3 fill-current" />}
                    {value ? t('Fast') : t('Standard')}
                  </button>
                ))}
              </div>
              <p className="min-w-0 truncate text-xs text-muted-foreground" title={speedHint}>{speedHint}</p>
            </>}
            {permissions}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Those that are on, and the one in use also when it is off or removed. */
function Providers({ own, shown, onProvider }: { own: Provider; shown: Provider } & Pick<ModelPickerProps, 'onProvider'>) {
  const all = useProviderStore((s) => s.providers);
  const listed = all.filter((provider) => isOn(provider) || provider.id === own.id);
  for (const extra of import.meta.env.DEV ? [own, findProvider(all, 'echo')] : [own]) {
    if (!listed.some(({ id }) => id === extra.id)) listed.push(extra);
  }
  return (
    <div role="group" aria-label={t('Agent')} className="flex w-12 shrink-0 flex-col gap-1 overflow-y-auto overscroll-contain border-r border-border p-1.5 [scrollbar-width:none]">
      {listed.map(({ id, engine, name }) => {
        const locked = !onProvider && id !== shown.id;
        return (
          <Tooltip key={id} side="left" content={locked ? t('A worker keeps its agent.') : name}>
            {/* aria-disabled: a disabled button gets no pointer events, and then the tooltip does not show. */}
            <button type="button" aria-label={name} aria-pressed={id === shown.id} aria-disabled={locked || undefined}
              onClick={() => { if (!locked && id !== shown.id) onProvider?.(id); }}
              className={cn(CHOICE, 'flex aspect-square w-full shrink-0 items-center justify-center', locked ? 'cursor-not-allowed opacity-40' : 'hover:bg-accent')}>
              <span aria-hidden="true" className="flex"><EngineIcon engine={engine} provider={id} tooltip={false} className="size-5" /></span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

function Models({ provider, list, models, model, disabled, onModel }: Pick<ModelPickerProps, 'provider' | 'model' | 'onModel'> & {
  /** Missing where the agent was not asked. */
  list?: ModelPickerProps['list'];
  models?: ModelOption[];
  disabled: boolean;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  // Undefined until the user moves: then the model in use is where the arrow keys start.
  const [active, setActive] = useState<number>();
  const current = findModel(model, models);
  // The model in use is always listed, even when the list of the agent does not name it.
  const options = models && model && !current
    ? [{ value: model, display_name: modelLabel(model), description: t('Current model') }, ...models] : models ?? [];
  const selected = current?.value ?? model;
  const defaultValue = findModel(list?.data?.default_model, models)?.value;
  const query = search.trim().toLowerCase();
  const shown = options.filter((option) => [option.display_name, option.value].some((name) => name.toLowerCase().includes(query)));
  const at = active ?? (query ? 0 : shown.findIndex(({ value }) => value === selected));
  const activeId = shown[at] ? `${id}-${at}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function pick(option: ModelOption) {
    if (!disabled && option.value !== selected) onModel(option.value);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, Math.min(shown.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (shown[at]) pick(shown[at]);
    }
  }

  return (
    <div className="flex w-72 min-w-0 flex-col">
      <div className={HEADER}>
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input role="combobox" aria-label={t('Search models')} aria-autocomplete="list" aria-expanded={shown.length > 0} aria-controls={id}
          aria-activedescendant={activeId} autoComplete="off" autoFocus placeholder={t('Search models…')} value={search}
          onChange={(event) => { setSearch(event.target.value); setActive(undefined); }} onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent placeholder:text-muted-foreground focus:outline-none" />
      </div>
      <ul id={id} role="listbox" aria-label={t('Models')} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
        {shown.map((option, index) => (
          <li key={option.value} id={`${id}-${index}`} role="option" aria-selected={option.value === selected} aria-disabled={disabled || undefined} title={option.description || undefined}
            onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}
            className={cn('flex min-h-8 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-selected:bg-selected',
              index === at && option.value !== selected && 'bg-accent')}>
            <span aria-hidden="true" className="flex shrink-0"><EngineIcon engine={provider.engine} provider={provider.id} tooltip={false} className="size-4" /></span>
            <span className="min-w-0 truncate">{option.display_name}</span>
            {provider.models.favorites.includes(option.value) && <Star aria-label={t('Favorite')} className="size-3 shrink-0 fill-current" />}
            {option.value === selected && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              {option.value === defaultValue && t('Default')}
              {option.fast_tier && <Zap aria-label={t('Has a fast mode')} className="size-3" />}
            </span>
          </li>
        ))}
      </ul>
      {list?.isError ? (
        <div className="flex items-start gap-2 p-3 text-xs text-muted-foreground">
          <span role="alert" className="min-w-0 flex-1 break-words">{t("Couldn't load models: {error}", { error: errMsg(list.error) })}</span>
          <Button variant="outline" size="xs" disabled={list.isFetching} onClick={() => void list.refetch()}>{t('Retry')}</Button>
        </div>
      ) : shown.length === 0 && (
        <p role="status" className="p-3 text-xs text-muted-foreground">{list?.isLoading ? t('Loading models…') : t('No models found')}</p>
      )}
    </div>
  );
}

function Level({ selected, note, children, ...props }: { selected: boolean; note?: ReactNode } & ComponentProps<'button'>) {
  return (
    <button type="button" aria-pressed={selected} {...props}
      className={cn(CHOICE, 'flex min-h-8 shrink-0 items-center gap-2 px-2 text-sm enabled:hover:bg-accent enabled:aria-pressed:bg-selected')}>
      <span className="min-w-0 truncate">{children}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
      {selected && <Check aria-hidden="true" className="ml-auto size-3.5 shrink-0" />}
    </button>
  );
}

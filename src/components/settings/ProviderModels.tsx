import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Star, X } from 'lucide-react';
import { useModelCatalog } from '@/components/composer/ModelPicker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { errMsg } from '@/lib/api';
import { findModel, pickerModels, placeModel } from '@/lib/model';
import type { ModelPreferences, Provider } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useProviderChange } from './providerSettings';
import { GROUP } from './Row';
import { t } from '@/lib/i18n';

/** The models of a provider in the order of the picker. `installed` is false when asking for them would download the CLI,
 *  and undefined while that is not known. */
export function ProviderModels({ provider, installed }: { provider: Provider; installed?: boolean }) {
  const id = useId();
  const { hidden, favorites, custom } = provider.models;
  const catalog = useModelCatalog(null, provider, !!installed);
  const { mutate } = useProviderChange(provider.id);
  const change = (update: (models: ModelPreferences) => Partial<ModelPreferences>) =>
    mutate(({ models }) => ({ models: { ...models, ...update(models) } }));
  const [search, setSearch] = useState('');
  const [added, setAdded] = useState('');
  const [refused, setRefused] = useState('');
  const modelInput = useRef<HTMLInputElement>(null);
  const all = pickerModels({ models: catalog.data?.models ?? [], current: null }, { ...provider.models, hidden: [] });
  const values = all.map(({ value }) => value);
  const byDefault = findModel(catalog.data?.default_model, all);
  const query = search.trim().toLowerCase();
  const shown = all.filter((model) => [model.display_name, model.value].some((name) => name.toLowerCase().includes(query)));

  // A change can be applied twice, once for the view and once when it is saved.
  const without = (list: string[], value: string) => list.filter((other) => other !== value);
  const mark = (key: 'hidden' | 'favorites', value: string, on: boolean) =>
    change((models) => ({ [key]: [...without(models[key], value), ...on ? [value] : []] }));

  function move(button: HTMLButtonElement, value: string, neighbour: string, after: boolean) {
    change(({ order }) => ({ order: placeModel(order, values, value, neighbour, after) }));
    // The row can move in the document, which takes the focus away. At the end of the list only the other button works.
    requestAnimationFrame(() => {
      const other = after ? button.previousElementSibling : button.nextElementSibling;
      (button.disabled ? other as HTMLButtonElement : button).focus();
    });
  }

  function add() {
    const value = added.trim();
    const listed = findModel(value, all);
    if (listed) return setRefused(listed.display_name === value ? t('{value} is in the list already.', { value })
      : t('{value} is in the list already as {name}.', { value, name: listed.display_name }));
    change((models) => ({ custom: [...without(models.custom, value), value] }));
    setAdded('');
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5 px-4">
        <h4 id={`${id}-title`} className="text-sm font-semibold">{t('Models')}</h4>
        <p className="text-xs text-muted-foreground">
          {t('The model picker lists them in this order, with the favorites first. A hidden model stays there while a thread uses it or new threads start with it.')}
        </p>
      </div>
      <Input aria-label={t('Search models')} placeholder={t('Search models…')} value={search} onChange={(event) => setSearch(event.target.value)} />
      {catalog.isError && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-start justify-between gap-2">
            <span className="min-w-0 wrap-anywhere">{t('Could not load the models. {error}', { error: errMsg(catalog.error) })}</span>
            <Button variant="outline" size="xs" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>{t('Retry')}</Button>
          </AlertDescription>
        </Alert>
      )}
      {installed === false ? <p className="text-xs text-muted-foreground">{t('The CLI lists its models once it is installed.')}</p>
        : catalog.isPending ? <p role="status" className="text-xs text-muted-foreground">{t('Loading models…')}</p>
        : query && !shown.length && <p role="status" className="text-xs text-muted-foreground">{t('No models match your search.')}</p>}
      {!!shown.length && (
        <ul aria-label={t('Models')} className={GROUP}>
          {shown.map(({ value, display_name: name }, index) => {
            const favorite = favorites.includes(value);
            // Up and down stay within the favorites or within the others.
            const [above, below] = [shown[index - 1], shown[index + 1]].map((model) => model && favorites.includes(model.value) === favorite ? model.value : undefined);
            return (
              <li key={value} className="flex items-center gap-1 px-4 py-1.5">
                <div className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-sm', hidden.includes(value) && 'text-muted-foreground')}>
                  <span className="wrap-anywhere">{name}</span>
                  {name !== value && <span className="font-mono text-xs wrap-anywhere text-muted-foreground">{value}</span>}
                  {value === byDefault?.value && <Badge>{t('Default')}</Badge>}
                </div>
                {custom.includes(value) && (
                  <Button variant="muted" size="icon-sm" aria-label={t('Remove {name}', { name })} title={t('Remove')}
                    onClick={(event) => {
                      const row = event.currentTarget.closest('li');
                      change((models) => ({
                        hidden: without(models.hidden, value), favorites: without(models.favorites, value),
                        order: without(models.order, value), custom: without(models.custom, value),
                      }));
                      // The button goes, and its row too unless the CLI lists the model.
                      requestAnimationFrame(() => (row?.isConnected ? row.querySelector('button') : modelInput.current)?.focus());
                    }}><X aria-hidden="true" /></Button>
                )}
                <Button variant={favorite ? 'secondary' : 'muted'} size="icon-sm" aria-label={t('Favorite {name}', { name })} aria-pressed={favorite} title={t('Favorite')}
                  onClick={() => mark('favorites', value, !favorite)}><Star aria-hidden="true" className={cn(favorite && 'fill-current')} /></Button>
                <Button variant="muted" size="icon-sm" aria-label={t('Move {name} up', { name })} title={t('Move up')} disabled={!above}
                  onClick={(event) => above && move(event.currentTarget, value, above, false)}><ArrowUp aria-hidden="true" /></Button>
                <Button variant="muted" size="icon-sm" aria-label={t('Move {name} down', { name })} title={t('Move down')} disabled={!below}
                  onClick={(event) => below && move(event.currentTarget, value, below, true)}><ArrowDown aria-hidden="true" /></Button>
                <Switch className="ml-1" aria-label={t('Show {name}', { name })} checked={!hidden.includes(value)} onCheckedChange={(on) => mark('hidden', value, !on)} />
              </li>
            );
          })}
        </ul>
      )}
      <form className="flex flex-col gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (added.trim()) add();
      }}>
        <div className="flex flex-wrap gap-2">
          <Input ref={modelInput} className="min-w-44 flex-1 font-mono" aria-label={t('Model ID')} aria-describedby={refused ? `${id}-added` : undefined} placeholder={t('ID of a model that is not listed')} value={added}
            onChange={(event) => { setAdded(event.target.value); setRefused(''); }} />
          <Button type="submit" variant="outline" disabled={!added.trim()}>{t('Add model')}</Button>
        </div>
        {refused && <p id={`${id}-added`} role="alert" className="text-xs text-destructive">{refused}</p>}
      </form>
    </section>
  );
}

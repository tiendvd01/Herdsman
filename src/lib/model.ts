import type { ModelList, ModelOption, ModelPreferences } from './types';
import { t } from '@/lib/i18n';

/** claude-opus-5-5 → Opus 5.5; anything else is shown as is. */
export function formatModel(m: string) {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(m);
  if (!x) return m;
  return `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] && x[3].length <= 2 ? `.${x[3]}` : ''}`;
}

/** The option a model id belongs to: same `value`, or an alias whose `resolved_model` is that id. */
export function findModel(model: string | null | undefined, models?: ModelOption[]) {
  if (!model || !models) return undefined;
  return models.find((o) => o.value === model) ?? models.find((o) => o.resolved_model === model);
}

/** The models of a provider in the order of the picker: the favourites first, and in both parts new ones last.
 *  A hidden model is left out, unless it is in use or a new session takes it. */
export function pickerModels({ models, current, default_model }: ModelList, { hidden, favorites, order, custom }: ModelPreferences, inUse?: string | null) {
  const all = [...models, ...custom.filter((value) => !models.some((model) => model.value === value))
    .map((value): ModelOption => ({ value, display_name: value, description: t('Added by you'), reasoning_efforts: [] }))];
  const kept = [inUse, current, default_model].map((model) => findModel(model, all));
  const place = ({ value }: ModelOption) => order.includes(value) ? order.indexOf(value) : order.length;
  const others = ({ value }: ModelOption) => Number(!favorites.includes(value));
  return all.filter((option) => !hidden.includes(option.value) || kept.includes(option))
    .sort((a, b) => others(a) - others(b) || place(a) - place(b));
}

/** The order of the models once `value` stands right before `neighbour`, or right after it. Models without a place come as they are
 *  `listed`, and those that are not listed now keep theirs. */
export function placeModel(order: string[], listed: string[], value: string, neighbour: string, after: boolean) {
  const rest = [...order, ...listed.filter((other) => !order.includes(other))].filter((other) => other !== value);
  rest.splice(rest.indexOf(neighbour) + Number(after), 0, value);
  return rest;
}

/** Human label for a session's model; null means the engine default. */
export function modelLabel(model: string | null | undefined, models?: ModelOption[]) {
  if (!model) return t('Default');
  return findModel(model, models)?.display_name ?? formatModel(model);
}

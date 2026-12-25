import { describe, expect, it } from 'vitest';
import { findModel, formatModel, modelLabel, pickerModels } from '@/lib/model';
import type { ModelOption, ModelPreferences } from '@/lib/types';

const models: ModelOption[] = [
  { value: 'default', display_name: 'Default (recommended)', description: '' },
  { value: 'sonnet', display_name: 'Sonnet', description: 'Fast', resolved_model: 'claude-sonnet-5-5' },
  { value: 'claude-haiku-5-5', display_name: 'Haiku 5.5', description: 'Fastest' },
];

describe('modelLabel', () => {
  it('id đầy đủ → tên gọn', () => {
    expect(formatModel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5');
  });
  it('khớp value trong danh sách', () => {
    expect(modelLabel('claude-haiku-5-5', models)).toBe('Haiku 5.5');
    expect(modelLabel('sonnet', models)).toBe('Sonnet');
  });
  it('khớp alias qua resolved_model', () => {
    expect(findModel('claude-sonnet-5-5', models)?.value).toBe('sonnet');
    expect(modelLabel('claude-sonnet-5-5', models)).toBe('Sonnet');
  });
  it('null hoặc rỗng → Default', () => {
    expect(modelLabel(null)).toBe('Default');
    expect(modelLabel('')).toBe('Default');
  });
  it('tên lạ hiện nguyên văn', () => {
    expect(modelLabel('gpt-x', models)).toBe('gpt-x');
  });
});

describe('pickerModels', () => {
  const list = { models: ['a', 'b', 'c', 'd'].map((value): ModelOption => ({ value, display_name: value.toUpperCase(), description: '' })), current: null };
  const none: ModelPreferences = { hidden: [], favorites: [], order: [], custom: [] };
  const values = (preferences: Partial<ModelPreferences>, inUse?: string | null, values = {}) =>
    pickerModels({ ...list, ...values }, { ...none, ...preferences }, inUse).map(({ value }) => value);

  it('keeps the order of the CLI while nothing is set', () => {
    expect(values({})).toEqual(['a', 'b', 'c', 'd']);
    expect(list.models.map(({ value }) => value)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts favourites first, follows the chosen order in both parts, and puts new models last', () => {
    expect(values({ favorites: ['c'] })).toEqual(['c', 'a', 'b', 'd']);
    // The CLI has added c and d since the user chose an order.
    expect(values({ order: ['b', 'a'] })).toEqual(['b', 'a', 'c', 'd']);
    expect(values({ favorites: ['a', 'd'], order: ['d', 'c', 'b', 'a'] })).toEqual(['d', 'a', 'c', 'b']);
  });

  it('leaves out hidden models, but not one that is in use, saved or the default', () => {
    const hidden = ['a', 'b', 'c'];
    expect(values({ hidden })).toEqual(['d']);
    expect(values({ hidden }, 'b')).toEqual(['b', 'd']);
    expect(values({ hidden }, null, { current: 'a', default_model: 'c' })).toEqual(['a', 'c', 'd']);
    // The session names the model that the alias stands for.
    const alias = { models: [{ value: 'sonnet', display_name: 'Sonnet', description: '', resolved_model: 'claude-sonnet-5-5' }] };
    expect(values({ hidden: ['sonnet'] }, 'claude-sonnet-5-5', alias)).toEqual(['sonnet']);
  });

  it('adds the models of the user, without levels, and only once', () => {
    const models = pickerModels(list, { ...none, custom: ['own', 'b'], order: ['own'] });
    expect(models.map(({ value }) => value)).toEqual(['own', 'a', 'b', 'c', 'd']);
    expect(models[0]).toEqual({ value: 'own', display_name: 'own', description: 'Added by you', reasoning_efforts: [] });
    expect(models[2].display_name).toBe('B');
  });
});

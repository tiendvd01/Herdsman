import { createElement, Fragment, type ReactNode } from 'react';
import vi from './vi';
import { useUiStore, type Language } from '@/stores/useUiStore';

/** A text of the app, in English. Each one has its Vietnamese text in vi.ts. */
export type Text = keyof typeof vi;

export const LANGUAGES: { value: Language; label: string }[] = [{ value: 'en', label: 'English' }, { value: 'vi', label: 'Tiếng Việt' }];

export const language = () => useUiStore.getState().language;

/** The text in the language of the user, with `{name}` replaced by its value. Call it while rendering: App renders anew
 *  when the language changes, but a constant of a module keeps the language of the start. */
export function t(text: Text, values?: Record<string, string | number>): string {
  const translated = language() === 'vi' ? vi[text] : text;
  return values ? translated.replace(/\{(\w+)\}/g, (name, key) => String(values[key] ?? name)) : translated;
}

/** The same for values that are elements. */
export const rich = (text: Text, values: Record<string, ReactNode>) => t(text).split(/\{(\w+)\}/)
  .map((part, index) => (index % 2 ? createElement(Fragment, { key: index }, values[part]) : part));

/** A text that is only known at run time, such as an error of the backend. An unknown one stays as it is. */
export const translated = (text: string) => (Object.prototype.hasOwnProperty.call(vi, text) ? t(text as Text) : text);

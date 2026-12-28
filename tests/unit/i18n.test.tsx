// The Vietnamese texts of the app.
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import vi from '@/lib/vi';
import { rich, t, translated } from '@/lib/i18n';
import { useUiStore } from '@/stores/useUiStore';

afterEach(() => useUiStore.setState({ language: 'en' }));

describe('i18n', () => {
  it('has a full Vietnamese text for each English one', () => {
    const shape = (text: string) => ({
      names: [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort(),
      spaces: [/^\s/.test(text), /\s$/.test(text)],
    });
    for (const [english, vietnamese] of Object.entries(vi)) {
      expect(vietnamese.trim(), english).not.toBe('');
      expect(shape(vietnamese), english).toEqual(shape(english));
    }
  });

  it('fills in the values in the language of the user', () => {
    expect(t('{count} files', { count: 3 })).toBe('3 files');
    useUiStore.setState({ language: 'vi' });
    expect(t('{count} files', { count: 3 })).toBe('3 tệp');
    render(<p>{rich('Merged by {person}', { person: <b>lan</b> })}</p>);
    expect(screen.getByText('lan').parentElement?.textContent).toBe('Được merge bởi lan');
  });

  it('keeps a text that it does not know', () => {
    useUiStore.setState({ language: 'vi' });
    expect(translated('The path is not a folder')).toBe('Đường dẫn này không phải thư mục');
    expect(translated('fatal: bad revision')).toBe('fatal: bad revision');
    expect(translated('constructor')).toBe('constructor');
  });
});

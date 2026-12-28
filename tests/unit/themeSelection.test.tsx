// Light/Dark theme choice, System + macOS, ⌘⇧L, migration, <html> state.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ api: { themeFiles: vi.fn(async () => [{ file: 'sepia.json', text: '{"background":"#fbf7ef","foreground":"#2a2622"}' }]) } }));

import { bootTheme, resolveThemeId, useThemeColors, useThemeEffect } from '@/lib/theme';
import { cycleTheme } from '@/lib/actions';
import { migrateUi, useUiStore } from '@/stores/useUiStore';

let systemDark = false;
const listeners = new Set<() => void>();
const original = window.matchMedia;
const wrapper = ({ children }: { children: React.ReactNode }) => <>{children}</>;
const html = () => document.documentElement;
const setSystem = (v: boolean) =>
  act(() => {
    systemDark = v;
    listeners.forEach((fn) => fn());
  });

beforeEach(() => {
  systemDark = false;
  listeners.clear();
  window.matchMedia = ((q: string) => ({
    get matches() {
      return systemDark;
    },
    media: q,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  })) as unknown as typeof window.matchMedia;
  useUiStore.setState({ theme: 'system', lightTheme: 'light', darkTheme: 'dark', windowTransparency: null });
  html().className = '';
  html().removeAttribute('style');
  localStorage.clear();
});
afterEach(() => {
  window.matchMedia = original;
});

describe('resolveThemeId', () => {
  it('Dark mode and System+dark macOS use the dark theme, otherwise the light one', () => {
    expect(resolveThemeId('dark', 'sand', 'dark', false)).toBe('dark');
    expect(resolveThemeId('light', 'sand', 'dark', true)).toBe('sand');
    expect(resolveThemeId('system', 'sand', 'dark', true)).toBe('dark');
    expect(resolveThemeId('system', 'sand', 'dark', false)).toBe('sand');
  });
});

describe('theme on <html>', () => {
  it('writes the colours and the dark class for the theme in effect', () => {
    renderHook(() => useThemeEffect(), { wrapper });
    expect(html().style.getPropertyValue('--background')).toBe('#f9f9fb');
    const lightIgnored = html().style.getPropertyValue('--git-ignored-fg');
    expect(lightIgnored).toMatch(/^#[\da-f]{6}$/i);
    expect(html().classList.contains('dark')).toBe(false);
    act(() => useUiStore.setState({ lightTheme: 'sand' }));
    expect(html().style.getPropertyValue('--background')).toBe('#f8f1e4');
    act(() => useUiStore.setState({ theme: 'dark' }));
    expect(html().style.getPropertyValue('--background')).toBe('#1c1c1e');
    expect(html().classList.contains('dark')).toBe(true);
    const darkIgnored = html().style.getPropertyValue('--git-ignored-fg');
    expect(darkIgnored).toMatch(/^#[\da-f]{6}$/i);
    expect(darkIgnored).not.toBe(lightIgnored);
    act(() => useUiStore.setState({ darkTheme: 'midnight' }));
    expect(html().style.getPropertyValue('--git-ignored-fg')).toMatch(/^#[\da-f]{6}$/i);
    act(() => useUiStore.setState({ theme: 'light', lightTheme: 'light' }));
    expect(html().style.getPropertyValue('--git-ignored-fg')).toBe(lightIgnored);
  });

  it('covers the desktop as much as the user chose, now and at the next start', () => {
    const ground = () => html().style.getPropertyValue('--ground');
    renderHook(() => useThemeEffect(), { wrapper });
    const own = ground();
    act(() => useUiStore.setState({ windowTransparency: 0 }));
    expect(ground()).toBe('rgba(246, 246, 250, 1)');
    act(() => useUiStore.setState({ windowTransparency: 100 }));
    expect(ground()).toBe('rgba(246, 246, 250, 0)');
    expect(localStorage.getItem('herdsman-ground')).toBe('#f6f6fa00');
    html().removeAttribute('style');
    bootTheme();
    expect(ground()).toBe('rgba(246, 246, 250, 0)');
    act(() => useUiStore.setState({ windowTransparency: null }));
    expect(ground()).toBe(own);
  });

  it('System + macOS toggle switches Sand ↔ Dark and keeps the choice', () => {
    useUiStore.setState({ lightTheme: 'sand' });
    renderHook(() => useThemeEffect(), { wrapper });
    expect(html().style.getPropertyValue('--background')).toBe('#f8f1e4');
    setSystem(true);
    expect(html().classList.contains('dark')).toBe(true);
    setSystem(false);
    expect(html().style.getPropertyValue('--background')).toBe('#f8f1e4');
    expect(useUiStore.getState().lightTheme).toBe('sand');
  });

  it('a custom theme file becomes selectable and applies', async () => {
    const { result } = renderHook(() => useThemeColors(), { wrapper });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    act(() => useUiStore.setState({ lightTheme: 'sepia' }));
    expect(result.current.id).toBe('sepia');
    expect(result.current.colors.background).toBe('#fbf7ef');
  });

  it('drops the layers of the glass when it goes from light to dark or back', () => {
    const dropped: boolean[] = [];
    const layout = vi.spyOn(html(), 'offsetHeight', 'get').mockImplementation(() => {
      dropped.push('reglaze' in html().dataset);
      return 0;
    });
    renderHook(() => useThemeEffect(), { wrapper });
    act(() => useUiStore.getState().setLightTheme('sand'));
    expect(dropped).toEqual([]);
    act(() => useUiStore.getState().setTheme('dark'));
    act(() => useUiStore.getState().setTheme('light'));
    expect(dropped).toEqual([true, true]);
    expect('reglaze' in html().dataset).toBe(false);
    layout.mockRestore();
  });

  it('a missing or wrong-brightness theme falls back to the default', () => {
    useUiStore.setState({ lightTheme: 'gone', darkTheme: 'sand', theme: 'system' });
    const { result } = renderHook(() => useThemeColors(), { wrapper });
    expect(result.current.id).toBe('light');
    setSystem(true);
    expect(result.current.id).toBe('dark'); // 'sand' is light, so Dark falls back
  });

  it('paints the current built-in palette when an older version was cached', () => {
    localStorage.setItem('herdsman-theme-cache', JSON.stringify({ light: {
      id: 'light', name: 'Light', appearance: 'light', source: 'builtin',
      colors: { background: '#ffffff', foreground: '#09090b' },
    } }));
    bootTheme();
    expect(html().style.getPropertyValue('--background')).toBe('#f9f9fb');
  });

  it('derives the ignored foreground when restoring an older cached custom theme', () => {
    useUiStore.setState({ lightTheme: 'sepia' });
    localStorage.setItem('herdsman-theme-cache', JSON.stringify({ light: {
      id: 'sepia', name: 'Sepia', appearance: 'light', source: 'custom',
      colors: { background: '#fbf7ef', foreground: '#2a2622' },
    } }));
    bootTheme();
    expect(html().style.getPropertyValue('--background')).toBe('#fbf7ef');
    expect(html().style.getPropertyValue('--git-ignored-fg')).toMatch(/^#[\da-f]{6}$/i);
  });
});

describe('⌘⇧L cycle', () => {
  it('goes System → Light → Dark → System and keeps both theme choices', () => {
    useUiStore.setState({ lightTheme: 'sand', darkTheme: 'dark' });
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      cycleTheme();
      seen.push(useUiStore.getState().theme);
    }
    expect(seen).toEqual(['light', 'dark', 'system']);
    expect(useUiStore.getState().lightTheme).toBe('sand');
  });
});

describe('persistence', () => {
  it('defaults to light and dark', () => {
    expect(useUiStore.getState().lightTheme).toBe('light');
    expect(useUiStore.getState().darkTheme).toBe('dark');
  });

  it('starts with the themes and the fonts of the system once (v8 → v9)', () => {
    expect(migrateUi({ theme: 'dark', lightTheme: 'paper', darkTheme: 'nord', uiFont: 'geist', codeFont: 'menlo' }, 8))
      .toMatchObject({ theme: 'system', lightTheme: 'light', darkTheme: 'dark', uiFont: 'system', codeFont: 'menlo' });
    expect(migrateUi({ theme: 'dark', darkTheme: 'nord' }, 9)).toMatchObject({ theme: 'dark', darkTheme: 'nord' });
    expect('lightStyle' in migrateUi({ lightStyle: 'default' }, 3)).toBe(false);
  });

  it('replaces junk theme ids when restoring', () => {
    const merge = useUiStore.persist.getOptions().merge!;
    const out = merge({ lightTheme: 42, darkTheme: '' }, useUiStore.getState());
    expect([out.lightTheme, out.darkTheme]).toEqual(['light', 'dark']);
    expect(merge({ lightTheme: 'sepia' }, useUiStore.getState()).lightTheme).toBe('sepia');
  });
});

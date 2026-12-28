import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWindowAppearance } from '@/lib/windowGlass';

const tauri = vi.hoisted(() => ({ is: true, setTheme: vi.fn(async (_theme?: string | null) => {}) }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => tauri.is }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme: tauri.setTheme }) }));

beforeEach(() => {
  tauri.is = true;
  tauri.setTheme.mockClear();
});

it('gives the window the theme mode, and macOS the choice again in the mode system', () => {
  const { rerender } = renderHook(({ mode }) => useWindowAppearance(mode), { initialProps: { mode: 'dark' as 'dark' | 'light' | 'system' } });
  expect(tauri.setTheme).toHaveBeenLastCalledWith('dark');
  rerender({ mode: 'light' });
  expect(tauri.setTheme).toHaveBeenLastCalledWith('light');
  rerender({ mode: 'system' });
  expect(tauri.setTheme).toHaveBeenLastCalledWith(null);
});

it('does nothing outside the app', () => {
  tauri.is = false;
  renderHook(() => useWindowAppearance('dark'));
  expect(tauri.setTheme).not.toHaveBeenCalled();
});

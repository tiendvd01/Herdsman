import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWindowAppearance, useWindowBlur } from '@/lib/windowGlass';

const tauri = vi.hoisted(() => ({ is: true, setTheme: vi.fn(async (_theme?: string | null) => {}), windowBlur: vi.fn(async (_radius: number | null) => {}) }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => tauri.is }));
vi.mock('@/lib/api', () => ({ api: { windowBlur: tauri.windowBlur } }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme: tauri.setTheme }) }));

beforeEach(() => {
  tauri.is = true;
  tauri.setTheme.mockClear();
  tauri.windowBlur.mockClear();
});

it('gives the window the theme mode, and macOS the choice again in the mode system', () => {
  const { rerender } = renderHook(({ mode }) => useWindowAppearance(mode), { initialProps: { mode: 'dark' as 'dark' | 'light' | 'system' } });
  expect(tauri.setTheme).toHaveBeenLastCalledWith('dark');
  rerender({ mode: 'light' });
  expect(tauri.setTheme).toHaveBeenLastCalledWith('light');
  rerender({ mode: 'system' });
  expect(tauri.setTheme).toHaveBeenLastCalledWith(null);
});

it('gives the window the radius of the chosen blur, and macOS its own again without one', () => {
  const { rerender } = renderHook(({ blur }) => useWindowBlur(blur), { initialProps: { blur: 25 as number | null } });
  // What macOS 26 has itself.
  expect(tauri.windowBlur).toHaveBeenLastCalledWith(4);
  rerender({ blur: 0 });
  expect(tauri.windowBlur).toHaveBeenLastCalledWith(0);
  rerender({ blur: null });
  expect(tauri.windowBlur).toHaveBeenLastCalledWith(null);
});

it('does nothing outside the app', () => {
  tauri.is = false;
  renderHook(() => { useWindowAppearance('dark'); useWindowBlur(50); });
  expect(tauri.setTheme).not.toHaveBeenCalled();
  expect(tauri.windowBlur).not.toHaveBeenCalled();
});

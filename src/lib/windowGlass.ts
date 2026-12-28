import { useEffect } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { api } from '@/lib/api';
import type { Theme } from '@/stores/useUiStore';

/** The blur of macOS 26 itself, in percent of the strongest one here. */
export const SYSTEM_BLUR = 25;
const SYSTEM_RADIUS = 4;

/** The native glass and the title bar follow the theme mode. */
export function useWindowAppearance(mode: Theme) {
  useEffect(() => {
    if (isTauri()) void getCurrentWindow().setTheme(mode === 'system' ? null : mode).catch(console.error);
  }, [mode]);
}

/** The desktop behind the window is as soft as the user chose, in percent; null for the blur of macOS. */
export function useWindowBlur(blur: number | null) {
  useEffect(() => {
    if (isTauri()) void api.windowBlur(blur === null ? null : (blur / SYSTEM_BLUR) * SYSTEM_RADIUS).catch(console.error);
  }, [blur]);
}

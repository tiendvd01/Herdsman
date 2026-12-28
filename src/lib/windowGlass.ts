import { useEffect } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Theme } from '@/stores/useUiStore';

/** The native glass and the title bar follow the theme mode. */
export function useWindowAppearance(mode: Theme) {
  useEffect(() => {
    if (isTauri()) void getCurrentWindow().setTheme(mode === 'system' ? null : mode).catch(console.error);
  }, [mode]);
}

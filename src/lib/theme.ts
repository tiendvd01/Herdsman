import { useEffect, useMemo, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useUiStore, type Theme } from '@/stores/useUiStore';
import { fontStack } from '@/lib/fonts';
import { IS_MAC } from '@/lib/platform';
import { useWindowAppearance, useWindowBlur } from '@/lib/windowGlass';
import { useThemeFiles } from '@/theme/files';
import { applyTheme } from '@/theme/apply';
import { buildCatalog, pickTheme, type ThemeCatalog } from '@/theme/catalog';
import { withAlpha } from '@/theme/color';
import { resolveTheme, type ResolvedTheme } from '@/theme/resolve';

// colours come from theme files (src/theme/builtin/*.json + <data_dir>/themes/*.json) through the role registry.
// Theme mode (System/Light/Dark) decides light or dark; `lightTheme` / `darkTheme` pick the theme for each.

const DARK_QUERY = '(prefers-color-scheme: dark)';
const darkMql = () => (typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null);
const CACHE_KEY = 'herdsman-theme-cache';

/** Light or dark in effect: the mode wins, System follows macOS. */
export function isDarkMode(mode: Theme, systemDark: boolean): boolean {
  return mode === 'dark' || (mode === 'system' && systemDark);
}

/** Id of the theme in effect (before checking it exists). */
export function resolveThemeId(mode: Theme, lightTheme: string, darkTheme: string, systemDark: boolean): string {
  return isDarkMode(mode, systemDark) ? darkTheme : lightTheme;
}

function useSystemDark(): boolean {
  const [systemDark, setSystemDark] = useState(() => darkMql()?.matches ?? false);
  useEffect(() => {
    const mq = darkMql();
    if (!mq) return;
    const on = () => setSystemDark(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return systemDark;
}

/** Built-in themes plus valid custom ones; errors and warnings for the rest (shown in Settings). */
export function useThemeCatalog(): ThemeCatalog {
  const files = useThemeFiles((s) => s.files);
  return useMemo(() => buildCatalog(files), [files]);
}

/** The theme in effect (reactive); Mermaid, charts and Settings redraw when it changes. */
export function useThemeColors(): ResolvedTheme {
  const mode = useUiStore((s) => s.theme);
  const lightTheme = useUiStore((s) => s.lightTheme);
  const darkTheme = useUiStore((s) => s.darkTheme);
  const systemDark = useSystemDark();
  const catalog = useThemeCatalog();
  const dark = isDarkMode(mode, systemDark);
  return useMemo(() => pickTheme(catalog, dark ? darkTheme : lightTheme, dark), [catalog, dark, lightTheme, darkTheme]);
}

/** The theme with the transparency of the window that the user chose. */
function seeThrough(theme: ResolvedTheme, transparency: number | null): ResolvedTheme {
  if (transparency === null) return theme;
  return { ...theme, colors: { ...theme.colors, ground: withAlpha(theme.colors.ground.slice(0, 7), 1 - transparency / 100) } };
}

/** Apply the theme in effect to <html> and remember it, so the next launch paints it before React renders. */
export function useThemeEffect() {
  const load = useThemeFiles((s) => s.load);
  useEffect(() => void load(), [load]);
  const theme = useThemeColors();
  const transparency = useUiStore((s) => s.windowTransparency);
  useEffect(() => {
    const shown = seeThrough(theme, transparency);
    applyTheme(shown);
    writeCache(theme, shown.colors.ground);
  }, [theme, transparency]);
}

function readCache(): Partial<Record<'light' | 'dark', ResolvedTheme>> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function writeCache(t: ResolvedTheme, ground: string) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...readCache(), [t.appearance]: t }));
    // For the start screen in index.html, which shows before any module is there.
    localStorage.setItem('herdsman-ground', ground);
  } catch {
    /* storage unavailable: the built-in theme paints first instead */
  }
}

/** Synchronous first paint (before React), with the desktop behind it in the app: cached theme of the chosen id, else the built-in one. */
export function bootTheme() {
  if (IS_MAC && isTauri()) document.documentElement.dataset.window = 'clear';
  const { theme: mode, lightTheme, darkTheme, windowTransparency } = useUiStore.getState();
  const dark = isDarkMode(mode, darkMql()?.matches ?? false);
  const id = dark ? darkTheme : lightTheme;
  const cached = readCache()[dark ? 'dark' : 'light'];
  const theme = cached?.source === 'custom' && cached.id === id && cached.colors?.background && cached.colors.foreground
    ? resolveTheme({ ...cached, background: cached.colors.background, foreground: cached.colors.foreground })
    : pickTheme(buildCatalog(), id, dark);
  applyTheme(seeThrough(theme, windowTransparency));
}

/** Interface/code fonts: override the Tailwind font tokens on <html>, so every font-sans / font-mono follows. */
export function applyFonts(uiFont: string, codeFont: string, root: HTMLElement = document.documentElement) {
  root.style.setProperty('--font-sans', fontStack('ui', uiFont));
  root.style.setProperty('--font-mono', fontStack('code', codeFont));
}

import lightIconUrl from '@/assets/herdsman_lightmode.png';
import darkIconUrl from '@/assets/herdsman_darkmode.png';

/** Favicon follows the theme in effect: herdsman_darkmode.png on dark, herdsman_lightmode.png on light. */
function useFaviconEffect() {
  const dark = useThemeColors().appearance === 'dark';
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) return;
    link.type = 'image/png';
    link.href = dark ? darkIconUrl : lightIconUrl;
  }, [dark]);
}

export function useAppearanceEffect() {
  useWindowAppearance(useUiStore((s) => s.theme));
  useWindowBlur(useUiStore((s) => s.backgroundBlur));
  useThemeEffect();
  useFaviconEffect();
  const uiFont = useUiStore((s) => s.uiFont);
  const codeFont = useUiStore((s) => s.codeFont);
  useEffect(() => applyFonts(uiFont, codeFont), [uiFont, codeFont]);
}

/** Current interface font stack, for renderers that need a literal family name (Mermaid, charts). */
export function currentFontSans(): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim();
  return v || 'system-ui, sans-serif';
}

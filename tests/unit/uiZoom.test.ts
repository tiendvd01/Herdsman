// zoom steps, content text size, shortcut matching and the v1 → v2 migration.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyZoom, clampContentStep, clampZoom, contentPx, currentZoomFactor, formatZoom, nextZoom, zoomAtLimit, ZOOM_STEPS } from '@/lib/uiZoom';
import { matchShortcut } from '@/lib/keyboardShortcuts';
import { IS_MAC } from '@/lib/platform';
import { migrateUi, useUiStore } from '@/stores/useUiStore';

const { setZoom } = vi.hoisted(() => ({ setZoom: vi.fn() }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ setZoom }) }));

describe('rendered UI zoom', () => {
  it('renders the reset level at the base scale in the browser', async () => {
    try {
      const store = useUiStore.getState();
      store.zoomIn();
      store.zoomReset();
      const { zoom } = useUiStore.getState();
      await applyZoom(zoom);
      expect(formatZoom(zoom)).toBe('100%');
      expect(currentZoomFactor()).toBe(0.99);
      await applyZoom(nextZoom(zoom, 1));
      expect(currentZoomFactor()).toBeCloseTo(1.089);
      expect(Number(document.documentElement.style.getPropertyValue('--css-zoom'))).toBeCloseTo(1.089);
    } finally {
      document.documentElement.style.zoom = '';
      document.documentElement.style.removeProperty('--css-zoom');
    }
  });

  it('passes the scaled value to Tauri and uses the same scale if native zoom fails', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    try {
      await applyZoom(1);
      expect(setZoom).toHaveBeenLastCalledWith(0.99);
      expect(currentZoomFactor()).toBe(1);
      setZoom.mockRejectedValueOnce(new Error('Zoom unavailable'));
      await applyZoom(1.5);
      expect(currentZoomFactor()).toBeCloseTo(1.485);
      expect(Number(document.documentElement.style.getPropertyValue('--css-zoom'))).toBeCloseTo(1.485);
      await applyZoom(1);
      expect(document.documentElement.style.getPropertyValue('--css-zoom')).toBe('');
    } finally {
      vi.unstubAllGlobals();
      document.documentElement.style.zoom = '';
      document.documentElement.style.removeProperty('--css-zoom');
    }
  });
});

const modifier = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const otherModifier = IS_MAC ? { ctrlKey: true } : { metaKey: true };
const key = (code: string, mods: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { code, ...mods });

describe('clampZoom / nextZoom', () => {
  it('snaps to the nearest step and defaults bad values to 1', () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(1.12)).toBe(1.1);
    expect(clampZoom(3)).toBe(1.5);
    expect(clampZoom(0.1)).toBe(0.8);
    expect(clampZoom('1.2')).toBe(1);
    expect(clampZoom(NaN)).toBe(1);
    expect(clampZoom(undefined)).toBe(1);
  });
  it('moves one step and stops at the ends', () => {
    expect(nextZoom(1, 1)).toBe(1.1);
    expect(nextZoom(1, -1)).toBe(0.9);
    expect(nextZoom(1.5, 1)).toBe(1.5);
    expect(nextZoom(0.8, -1)).toBe(0.8);
    expect(zoomAtLimit(ZOOM_STEPS[0])).toBe('min');
    expect(zoomAtLimit(1.5)).toBe('max');
    expect(zoomAtLimit(1)).toBeNull();
  });
});

describe('clampContentStep', () => {
  it('rounds and clamps to -2…4, bad values become 0', () => {
    expect(clampContentStep(2)).toBe(2);
    expect(clampContentStep(1.6)).toBe(2);
    expect(clampContentStep(9)).toBe(4);
    expect(clampContentStep(-5)).toBe(-2);
    expect(clampContentStep(null)).toBe(0);
  });
  it('counts from the size that the stylesheet gives to content text', () => {
    const css = ['globals', 'design-tokens'].map((name) => readFileSync(resolve(__dirname, `../../src/styles/${name}.css`), 'utf8')).join('\n');
    const token = /\.text-content \{\s*font-size: calc\(var\((--[\w-]+)\)/.exec(css)?.[1];
    expect(css).toContain(`${token}: ${contentPx(0)}px;`);
  });
});

describe('zoom bindings', () => {
  it.each([['Equal', 'in'], ['NumpadAdd', 'in'], ['Minus', 'out'], ['NumpadSubtract', 'out'], ['Digit0', 'reset'], ['Numpad0', 'reset']])(
    'maps %s to %s with the platform modifier',
    (code, action) => {
      expect(matchShortcut(key(code, modifier))).toBe(action);
      expect(matchShortcut(key(code, { ...modifier, altKey: true }))).toBe(`text-${action}`);
    },
  );

  it('preserves shifted plus and accepts events without a physical key code', () => {
    expect(matchShortcut(key('Equal', { ...modifier, shiftKey: true }))).toBe('in');
    expect(matchShortcut(key('', { ...modifier, shiftKey: true, key: '+' }))).toBe('in');
  });

  it('ignores extra or incorrect modifiers', () => {
    expect(matchShortcut(key('Equal'))).toBeUndefined();
    expect(matchShortcut(key('Equal', otherModifier))).toBeUndefined();
    expect(matchShortcut(key('Equal', { ...modifier, ...otherModifier }))).toBeUndefined();
    expect(matchShortcut(key('Minus', { ...modifier, shiftKey: true }))).toBeUndefined();
  });
});

describe('store actions and migration', () => {
  it('steps zoom and content size, flagging the indicator', () => {
    const s = useUiStore.getState();
    s.zoomReset();
    s.zoomIn();
    s.zoomIn();
    expect(useUiStore.getState().zoom).toBe(1.2);
    expect(useUiStore.getState().zoomFlash?.kind).toBe('zoom');
    s.contentReset();
    s.contentBigger();
    expect(useUiStore.getState().contentStep).toBe(1);
    expect(useUiStore.getState().zoomFlash?.kind).toBe('text');
    expect(useUiStore.getState().zoom).toBe(1.2);
    s.zoomReset();
    s.contentReset();
  });
  it('v1 → v2 adds zoom 1 and content step 0', () => {
    expect(migrateUi({ sidebarWidth: 250 }, 1)).toMatchObject({ sidebarWidth: 250, zoom: 1, contentStep: 0 });
  });
  it('v6 → v7 keeps the size of a chosen zoom and moves the default to the new 100%', () => {
    const zoomFrom = (zoom: number) => migrateUi({ zoom }, 6).zoom;
    expect([0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5].map(zoomFrom)).toEqual([0.9, 1, 1, 1.2, 1.35, 1.5, 1.5]);
    expect(migrateUi({ zoom: 0.9 }, 7).zoom).toBe(0.9);
  });
});

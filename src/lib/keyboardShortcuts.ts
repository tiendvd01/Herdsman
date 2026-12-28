import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { IS_MAC } from './platform';
import { t } from './i18n';
import { nextOf } from './utils';

const mod = IS_MAC ? 'Meta' : 'Control';
const key = (code: string) => `${mod}+${code}`;
export const tabPositions = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** The defaults keep clear of what macOS does with a key in every app, its Services included, and of the keys of the file editor. */
export const shortcuts = [
  { id: 'new-session', group: 'Threads', label: 'New Thread', defaultKey: key('KeyN') },
  { id: 'next', group: 'Threads', label: 'Next Thread or Tab', defaultKey: key('Shift+BracketRight') },
  { id: 'previous', group: 'Threads', label: 'Previous Thread or Tab', defaultKey: key('Shift+BracketLeft') },
  { id: 'waiting', group: 'Threads', label: 'Next Thread Waiting for You', defaultKey: key('Shift+KeyJ') },
  // Elsewhere Ctrl+Y repeats an edit.
  { id: 'allow', group: 'Threads', label: 'Allow Request', defaultKey: IS_MAC ? 'Meta+KeyY' : 'Control+Shift+KeyY' },
  { id: 'deny', group: 'Threads', label: 'Deny Request', defaultKey: `Alt+${key('KeyZ')}` },
  { id: 'model', group: 'Threads', label: 'Choose Model and Permissions', defaultKey: `Alt+${key('Slash')}` },
  { id: 'files', group: 'Files and terminals', label: 'Open Files', defaultKey: key('Shift+KeyE') },
  { id: 'diff', group: 'Files and terminals', label: 'Open Diff', defaultKey: key('Shift+KeyG') },
  { id: 'open-in-zed', group: 'Files and terminals', label: 'Open in Zed', defaultKey: key('KeyG') },
  // A saved shortcut is stored under its ID, so this one keeps the ID of an older version.
  { id: 'workspace-terminal', group: 'Files and terminals', label: 'Toggle Terminal', defaultKey: 'Meta+KeyJ' },
  { id: 'new-terminal', group: 'Files and terminals', label: 'New Terminal or Tab', defaultKey: key('KeyT') },
  { id: 'split-right', group: 'Files and terminals', label: 'Split Terminal Right', defaultKey: key('KeyD') },
  { id: 'split-down', group: 'Files and terminals', label: 'Split Terminal Down', defaultKey: key('Shift+KeyD') },
  { id: 'close-tab', group: 'Files and terminals', label: 'Close Terminal or Tab, Settle Thread', defaultKey: key('KeyW') },
  { id: 'sidebar', group: 'Window', label: 'Toggle Sidebar', defaultKey: key('KeyB') },
  { id: 'side-panel', group: 'Window', label: 'Toggle Side Panel', defaultKey: key('KeyR') },
  { id: 'session-details', group: 'Window', label: 'Toggle Thread Details', defaultKey: key('Shift+KeyI') },
  { id: 'maximize-panel', group: 'Window', label: 'Maximize Side Panel', defaultKey: key('Shift+Enter') },
  { id: 'focus-left', group: 'Window', label: 'Focus Area on the Left', defaultKey: `Alt+${key('ArrowLeft')}` },
  { id: 'focus-right', group: 'Window', label: 'Focus Area on the Right', defaultKey: `Alt+${key('ArrowRight')}` },
  { id: 'in', group: 'Window', label: 'Zoom In', defaultKey: key('Equal') },
  { id: 'out', group: 'Window', label: 'Zoom Out', defaultKey: key('Minus') },
  { id: 'reset', group: 'Window', label: 'Reset Zoom', defaultKey: key('Digit0') },
  { id: 'text-in', group: 'Window', label: 'Increase Text Size', defaultKey: `Alt+${key('Equal')}` },
  { id: 'text-out', group: 'Window', label: 'Decrease Text Size', defaultKey: `Alt+${key('Minus')}` },
  { id: 'text-reset', group: 'Window', label: 'Reset Text Size', defaultKey: `Alt+${key('Digit0')}` },
  { id: 'quick-open', group: 'App', label: 'Quick Open File', defaultKey: key('KeyP') },
  { id: 'palette', group: 'App', label: 'Command Palette', defaultKey: key('KeyK') },
  { id: 'settings', group: 'App', label: 'Open Settings', defaultKey: key('Comma') },
  { id: 'shortcuts', group: 'App', label: 'Keyboard Shortcuts', defaultKey: key('Slash') },
  { id: 'add-project', group: 'App', label: 'Add Project', defaultKey: key('KeyO') },
  { id: 'new-note', group: 'App', label: 'New Note', defaultKey: key('Shift+KeyN') },
  { id: 'theme', group: 'App', label: 'Toggle Theme', defaultKey: key('Shift+KeyL') },
  ...tabPositions.map((position) => ({ id: `tab-${position}` as const, group: 'App', label: `Switch to Project ${position}`, defaultKey: key(`Digit${position}`) } as const)),
] as const;

export type ShortcutId = (typeof shortcuts)[number]['id'];
type Bindings = Partial<Record<ShortcutId, string>>;
const storageKey = 'herdsman.keyboardShortcuts';
const crossPlatformCommands = new Set<ShortcutId>(['quick-open', 'palette', 'settings', 'add-project', 'new-session', 'new-note', 'theme']);
/** Defaults that came later: a shortcut that the user saved before keeps these keys. */
const newDefaults = new Set<ShortcutId>(['new-session', 'shortcuts', 'maximize-panel', 'focus-left', 'focus-right', 'next', 'previous', 'waiting',
  'allow', 'deny', 'model', 'files', 'diff', 'new-terminal', 'split-right', 'split-down', 'session-details']);
const modifiers = ['Alt', 'Control', 'Meta', 'Shift'];
const punctuation: Record<string, string> = {
  ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', Enter: '↩',
  Backquote: '`', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Comma: ',', Equal: '=',
  Minus: '-', Period: '.', Quote: "'", Semicolon: ';', Slash: '/',
};
const supportedKey = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Arrow(?:Up|Down|Left|Right)|Backspace|Delete|End|Home|PageUp|PageDown|Space|Enter)$/;

export function shortcutLabel(binding: string, aria = false) {
  if (!binding) return aria ? '' : t('Unassigned');
  const names: Record<string, string> = aria ? {} : IS_MAC
    ? { Meta: '⌘', Control: '⌃', Shift: '⇧', Alt: '⌥' }
    : { Control: 'Ctrl' };
  return binding.split('+').map((part) => names[part] ?? (aria ? undefined : punctuation[part])
    ?? part.replace(/^(Key|Digit)/, '')).join(IS_MAC && !aria ? '' : '+');
}

export function effectiveShortcut(id: ShortcutId, bindings: Bindings = current) {
  const defaultKey = shortcuts.find((entry) => entry.id === id)!.defaultKey;
  if (newDefaults.has(id) && !bindings[id]) {
    const saved = Object.values(bindings);
    if ([defaultKey, ...shortcutAliases(id, defaultKey, defaultKey)].some((binding) => saved.includes(binding))) return '';
  }
  return bindings[id] ?? defaultKey;
}

function validBinding(binding: string) {
  const parts = binding.split('+');
  const code = parts.pop()!;
  return (supportedKey.test(code) || Object.prototype.hasOwnProperty.call(punctuation, code))
    && parts.some((part) => part !== 'Shift')
    && parts.join('+') === modifiers.filter((part) => parts.includes(part)).join('+');
}

function reserved(binding: string) {
  return [key('KeyA'), key('KeyC'), key('KeyF'), key('KeyV'), key('KeyX'), key('KeyZ'), key('Shift+KeyZ')].includes(binding)
    || (IS_MAC ? [key('KeyQ'), key('KeyM'), key('KeyH'), `Alt+${key('KeyH')}`, key('Space'), 'Control+Meta+KeyF', 'Control+Meta+Space'].includes(binding)
      : binding === key('KeyY'))
    || binding === 'Alt+F4' || binding === 'Alt+Control+Delete';
}

function shortcutAliases(id: ShortcutId, binding: string, defaultKey: string) {
  if (binding !== defaultKey) return [];
  if (crossPlatformCommands.has(id)) return [binding.replace(mod, IS_MAC ? 'Control' : 'Meta')];
  if (id === 'in' || id === 'text-in') return [binding.replace('+Equal', '+Shift+Equal')];
  return [];
}

function validate(bindings: Bindings) {
  const seen = new Map<string, (typeof shortcuts)[number]['label']>();
  for (const { id, label, defaultKey } of shortcuts) {
    const binding = effectiveShortcut(id, bindings);
    if (!binding && newDefaults.has(id)) continue;
    if (!validBinding(binding)) throw new Error(t('Press a supported key with Command, Ctrl, or Alt.'));
    if (reserved(binding)) throw new Error(t('This shortcut is reserved.'));
    for (const combination of [binding, ...shortcutAliases(id, binding, defaultKey)]) {
      const conflict = seen.get(combination);
      if (conflict) throw new Error(t('Shortcut conflict: {one} and {other} both use {keys}.', { one: t(conflict), other: t(label), keys: shortcutLabel(combination) }));
      seen.set(combination, label);
    }
  }
}

function readBindings(): Bindings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    if (!stored || typeof stored !== 'object') return {};
    const bindings: Bindings = {};
    for (const { id } of shortcuts) {
      const binding = (stored as Record<string, unknown>)[id];
      if (typeof binding === 'string' && binding !== key('KeyF')) bindings[id] = binding;
    }
    validate(bindings);
    return bindings;
  } catch {
    return {};
  }
}

let current = readBindings();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useShortcutBindings() {
  return useSyncExternalStore(subscribe, () => current);
}

let menuUpdate: Promise<unknown> = Promise.resolve();

export function syncShortcutMenu(bindings?: Bindings, recording = false) {
  if (!isTauri()) return Promise.resolve();
  const update = menuUpdate.then(() => invoke('set_shortcut_accelerators', {
    closeTabLabel: shortcutLabel(effectiveShortcut('close-tab', bindings)),
    accelerators: (['in', 'out', 'reset'] as const)
      .map((id) => recording ? null : effectiveShortcut(id, bindings).replace('Meta+', 'Command+').replace(/Key([A-Z])$/, '$1')),
  }));
  menuUpdate = update.catch(() => {});
  return update;
}

let pendingSave: Promise<void> = Promise.resolve();

export function saveShortcut(id?: ShortcutId, binding?: string) {
  const save = pendingSave.then(() => commitShortcut(id, binding));
  pendingSave = save.catch(() => {});
  return save;
}

async function commitShortcut(id?: ShortcutId, binding?: string) {
  const next = id ? { ...current } : {};
  if (id) {
    delete next[id];
    if (binding && binding !== effectiveShortcut(id, next)) next[id] = binding;
  }
  validate(next);
  try {
    await syncShortcutMenu(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch (error) {
    await syncShortcutMenu(current).catch(() => {});
    throw error;
  }
  current = next;
  for (const listener of listeners) listener();
}

export function eventBinding(event: KeyboardEvent) {
  const code = event.code || (event.key?.match(/^[a-z]$/i) ? `Key${event.key.toUpperCase()}`
    : event.key?.match(/^\d$/) ? `Digit${event.key}`
    : Object.keys(punctuation).find((entry) => punctuation[entry] === event.key)
      ?? ({ '+': 'Equal', ' ': 'Space' } as Record<string, string>)[event.key] ?? event.key);
  const binding = [
    event.altKey && 'Alt', event.ctrlKey && 'Control', event.metaKey && 'Meta', event.shiftKey && 'Shift', code,
  ].filter(Boolean).join('+');
  return validBinding(binding) ? binding : undefined;
}

export function matchShortcut(event: KeyboardEvent) {
  const binding = eventBinding(event);
  if (!binding && !event.code?.startsWith('Numpad')) return;
  // A shell and Vim have their own meaning for Ctrl, which stands for Cmd elsewhere.
  const ownCtrl = IS_MAC && event.ctrlKey && event.target instanceof Element && event.target.closest('.terminal-viewport, [data-vim]');
  const exact = shortcuts.find(({ id, defaultKey }) => {
    const effective = effectiveShortcut(id);
    return effective === binding || (binding && !ownCtrl && shortcutAliases(id, effective, defaultKey).includes(binding));
  })?.id;
  if (exact) return exact;
  // Keep the existing zoom aliases while the corresponding default is active.
  const zoomCode = event.code === 'NumpadAdd' || event.key === '+' ? 'Equal'
    : event.code === 'NumpadSubtract' ? 'Minus' : event.code === 'Numpad0' ? 'Digit0' : undefined;
  if ((IS_MAC ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) || !zoomCode
      || (event.shiftKey && zoomCode !== 'Equal')) return;
  const alias = `${event.altKey ? 'Alt+' : ''}${key(zoomCode)}`;
  return shortcuts.find(({ id, defaultKey }) => defaultKey === alias && effectiveShortcut(id) === defaultKey)?.id;
}

export function selectProjectTab(position: number) {
  document.querySelectorAll<HTMLElement>('[data-project-tabs] [role="tab"]')[position - 1]?.click();
}

/** Shows the next tab of the side panel or the one before, when the focus is in there. False when it is elsewhere, or when no tab is open. */
export function selectPanelTab(step: 1 | -1) {
  const tabs = [...document.activeElement?.closest('[data-panel-tabs]')?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []];
  // A tab answers to a press of the mouse button, not to a click.
  nextOf(tabs, tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true'), step)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  return tabs.length > 0;
}

/** Opens the menu with what the side panel offers, when the focus is in there. An empty panel lists it already. False when the focus is elsewhere. */
export function offerPanelTabs() {
  const focused = document.activeElement;
  const panel = focused?.closest('[data-panel-tabs]');
  // Its button answers to a key, not to a click.
  panel?.querySelector('[data-panel-menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  // A second press leaves the open menu as it is.
  return !!(panel ?? focused?.closest('[role="menu"]'));
}

/** Presses a button of the conversation in which the focus is, or else of the session on view, or else of the side chat. */
export function pressInChat(selector: string) {
  for (const chat of [document.activeElement?.closest('[data-slot="chat"]'), ...document.querySelectorAll('[data-slot="chat"]')]) {
    const button = chat && !chat.closest('[inert], [hidden]') && chat.querySelector<HTMLElement>(selector);
    if (button) return button.click();
  }
}

/** Closes the terminal or the tab of the side panel in which the focus is. False when it is elsewhere. */
export function closeFocusedTab() {
  const focused = document.activeElement;
  const tabs = focused?.closest('[data-panel-tabs]');
  // One of the terminals that share a tab closes alone.
  (focused?.closest('[data-terminal-pane]')?.querySelector<HTMLElement>('[data-close-tab]')
    ?? tabs?.querySelector<HTMLElement>('[aria-selected="true"] ~ [data-close-tab]'))?.click();
  return !!tabs;
}

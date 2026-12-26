import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandDialog } from '@/components/command/CommandDialog';
import { KeyboardShortcutsSection } from '@/components/settings/KeyboardShortcutsSection';
import { effectiveShortcut, matchShortcut, saveShortcut } from '@/lib/keyboardShortcuts';
import { IS_MAC } from '@/lib/platform';
import { qk } from '@/lib/queries';
import { useUiStore } from '@/stores/useUiStore';
import { testSession } from './testSession';

const modifier = IS_MAC ? { metaKey: true } : { ctrlKey: true };
const storageKey = 'herdsman.keyboardShortcuts';
const press = (code: string, options: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? window, { ...modifier, code, ...options });

afterEach(async () => {
  cleanup();
  await saveShortcut();
  useUiStore.setState({ cmdOpen: false, screen: 'projects', projectId: null, sessionByProject: {}, statuses: {}, closeRequest: null });
});

function renderWith(children?: React.ReactNode) {
  const client = new QueryClient();
  client.setQueryData(qk.projects, [{ id: 'p1', name: 'Project', path: '/project' }]);
  client.setQueryData(qk.sessionList, [testSession({ id: 's1', status: 'working' })]);
  const view = (children?: React.ReactNode) => <QueryClientProvider client={client}><CommandDialog />{children}</QueryClientProvider>;
  const { rerender } = render(view(children));
  return (children?: React.ReactNode) => rerender(view(children));
}

describe('keyboard shortcuts', () => {
  it('leaves New Session unassigned when a shortcut from before the update uses its keys', async () => {
    const chord = effectiveShortcut('new-session', {});
    expect(chord).toBe(IS_MAC ? 'Meta+KeyN' : 'Control+KeyN');
    const saved = { 'new-note': chord, sidebar: chord.replace('KeyN', 'Shift+KeyB'), 'removed-action': chord.replace('KeyN', 'Shift+KeyJ') };
    localStorage.setItem(storageKey, JSON.stringify(saved));
    vi.resetModules();
    const updated = await import('@/lib/keyboardShortcuts');
    expect(updated.effectiveShortcut('new-session')).toBe('');
    expect(updated.effectiveShortcut('new-note')).toBe(saved['new-note']);
    expect(updated.effectiveShortcut('sidebar')).toBe(saved.sidebar);

    await saveShortcut('new-note', chord);
    render(<KeyboardShortcutsSection />);
    const row = screen.getByRole('button', { name: 'Change New Thread shortcut' }).closest('li')!;
    expect(row.textContent).toContain('Unassigned');
  });

  it.each([true, false])('has defaults without a conflict, and none that Services of macOS use (on a Mac: %s)', async (mac) => {
    vi.doMock('@/lib/platform', () => ({ IS_MAC: mac }));
    vi.resetModules();
    const { saveShortcut: save, shortcuts } = await import('@/lib/keyboardShortcuts');
    vi.doUnmock('@/lib/platform');
    // Going back to the defaults checks all of them.
    await expect(save()).resolves.toBeUndefined();
    const defaults = shortcuts.map(({ defaultKey }) => defaultKey as string);
    expect(new Set(defaults).size).toBe(defaults.length);
    // Search with Google is older than this rule.
    const services = ['KeyA', 'KeyB', 'KeyF', 'KeyM', 'KeyY'].map((code) => `Meta+Shift+${code}`);
    expect(defaults.filter((key) => services.includes(key))).toEqual([]);
  });

  it('leaves a new shortcut unassigned when the user has given its keys to another one', async () => {
    const chord = effectiveShortcut('new-terminal', {});
    const saved = { theme: chord, sidebar: chord.replace('KeyT', 'Shift+KeyB') };
    localStorage.setItem(storageKey, JSON.stringify(saved));
    vi.resetModules();
    const updated = await import('@/lib/keyboardShortcuts');
    expect(updated.effectiveShortcut('new-terminal')).toBe('');
    expect(updated.effectiveShortcut('theme')).toBe(chord);
    expect(updated.effectiveShortcut('sidebar')).toBe(saved.sidebar);
  });

  it('shows the list of shortcuts, but comments a line in a file', () => {
    renderWith(<><div className="cm-editor"><textarea aria-label="File" /></div><textarea aria-label="Message" /></>);
    screen.getByRole('textbox', { name: 'File' }).focus();
    expect(press('Slash')).toBe(true);
    expect(useUiStore.getState().settingsOpen).toBe(false);
    screen.getByRole('textbox', { name: 'Message' }).focus();
    expect(press('Slash')).toBe(false);
    expect(useUiStore.getState()).toMatchObject({ settingsOpen: true, settingsSection: 'keyboard-shortcuts' });
    act(() => useUiStore.getState().setSettingsOpen(false));
  });

  it('lists the shortcuts in groups, and only those with a match', () => {
    render(<KeyboardShortcutsSection />);
    const groups = () => screen.queryAllByRole('heading').map((heading) => heading.textContent);
    expect(groups()).toEqual(['Threads', 'Files and terminals', 'Window', 'App']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'request' } });
    expect(groups()).toEqual(['Threads']);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('selects the project at positions 1–9 of the bar on every screen, and nothing where there is none', () => {
    const pick = vi.fn();
    const bar = (ids: number[]) => (
      <div data-project-tabs="">
        {ids.map((id) => <button key={id} role="tab" onClick={() => pick(id)}>{id}</button>)}
      </div>
    );
    const order = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const show = renderWith(bar(order));
    act(() => useUiStore.getState().setScreen('pull-requests'));
    for (let index = 1; index <= 9; index++) press(`Digit${index}`);
    expect(pick.mock.calls.flat()).toEqual(order.slice(0, 9));
    pick.mockClear();
    const reordered = [5, 4, 3, 2, 1, 10, 9, 8, 7, 6];
    show(bar(reordered));
    for (let index = 1; index <= 9; index++) press(`Digit${index}`);
    expect(pick.mock.calls.flat()).toEqual(reordered.slice(0, 9));
    show(bar([5]));
    pick.mockClear();
    press('Digit2');
    expect(pick).not.toHaveBeenCalled();
    expect(useUiStore.getState().screen).toBe('pull-requests');
  });

  it('closes the terminal or the tab with the focus, or else the session, and asks as their buttons do', () => {
    useUiStore.setState({ projectId: 'p1', sessionByProject: { p1: 's1' } });
    const [other, tab, part] = [vi.fn(), vi.fn(), vi.fn()];
    renderWith(
      <section data-panel-tabs="" tabIndex={-1} aria-label="Tabs">
        <div><button role="tab" aria-selected={false} /><button data-close-tab="" onClick={other} /></div>
        <div><button role="tab" aria-selected /><button data-close-tab="" onClick={tab} /></div>
        <div data-terminal-pane=""><textarea aria-label="Alone in its tab" /></div>
        <div data-terminal-pane=""><button data-close-tab="" onClick={part} /><textarea aria-label="Part of a tab" /></div>
      </section>,
    );
    const calls = () => [other, tab, part].map(({ mock }) => mock.calls.length);
    screen.getByRole('textbox', { name: 'Alone in its tab' }).focus();
    expect(press('KeyW')).toBe(false);
    press('KeyW', { repeat: true });
    expect(calls()).toEqual([0, 1, 0]);
    screen.getByRole('textbox', { name: 'Part of a tab' }).focus();
    press('KeyW');
    expect(calls()).toEqual([0, 1, 1]);

    screen.getByRole('region', { name: 'Tabs' }).focus();
    press('KeyW');
    expect(calls()).toEqual([0, 2, 1]);
    expect(useUiStore.getState().closeRequest).toBeNull();

    // An open tab does not keep the session from closing when the focus is elsewhere.
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => useUiStore.getState().setScreen('pull-requests'));
    press('KeyW');
    expect(useUiStore.getState().closeRequest).toBeNull();
    act(() => useUiStore.getState().setScreen('projects'));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.dataset.state = 'open';
    document.body.append(dialog);
    try {
      expect(press('KeyW')).toBe(false);
      expect(useUiStore.getState().closeRequest).toBeNull();
    } finally {
      dialog.remove();
    }
    press('KeyW');
    // Its agent works, so the app asks first.
    expect(useUiStore.getState().closeRequest?.id).toBe('s1');
  });

  it('leaves Ctrl to a shell and to Vim on a Mac, but not the keys that the user chose', async () => {
    vi.doMock('@/lib/platform', () => ({ IS_MAC: true }));
    vi.resetModules();
    const mac = await import('@/lib/keyboardShortcuts');
    vi.doUnmock('@/lib/platform');
    await mac.saveShortcut('sidebar', 'Control+Backquote');
    render(
      <>
        <div className="terminal-viewport"><textarea aria-label="Terminal" /></div>
        <div data-vim=""><textarea aria-label="File" /></div>
        <textarea aria-label="Message" />
      </>,
    );
    const match = (name: string, code: string, keys: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { code, ...keys });
      screen.getByRole('textbox', { name }).dispatchEvent(event);
      return mac.matchShortcut(event);
    };
    const ctrl = (name: string) => ['KeyO', 'KeyP', 'KeyN', 'KeyK', 'Backquote'].map((code) => match(name, code, { ctrlKey: true }));
    expect(ctrl('Message')).toEqual(['add-project', 'quick-open', 'new-session', 'palette', 'sidebar']);
    for (const name of ['Terminal', 'File']) {
      expect(ctrl(name)).toEqual([undefined, undefined, undefined, undefined, 'sidebar']);
      expect(match(name, 'KeyP', { metaKey: true })).toBe('quick-open');
      expect(match(name, 'Equal', { metaKey: true, shiftKey: true })).toBe('in');
    }
  });

  it('changes the theme in Settings, where the other shortcuts do nothing', () => {
    useUiStore.setState({ projectId: 'p1', sessionByProject: { p1: 's1' }, theme: 'system' });
    renderWith(<div role="dialog" data-state="open" />);
    press('KeyL', { shiftKey: true });
    expect(useUiStore.getState().theme).not.toBe('system');
    press('KeyN');
    expect(useUiStore.getState().sessionByProject).toEqual({ p1: 's1' });
    useUiStore.setState({ theme: 'system' });
  });

  it('shows the new session chat from any screen, where nothing closes', () => {
    useUiStore.setState({ projectId: 'p1', sessionByProject: { p1: 's1' }, screen: 'pull-requests' });
    renderWith();
    press('KeyN');
    expect(useUiStore.getState()).toMatchObject({ screen: 'projects', sessionByProject: { p1: null } });
    expect(press('KeyW')).toBe(false);
    expect(useUiStore.getState()).toMatchObject({ projectId: 'p1', sessionByProject: { p1: null }, closeRequest: null });
  });

  it('finds in the terminal or the tab with the focus, or else in the conversation, or else in what lies over it', () => {
    const find = Object.fromEntries(['terminal', 'floating', 'tab', 'hidden', 'chat'].map((name) => [name, vi.fn()]));
    const scope = (name: string) => <div data-find-in-view="" ref={(element) => { element?.addEventListener('find-in-view', find[name]); }} />;
    const rest = (
      <>
        <section id="floating-terminal-panel"><button>Floating terminal</button>{scope('floating')}</section>
        <div {...{ inert: '' }} data-slot="chat">{scope('hidden')}</div>
        <section data-panel-tabs="">
          <button>Tab</button>
          {/* A terminal that is connected and not on view. */}
          <div hidden><div data-find-in-view="" /></div>
          {scope('tab')}
          <div data-find-in-view="" data-testid="terminal"><textarea aria-label="Terminal input" /></div>
        </section>
      </>
    );
    const chat = <div key="chat" data-slot="chat">{scope('chat')}</div>;
    const show = renderWith(<>{rest}{chat}</>);
    screen.getByTestId('terminal').addEventListener('find-in-view', find.terminal);
    const found = () => Object.keys(find).filter((name) => {
      const { calls } = find[name].mock;
      return calls.splice(0).length;
    });
    screen.getByRole('textbox', { name: 'Terminal input' }).focus();
    press('KeyF');
    expect(found()).toEqual(['terminal']);
    screen.getByRole('button', { name: 'Floating terminal' }).focus();
    press('KeyF');
    expect(found()).toEqual(['floating']);
    screen.getByRole('button', { name: 'Floating terminal' }).blur();
    press('KeyF');
    expect(found()).toEqual(['chat']);
    screen.getByRole('button', { name: 'Tab' }).focus();
    press('KeyF');
    expect(found()).toEqual(['tab']);
    screen.getByRole('button', { name: 'Tab' }).blur();
    show(rest);
    press('KeyF');
    expect(found()).toEqual(['tab']);
  });

  it('turns Vim keys on and off, which are off from the start', () => {
    render(<KeyboardShortcutsSection />);
    const vimKeys = screen.getByRole('switch', { name: 'Vim keys in the file editor' });
    for (const on of [true, false]) {
      expect(useUiStore.getState().vimMode).toBe(!on);
      fireEvent.click(vimKeys);
      expect(useUiStore.getState().vimMode).toBe(on);
      expect(vimKeys.getAttribute('aria-checked')).toBe(String(on));
      expect(JSON.parse(localStorage.getItem('herdsman-ui')!).state.vimMode).toBe(on);
    }
  });

  it('edits a binding, reports a conflict, and restores the default', async () => {
    render(<KeyboardShortcutsSection />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Close Terminal or Tab, Settle Thread' } });
    fireEvent.click(screen.getByRole('button', { name: 'Change Close Terminal or Tab, Settle Thread shortcut' }));
    const recorder = screen.getByRole('textbox', { name: 'Record shortcut for Close Terminal or Tab, Settle Thread' });
    fireEvent.keyDown(recorder, { ...modifier, code: 'Digit1', key: '1' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Switch to Project 1/);
    fireEvent.keyDown(recorder, { ...modifier, shiftKey: true, code: 'KeyW', key: 'W' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const replacement = IS_MAC ? 'Meta+Shift+KeyW' : 'Control+Shift+KeyW';
    await waitFor(() => expect(effectiveShortcut('close-tab')).toBe(replacement));
    expect(JSON.parse(localStorage.getItem(storageKey)!)['close-tab']).toBe(replacement);
    expect(matchShortcut(new KeyboardEvent('keydown', { ...modifier, code: 'KeyW' }))).toBeUndefined();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset Close Terminal or Tab, Settle Thread shortcut' }));
    await waitFor(() => expect(matchShortcut(new KeyboardEvent('keydown', { ...modifier, code: 'KeyW' }))).toBe('close-tab'));
  });

  it('explains a conflict in the row of the shortcut and links it to the recorder', async () => {
    render(<KeyboardShortcutsSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Change Close Terminal or Tab, Settle Thread shortcut' }));
    const recorder = screen.getByRole('textbox', { name: 'Record shortcut for Close Terminal or Tab, Settle Thread' });
    fireEvent.keyDown(recorder, { ...modifier, code: 'Digit1', key: '1' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Close Terminal or Tab, Settle Thread and Switch to Project 1/);
    expect(alert.closest('li')).toBe(recorder.closest('li'));
    expect(recorder.getAttribute('aria-describedby')).toBe(alert.id);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('explains a refused reset in the row being reset', async () => {
    const closeDefault = effectiveShortcut('close-tab', {});
    await saveShortcut('close-tab', IS_MAC ? 'Meta+Shift+KeyW' : 'Control+Shift+KeyW');
    await saveShortcut('sidebar', closeDefault);
    render(<KeyboardShortcutsSection />);
    const reset = screen.getByRole('button', { name: 'Reset Close Terminal or Tab, Settle Thread shortcut' });
    fireEvent.click(reset);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Close Terminal or Tab, Settle Thread and Toggle Sidebar/);
    expect(alert.closest('li')).toBe(reset.closest('li'));
    expect(effectiveShortcut('close-tab')).not.toBe(closeDefault);
  });

  it('asks before resetting all shortcuts and returns focus to Reset all', async () => {
    const replacement = IS_MAC ? 'Meta+Shift+KeyW' : 'Control+Shift+KeyW';
    await saveShortcut('close-tab', replacement);
    render(<KeyboardShortcutsSection />);
    const resetAll = screen.getByRole('button', { name: 'Reset all' });
    const confirm = () => within(screen.getByRole('alertdialog', { name: 'Reset all shortcuts?' }));

    fireEvent.click(resetAll);
    fireEvent.click(confirm().getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(resetAll));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(effectiveShortcut('close-tab')).toBe(replacement);

    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    try {
      fireEvent.click(resetAll);
      fireEvent.click(confirm().getByRole('button', { name: 'Reset all' }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toBe('Storage unavailable');
      expect(alert.closest('li')).toBeNull();
      expect(effectiveShortcut('close-tab')).toBe(replacement);
    } finally {
      write.mockRestore();
    }

    fireEvent.click(resetAll);
    fireEvent.click(confirm().getByRole('button', { name: 'Reset all' }));
    await waitFor(() => expect(document.activeElement).toBe(resetAll));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(effectiveShortcut('close-tab')).toBe(effectiveShortcut('close-tab', {}));
  });

  it('rehydrates the last saved binding and keeps it on a failed write', async () => {
    const replacement = IS_MAC ? 'Meta+Shift+KeyW' : 'Control+Shift+KeyW';
    await saveShortcut('close-tab', replacement);
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    try {
      await expect(saveShortcut('close-tab')).rejects.toThrow('Storage unavailable');
      expect(effectiveShortcut('close-tab')).toBe(replacement);
      vi.resetModules();
      const reloaded = await import('@/lib/keyboardShortcuts');
      expect(reloaded.effectiveShortcut('close-tab')).toBe(replacement);
    } finally {
      write.mockRestore();
    }
  });
});

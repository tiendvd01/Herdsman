import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ITerminalOptions } from '@xterm/xterm';
import TerminalView from '@/components/terminal/TerminalView';
import TerminalWindow from '@/components/terminal/TerminalWindow';
import { openFindInView } from '@/lib/findInView';
import { useUiStore } from '@/stores/useUiStore';

const checks = vi.hoisted(() => ({
  attach: vi.fn(async (_id: string, _address: string, _rows: number, _cols: number, _onOutput: (buffer: ArrayBuffer) => void) => {}),
  closeWindow: vi.fn(async () => {}),
  onData: vi.fn(),
  keyHandler: vi.fn<(handler: (event: KeyboardEvent) => boolean) => void>(),
  input: vi.fn(async (_id: string, _data: Uint8Array) => {}),
  detach: vi.fn(async () => {}),
  fit: vi.fn(),
  focus: vi.fn(),
  fontData: vi.fn(async () => new ArrayBuffer(4)),
  fontAvailable: vi.fn(() => true),
  dispose: vi.fn(),
  findNext: vi.fn(() => true),
  findPrevious: vi.fn(() => true),
  clearDecorations: vi.fn(),
  instances: [] as ITerminalOptions[],
}));

vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = checks.fit; } }));
vi.mock('@/lib/platform', () => ({ IS_MAC: true }));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ close: checks.closeWindow }),
}));

vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    findNext = checks.findNext;
    findPrevious = checks.findPrevious;
    clearDecorations = checks.clearDecorations;
  },
}));

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    rows = 24;
    cols = 80;
    constructor(public options: ITerminalOptions) {
      checks.instances.push(options);
    }
    loadAddon() {}
    open() {}
    focus = checks.focus;
    attachCustomKeyEventHandler = checks.keyHandler;
    private dataListener?: (data: string) => void;
    input(data: string) { this.dataListener?.(data); }
    onData(listener: (data: string) => void) {
      this.dataListener = listener;
      checks.onData(listener);
      return { dispose() {} };
    }
    onBinary() { return { dispose() {} }; }
    onResize() { return { dispose() {} }; }
    dispose() { checks.dispose(); }
  },
}));

vi.mock('@/lib/fonts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/fonts')>(),
  isFontAvailable: checks.fontAvailable,
}));

vi.mock('@/lib/api', () => ({
  api: {
    folderTerminalAttach: checks.attach,
    floatingTerminalAttach: checks.attach,
    themeFiles: vi.fn(async () => []),
    terminalFontData: checks.fontData,
    folderTerminalDetach: checks.detach,
    folderTerminalResize: vi.fn(async () => {}),
    folderTerminalInput: checks.input,
  },
  errMsg: String,
}));

const folder = { projectId: 'p1', sessionId: 's1', path: '/project' };

it('updates and refits the existing terminal when Code font or size changes without reattaching', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  useUiStore.setState({ codeFont: 'menlo', codeFontSize: null, contentStep: 2 });
  const view = render(<TerminalView folder={folder} address="t1" live />);
  try {
    const viewport = screen.getByLabelText('Terminal');
    expect(viewport.parentElement?.classList.contains('p-2')).toBe(true);
    await waitFor(() => expect(checks.instances[0]?.fontFamily).toContain('Menlo'));
    expect(checks.instances[0].fontSize).toBe(14);
    const initialFits = checks.fit.mock.calls.length;

    act(() => useUiStore.getState().setCodeFont('family:JetBrainsMono Nerd Font'));
    expect(checks.instances[0].fontFamily).toBe("'JetBrainsMono Nerd Font', 'Geist Mono', ui-monospace, monospace");
    expect(checks.fit.mock.calls.length).toBeGreaterThan(initialFits);

    act(() => useUiStore.getState().setCodeFont('menlo'));
    expect(checks.instances[0].fontFamily).toMatch(/^'Menlo'/);
    const fontFits = checks.fit.mock.calls.length;
    act(() => useUiStore.getState().setCodeFontSize(20));
    expect(checks.instances[0].fontSize).toBe(20);
    expect(checks.fit.mock.calls.length).toBeGreaterThan(fontFits);
    act(() => useUiStore.getState().setCodeFontSize(null));
    expect(checks.instances[0].fontSize).toBe(14);
    expect(checks.instances).toHaveLength(1);
    expect(checks.attach).toHaveBeenCalledTimes(1);
    expect(checks.detach).not.toHaveBeenCalled();
    expect(checks.dispose).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

it('focuses a terminal that is shown or asked for again, and keeps its connection for another session of the folder', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  checks.focus.mockClear();
  const view = render(<TerminalView folder={folder} address="t1" live visible={false} />);
  try {
    expect(checks.focus).not.toHaveBeenCalled();
    view.rerender(<TerminalView folder={folder} address="t1" live />);
    expect(checks.focus).toHaveBeenCalledTimes(1);

    const attached = checks.attach.mock.calls.length;
    view.rerender(<TerminalView folder={{ ...folder, sessionId: 's2' }} address="t1" live />);
    expect(checks.attach).toHaveBeenCalledTimes(attached);
    expect(checks.focus).toHaveBeenCalledTimes(1);
    view.rerender(<TerminalView folder={folder} address="t1" live focusRequest={{}} />);
    expect(checks.focus).toHaveBeenCalledTimes(2);
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

it('registers a local font hidden by WebKit and applies it to the rendered terminal', async () => {
  checks.fontAvailable.mockReturnValueOnce(false);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('FontFace', class {
    constructor(public family: string) {}
    async load() { return this; }
  });
  const fonts = { add: vi.fn(), delete: vi.fn() };
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  useUiStore.setState({ codeFont: 'family:0xProto Nerd Font Mono' });
  const view = render(<TerminalView folder={folder} address="t2" live />);
  try {
    await waitFor(() => expect(fonts.add).toHaveBeenCalledTimes(1));
    expect(checks.fontData).toHaveBeenCalledWith('0xProto Nerd Font Mono');
    expect(checks.instances[checks.instances.length - 1]?.fontFamily).toMatch(/^'Herdsman Terminal Font/);
  } finally {
    view.unmount();
    Reflect.deleteProperty(document, 'fonts');
    vi.unstubAllGlobals();
  }
});

it('updates the open terminal when the active theme changes without reconnecting', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const { theme, lightTheme, darkTheme } = useUiStore.getState();
  useUiStore.setState({ theme: 'light', lightTheme: 'minimal', darkTheme: 'dark' });
  const instanceIndex = checks.instances.length;
  const view = render(<TerminalView folder={folder} address="t3" live />);
  try {
    const options = checks.instances[instanceIndex];
    const attachCount = checks.attach.mock.calls.length;
    expect(options?.theme).toMatchObject({
      background: '#fcfcfa', foreground: '#111111', cursor: '#111111', red: '#c4302b', brightBlue: '#3b3bff',
    });

    act(() => useUiStore.getState().setLightTheme('clear-light'));
    expect(options?.theme).toMatchObject({
      background: '#fdfdfc', foreground: '#16181d', cursor: '#16181d', red: '#b3261e', brightBlue: '#1549a0',
    });

    act(() => useUiStore.getState().setTheme('dark'));
    expect(options?.theme).toMatchObject({
      background: '#232635', foreground: '#edf0fc', cursor: '#edf0fc', selectionBackground: '#edf0fc26', red: '#ffa2b2', brightBlue: '#60a5fa',
    });
    expect(checks.instances).toHaveLength(instanceIndex + 1);
    expect(checks.attach).toHaveBeenCalledTimes(attachCount);
  } finally {
    view.unmount();
    act(() => useUiStore.setState({ theme, lightTheme, darkTheme }));
    vi.unstubAllGlobals();
  }
});

it('updates a standalone terminal when the main window saves a new theme', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const { theme, lightTheme, darkTheme } = useUiStore.getState();
  const { name = 'herdsman-ui', version } = useUiStore.persist.getOptions();
  useUiStore.setState({ theme: 'light', lightTheme: 'minimal', darkTheme: 'dark' });
  const view = render(<TerminalWindow address="standalone" />);
  try {
    const options = checks.instances[checks.instances.length - 1];
    const attachCount = checks.attach.mock.calls.length;
    expect(options?.theme?.background).toBe('#fcfcfa');

    act(() => {
      localStorage.setItem(name, JSON.stringify({ state: { theme: 'dark', darkTheme: 'dark' }, version }));
      window.dispatchEvent(new StorageEvent('storage', { key: name }));
    });
    expect(options?.theme?.background).toBe('#232635');
    expect(checks.attach).toHaveBeenCalledTimes(attachCount);
  } finally {
    view.unmount();
    useUiStore.setState({ theme, lightTheme, darkTheme });
    vi.unstubAllGlobals();
  }
});

it('forwards Ctrl+C to the shell and closes the standalone window when the session ends', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  checks.closeWindow.mockClear();
  const view = render(<TerminalWindow address="standalone" />);
  try {
    await act(async () => {});
    await act(async () => { checks.onData.mock.lastCall?.[0]('\x03'); });
    expect(Array.from(checks.input.mock.lastCall?.[1] ?? [])).toEqual([3]);
    expect(checks.closeWindow).not.toHaveBeenCalled();

    act(() => {
      checks.attach.mock.lastCall?.[4](new ArrayBuffer(0));
    });
    expect(checks.closeWindow).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

it('navigates the terminal buffer and clears the selection on Escape', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const view = render(<TerminalView folder={folder} address="t4" live />);
  try {
    act(() => { openFindInView(screen.getByLabelText('Terminal')); });
    const input = screen.getByRole('searchbox', { name: 'Find in terminal' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'cargo' } });
    expect(checks.findNext).toHaveBeenLastCalledWith('cargo', { incremental: true });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(checks.findPrevious).toHaveBeenLastCalledWith('cargo', { incremental: false });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(checks.clearDecorations).toHaveBeenCalled();
    expect(screen.queryByRole('searchbox')).toBeNull();
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

it('forwards the whole OpenKey replacement to Neovim while leaving ordinary keys to xterm', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const view = render(<TerminalView folder={folder} address="nvim" live neovim />);
  try {
    const handler = checks.keyHandler.mock.lastCall?.[0];
    expect(handler).toBeDefined();
    if (!handler) return;
    await act(async () => {});
    const replacement = new KeyboardEvent('keydown', { key: 'ếng Việt', code: 'KeyA', cancelable: true });
    await act(async () => {
      expect(handler(replacement)).toBe(false);
    });
    expect(replacement.defaultPrevented).toBe(true);
    expect(checks.input.mock.lastCall?.[1]).toEqual(new TextEncoder().encode('ếng Việt'));

    for (const init of [
      { key: 'â' }, { key: 'Escape' }, { key: 'p', ctrlKey: true },
      { key: 'ếng', metaKey: true }, { key: 'ếng', isComposing: true },
    ]) {
      expect(handler(new KeyboardEvent('keydown', init))).toBe(true);
    }
  } finally {
    view.unmount();
    vi.unstubAllGlobals();
  }
});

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
  open: vi.fn<(parent: HTMLElement) => void>(),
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
    open(parent: HTMLElement) { checks.open(parent); }
    focus = checks.focus;
    attachCustomKeyEventHandler = checks.keyHandler;
    write() {}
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

it('focuses a terminal that is shown again, and keeps its connection for another session of the folder', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  checks.focus.mockClear();
  const view = render(<TerminalView folder={folder} address="t1" live focused={false} />);
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  try {
    await frame();
    expect(checks.focus).not.toHaveBeenCalled();
    view.rerender(<TerminalView folder={folder} address="t1" live />);
    await frame();
    expect(checks.focus).toHaveBeenCalledTimes(1);

    const attached = checks.attach.mock.calls.length;
    view.rerender(<TerminalView folder={{ ...folder, sessionId: 's2' }} address="t1" live />);
    await frame();
    expect(checks.attach).toHaveBeenCalledTimes(attached);
    expect(checks.focus).toHaveBeenCalledTimes(1);

    // In the side panel it leaves the focus in the message box when its session comes on view.
    const inPanel = (focused: boolean) => (
      <><textarea aria-label="Message" /><div data-panel-tabs="" tabIndex={-1} aria-label="Panel"><TerminalView folder={folder} address="t1" live focused={focused} /></div></>
    );
    for (const [label, count] of [['Message', 1], ['Panel', 2]] as const) {
      view.rerender(inPanel(false));
      screen.getByLabelText(label).focus();
      view.rerender(inPanel(true));
      await frame();
      expect(checks.focus).toHaveBeenCalledTimes(count);
    }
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

    // The next terminal has the font from its first frame, and nothing is loaded again.
    checks.fontAvailable.mockReturnValueOnce(false);
    const loads = checks.fontData.mock.calls.length;
    const next = render(<TerminalView folder={folder} address="t2b" live />);
    expect(screen.getAllByLabelText('Terminal')[1].style.fontFamily).toMatch(/Herdsman Terminal Font/);
    next.unmount();
    expect(checks.fontData).toHaveBeenCalledTimes(loads);
    expect(fonts.delete).not.toHaveBeenCalled();
  } finally {
    checks.fontAvailable.mockReset().mockReturnValue(true);
    view.unmount();
    Reflect.deleteProperty(document, 'fonts');
    vi.unstubAllGlobals();
  }
});

it('updates the open terminal when the active theme changes without reconnecting', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const { theme, lightTheme, darkTheme } = useUiStore.getState();
  useUiStore.setState({ theme: 'light', lightTheme: 'light', darkTheme: 'dark' });
  const instanceIndex = checks.instances.length;
  const view = render(<TerminalView folder={folder} address="t3" live />);
  try {
    const options = checks.instances[instanceIndex];
    const attachCount = checks.attach.mock.calls.length;
    expect(options?.theme).toMatchObject({
      background: '#f9f9fb', foreground: '#1d1d1f', cursor: '#1d1d1f', red: '#b01016', brightBlue: '#0070e0',
    });

    act(() => useUiStore.getState().setLightTheme('sand'));
    expect(options?.theme).toMatchObject({
      background: '#f8f1e4', foreground: '#26221c', cursor: '#26221c', red: '#b01016', brightBlue: '#0070e0',
    });

    act(() => useUiStore.getState().setTheme('dark'));
    expect(options?.theme).toMatchObject({
      background: '#1c1c1e', foreground: '#eeeeef', cursor: '#eeeeef', selectionBackground: '#eeeeef26', red: '#ffa0a2', brightBlue: '#3ba7ff',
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
  useUiStore.setState({ theme: 'light', lightTheme: 'light', darkTheme: 'dark' });
  const view = render(<TerminalWindow address="standalone" />);
  try {
    const options = checks.instances[checks.instances.length - 1];
    const attachCount = checks.attach.mock.calls.length;
    expect(options?.theme?.background).toBe('#f9f9fb');

    act(() => {
      localStorage.setItem(name, JSON.stringify({ state: { theme: 'dark', darkTheme: 'dark' }, version }));
      window.dispatchEvent(new StorageEvent('storage', { key: name }));
    });
    expect(options?.theme?.background).toBe('#1c1c1e');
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

it('opens apart from the styles of the page, with its font and its colors from the start', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  useUiStore.setState({ codeFont: 'menlo', codeFontSize: 13 });
  const view = render(<TerminalView folder={folder} address="t7" live />);
  try {
    const root = screen.getByLabelText('Terminal').shadowRoot!;
    expect(root.querySelector('style')?.textContent).toContain('.xterm-viewport');
    // The size of the terminal comes from its parent.
    expect(checks.open.mock.lastCall?.[0].parentNode).toBe(root);
    const options = checks.instances[checks.instances.length - 1];
    expect(options).toMatchObject({ fontFamily: "'Menlo', 'Geist Mono', ui-monospace, monospace", fontSize: 13 });
    expect(options.theme?.background).toBeTruthy();
  } finally {
    view.unmount();
    useUiStore.setState({ codeFontSize: null });
    vi.unstubAllGlobals();
  }
});

it('answers hc when its first output arrives before the reply to the attach', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  checks.attach.mockReturnValueOnce(new Promise(() => {}));
  const view = render(<TerminalWindow address="standalone" />);
  try {
    checks.input.mockClear();
    checks.attach.mock.lastCall?.[4](new TextEncoder().encode('\x1b[c').buffer as ArrayBuffer);
    await act(async () => { checks.onData.mock.lastCall?.[0]('\x1b[?1;2c'); });
    expect(new TextDecoder().decode(checks.input.mock.lastCall?.[1])).toBe('\x1b[?1;2c');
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

it('opens a link of the terminal on Cmd+click only, and says so while the mouse is over it', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const view = render(<TerminalView folder={folder} address="t5" live />);
  try {
    const { activate, hover, leave } = checks.instances[checks.instances.length - 1].linkHandler!;
    const url = 'http://localhost:3000/';
    const range = { start: { x: 1, y: 1 }, end: { x: 22, y: 1 } };
    hover?.(new MouseEvent('mousemove'), url, range);
    expect(screen.getByLabelText('Terminal').title).toBe('⌘-click to open the link');
    leave?.(new MouseEvent('mousemove'), url, range);
    expect(screen.getByLabelText('Terminal').title).toBe('');

    activate(new MouseEvent('mouseup'), url, range);
    expect(open).not.toHaveBeenCalled();
    activate(new MouseEvent('mouseup', { metaKey: true }), url, range);
    expect(open).toHaveBeenCalledExactlyOnceWith(url, '_blank', 'noreferrer');
  } finally {
    view.unmount();
    open.mockRestore();
    vi.unstubAllGlobals();
  }
});

import { useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { openWeb } from '@/components/conversation/WebLink';
import { FindBar } from '@/components/ui/find-bar';
import { useFindInView } from '@/lib/findInView';
import '@xterm/xterm/css/xterm.css';
import { api, errMsg } from '@/lib/api';
import type { Folder } from '@/lib/types';
import { fontOption, fontStack, isFontAvailable } from '@/lib/fonts';
import { useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { IS_MAC } from '@/lib/platform';
import { useThemeColors } from '@/lib/theme';
import { CODE_FONT_SIZE } from '@/lib/uiZoom';
import { withAlpha } from '@/theme/color';
import { useUiStore } from '@/stores/useUiStore';
import { Button } from '@/components/ui/button';

let nextFontAlias = 0;

export default function TerminalView({ folder, address, live, focused = true, onCloseWindow }: {
  /** undefined for a floating terminal, which belongs to no folder. */
  folder?: Folder;
  address: string;
  live: boolean;
  /** Takes the focus once this is true. */
  focused?: boolean;
  onCloseWindow?: () => Promise<void>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const renderer = useRef<{ terminal: Terminal; fit: FitAddon; search: SearchAddon }>();
  const theme = useThemeColors();
  const reducedMotion = useReduceInterfaceMotion();
  const codeFont = useUiStore((s) => s.codeFont);
  const codeFontSize = useUiStore((s) => s.codeFontSize);
  const contentStep = useUiStore((s) => s.contentStep);
  const fontSize = codeFontSize ?? CODE_FONT_SIZE.base + contentStep;
  const selected = fontOption('code', codeFont);
  const localFamily = selected.bundled ? null : selected.family;
  const [loadedFont, setLoadedFont] = useState<{ family: string; alias: string }>();
  const fallback = fontStack('code', codeFont);
  const fontFamily = loadedFont && loadedFont.family === localFamily
    ? `'${loadedFont.alias}', ${fallback}`
    : fallback;
  const [attempt, retry] = useState(0);
  const [error, setError] = useState('');

  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);
  const findScope = useFindInView<HTMLDivElement>(() => {
    setFinding(true);
    findInput.current?.focus();
    findInput.current?.select();
  });

  function find(value: string, direction: number, incremental = false) {
    const search = renderer.current?.search;
    if (!search || !value) {
      search?.clearDecorations();
      setFound(false);
      return;
    }
    setFound(direction < 0 ? search.findPrevious(value, { incremental }) : search.findNext(value, { incremental }));
  }

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    setError('');
    let disposed = false;
    const id = crypto.randomUUID();
    const encoder = new TextEncoder();
    const style = getComputedStyle(element);
    // A plain click stays with the selection and with the program in the terminal.
    const links = {
      activate: (event: MouseEvent, url: string) => { if (IS_MAC ? event.metaKey : event.ctrlKey) openWeb(url); },
      hover: () => { element.title = `${IS_MAC ? '⌘' : 'Ctrl'}-click to open the link`; },
      leave: () => { element.title = ''; },
    };
    const terminal = new Terminal({
      fontFamily: style.fontFamily,
      fontSize: Number.parseFloat(style.fontSize),
      scrollback: 1000,
      cursorBlink: !reducedMotion,
      macOptionClickForcesSelection: true,
      linkHandler: links,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    try {
      terminal.loadAddon(fit);
      terminal.loadAddon(search);
      // shortcut: hc replays a wrapped line as separate ones, so after a reattach a long address ends with its row; join full rows if that gets in the way
      terminal.loadAddon(new WebLinksAddon(links.activate, links));
      terminal.open(element);
      terminal.textarea?.setAttribute('spellcheck', 'false');
    } catch (error) {
      terminal.dispose();
      throw error;
    }
    renderer.current = { terminal, fit, search };
    if (!element.closest('[hidden]')) fit.fit();

    let connected = false;
    let inputQueue = Promise.resolve();
    const report = (failure: unknown) => { if (!disposed) setError(errMsg(failure)); };
    const sendInput = (data: Uint8Array) => {
      if (!connected) return;
      inputQueue = inputQueue.then(async () => {
        if (!disposed) await api.folderTerminalInput(id, data);
      }).catch(report);
    };
    const input = terminal.onData((data) => sendInput(encoder.encode(data)));
    const binary = terminal.onBinary((data) => sendInput(Uint8Array.from(data, (byte) => byte.charCodeAt(0))));
    const resize = terminal.onResize(({ rows, cols }) => {
      if (connected) void api.folderTerminalResize(id, rows, cols).catch(report);
    });
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width && entry.contentRect.height) fit.fit();
    });
    observer.observe(element);

    const onOutput = (buffer: ArrayBuffer) => {
      if (disposed) return;
      if (buffer.byteLength) terminal.write(new Uint8Array(buffer));
      else {
        connected = false;
        terminal.options.disableStdin = true;
        if (onCloseWindow) void onCloseWindow().catch(report);
        else setError('Terminal disconnected.');
      }
    };
    const attachment = (folder
      ? api.folderTerminalAttach(id, folder, address, terminal.rows, terminal.cols, onOutput)
      : api.floatingTerminalAttach(id, address, terminal.rows, terminal.cols, onOutput)
    ).then(() => {
      if (disposed) return;
      connected = !terminal.options.disableStdin;
      if (connected) return api.folderTerminalResize(id, terminal.rows, terminal.cols);
    }).catch(report);

    return () => {
      disposed = true;
      renderer.current = undefined;
      observer.disconnect();
      input.dispose();
      binary.dispose();
      resize.dispose();
      terminal.dispose();
      void attachment.then(() => api.folderTerminalDetach(id)).catch(() => {});
    };
    // The path, because another session of the same folder shows the same terminal.
  }, [folder?.path, address, attempt, onCloseWindow]);

  useEffect(() => {
    if (!focused) return;
    // A press on its tab gives the focus to the tab after this.
    const frame = requestAnimationFrame(() => {
      // The side panel has the focus when the user opens something there, not when a session comes on view.
      const panel = container.current?.closest('[data-panel-tabs]');
      if (panel && !panel.contains(document.activeElement)) return;
      if (finding) {
        find(query, 1, true);
        findInput.current?.focus();
      } else {
        renderer.current?.terminal.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, folder?.path, address, attempt]);

  useEffect(() => {
    const view = renderer.current;
    if (!view) return;
    const { colors, ansi } = theme;
    const [
      black, red, green, yellow, blue, magenta, cyan, white,
      brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
    ] = ansi ?? [];
    const terminalTheme: ITheme = {
      background: colors.background,
      foreground: colors.foreground,
      cursor: colors.foreground,
      cursorAccent: colors.background,
      selectionBackground: withAlpha(colors.foreground, 0.15),
      black: black ?? colors.background,
      red: red ?? colors.error,
      green: green ?? colors.done,
      yellow: yellow ?? colors.blocked,
      blue: blue ?? colors.working,
      magenta: magenta ?? colors.git_graph_purple,
      cyan: cyan ?? colors.git_graph_blue,
      white: white ?? colors.foreground,
      brightBlack: brightBlack ?? colors.muted_foreground,
      brightRed: brightRed ?? colors.git_graph_red,
      brightGreen: brightGreen ?? colors.git_graph_green,
      brightYellow: brightYellow ?? colors.git_graph_orange,
      brightBlue: brightBlue ?? colors.git_graph_blue,
      brightMagenta: brightMagenta ?? colors.git_graph_purple,
      brightCyan: brightCyan ?? colors.working,
      brightWhite: brightWhite ?? colors.foreground,
    };
    view.terminal.options.theme = terminalTheme;
  }, [theme, folder?.path, address, attempt]);

  useEffect(() => {
    if (!localFamily || typeof FontFace === 'undefined' || isFontAvailable(localFamily)) return;
    let disposed = false;
    let loaded: FontFace | undefined;
    const alias = `Herdsman Terminal Font ${++nextFontAlias}`;
    void api.terminalFontData(localFamily)
      .then((bytes) => new FontFace(alias, bytes).load())
      .then((face) => {
        if (disposed) return;
        loaded = face;
        document.fonts.add(face);
        setLoadedFont({ family: localFamily, alias });
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (loaded) document.fonts.delete(loaded);
      setLoadedFont(undefined);
    };
  }, [localFamily]);

  useEffect(() => {
    const view = renderer.current;
    if (!view) return;
    const { options } = view.terminal;
    if (options.fontFamily === fontFamily && options.fontSize === fontSize) return;
    options.fontFamily = fontFamily;
    options.fontSize = fontSize;
    if (!container.current?.closest('[hidden]')) view.fit.fit();
  }, [fontFamily, fontSize]);

  return (
    <div ref={findScope} data-find-in-view="" className="relative flex min-h-0 flex-1 flex-col text-foreground">
      {finding && (
        <FindBar input={findInput} label="Find in terminal" query={query}
          status={query && !found ? 'No matches' : ''} canNavigate={!!query}
          onChange={(value) => { setQuery(value); find(value, 1, true); }}
          onMove={(direction) => find(query, direction)}
          onClose={() => {
            renderer.current?.search.clearDecorations();
            setFinding(false);
            setQuery('');
            setFound(false);
            renderer.current?.terminal.focus();
          }} />
      )}
      <div className="flex min-h-0 flex-1 flex-col p-2">
        <div ref={container} aria-label="Terminal" style={{ fontFamily, fontSize }}
          className="terminal-viewport min-h-0 flex-1 overflow-hidden font-mono" />
      </div>
      {!live || error ? (
        <div role="status" className="flex shrink-0 items-center gap-2 px-3 py-2 text-sm">
          {live ? error : 'Terminal ended.'}
          {live ? <Button size="xs" variant="outline" onClick={() => retry((value) => value + 1)}>Reconnect</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

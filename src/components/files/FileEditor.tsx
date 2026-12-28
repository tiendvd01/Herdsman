import { usePathLabel } from '@/lib/homePath';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { defaultKeymap, history, historyField, historyKeymap } from '@codemirror/commands';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { useFindInView } from '@/lib/findInView';
import { renderedMatches, reveal } from '@/lib/renderedFind';
import { FindBar } from '@/components/ui/find-bar';
import { syntaxHighlighting } from '@codemirror/language';
import { codeHighlightStyle, languageForFile } from '@/lib/highlightCode';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
import { AlertCircle, Download, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription } from '@/components/ui/empty';
import { Markdown } from '@/components/conversation/Markdown';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import type { FolderRef } from '@/lib/types';
import { refreshSaved } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { isDirty, usePanelStore, type FileTab } from '@/stores/usePanelStore';
import { useUiStore } from '@/stores/useUiStore';
import { useQueryClient } from '@tanstack/react-query';
import { editorHover } from './editorHover';
import { FilePath } from './FilePath';
import { filePanelHeader } from './fileRows';
import { vimMode, type FileCommands } from './vimMode';
import { t } from '@/lib/i18n';

function focusFileSearch(view: EditorView) {
  openSearchPanel(view);
  view.dom.querySelector<HTMLInputElement>('.cm-search input[name="search"]')?.focus();
}

/** Changes only what differs, so that the reader keeps their place. */
function showText(view: EditorView, text: string) {
  if (view.state.sliceDoc() === text) return;
  const next = view.state.toText(text);
  const [before, after] = [view.state.doc.toString(), next.toString()];
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before[from] === after[from]) from++;
  let end = 0;
  while (end < most - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  view.dispatch({
    changes: { from, to: before.length - end, insert: next.slice(from, after.length - end) },
    annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
  });
}

/** With the selection and the undo history. */
const SAVED = { history: historyField };
const REFRESH_MS = 5000;

/**
 * The file on view in the side panel. `folder` is the one of the view, also when the file is outside of it.
 * Its parts are in the grid of the panel: the header over both columns, and the text in the first one.
 */
export function FileEditor({ view, file, folder, controls }: { view: string; file: FileTab; folder: FolderRef | null; controls: ReactNode }) {
  const pathLabel = usePathLabel();
  const [downloading, setDownloading] = useState(false);
  const [hoverStatus, setHoverStatus] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const qc = useQueryClient();
  const vim = useUiStore((s) => s.vimMode);
  const commands = useRef<FileCommands>(null!);
  commands.current = {
    save: async () => {
      try {
        await usePanelStore.getState().save(view, file.id);
        refreshSaved(qc, file);
        return true;
      } catch (error) {
        toast(errMsg(error), 'error');
        return false;
      }
    },
    close: (discard) => {
      const { edit, close } = usePanelStore.getState();
      if (discard && file.document) edit(view, file.id, file.document.text);
      close(view, file.id);
    },
  };
  const ready = !!file.document;
  const writable = !!file.document?.writable;
  const canPreview = ready && /\.(md|markdown)$/i.test(file.path);
  const showingPreview = canPreview && !!file.preview;
  const previewContent = useRef<HTMLDivElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [matches, setMatches] = useState<Range[]>([]);
  const [matchIndex, setMatchIndex] = useState(0);
  const findScope = useFindInView<HTMLElement>(() => {
    if (showingPreview) {
      setQuery((current) => current ?? '');
      findInput.current?.focus();
      findInput.current?.select();
    } else if (editor.current) {
      focusFileSearch(editor.current);
    }
  });
  const text = file.draft ?? file.document?.text ?? '';
  const needle = query?.trim();

  useLayoutEffect(() => {
    const viewport = previewContent.current;
    setMatches(viewport && text && needle ? renderedMatches(viewport, needle) : []);
    setMatchIndex(0);
  }, [showingPreview, text, needle]);

  const activeMatch = matches[matchIndex];
  useLayoutEffect(() => {
    const viewport = previewContent.current;
    if (!viewport || query === null || !activeMatch || !viewport.contains(activeMatch.startContainer)) return;
    reveal(activeMatch);
    const bounds = activeMatch.getBoundingClientRect?.();
    const frame = viewport.getBoundingClientRect();
    if (bounds?.height && (bounds.top < frame.top || bounds.bottom > frame.bottom)) {
      viewport.scrollTop += bounds.top - frame.top - viewport.clientHeight / 2;
    }
    if (typeof Highlight === 'undefined' || !CSS.highlights) return;
    const name = 'markdown-find';
    const highlight = CSS.highlights.get(name) ?? new Highlight();
    highlight.add(activeMatch);
    CSS.highlights.set(name, highlight);
    return () => { highlight.delete(activeMatch); };
  }, [activeMatch, query, showingPreview]);

  const diskText = file.document?.text ?? '';
  // The place in the file, for when its tab comes on view again. A layout effect ends while the editor is still on the page.
  useLayoutEffect(() => {
    if (previewContent.current && file.place?.preview) previewContent.current.scrollTop = file.place.preview;
    return () => {
      if (editor.current) usePanelStore.getState().setPlace(view, file.id, {
        editor: editor.current.state.toJSON(SAVED), scroll: editor.current.scrollSnapshot(), preview: previewContent.current?.scrollTop,
      });
    };
  }, [view, file.id]);

  const lineEnding = diskText.includes('\r\n') && !diskText.replaceAll('\r\n', '').includes('\n') ? '\r\n' : '\n';

  async function download() {
    setDownloading(true);
    try {
      // An absolute path needs no folder.
      await api.projectMarkdownDownload(file.folder ?? { projectId: '' }, file.path, text);
    } catch (error) {
      toast(errMsg(error), 'error');
    } finally {
      setDownloading(false);
    }
  }

  // An agent can change the file while it is on view beside the conversation.
  useEffect(() => {
    const refresh = () => void usePanelStore.getState().refresh(view, file.id);
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [view, file.id]);

  useEffect(() => {
    if (!host.current || !ready) return;
    const hover = folder && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(file.path)
      ? editorHover(folder, file.path, text, setHoverStatus)
      : undefined;
    const language = new Compartment();
    const config = {
      extensions: [
        vim ? vimMode(commands) : [],
        EditorState.lineSeparator.of(lineEnding),
        EditorState.readOnly.of(!writable),
        // Vim moves in a file that cannot be changed, for which it needs the focus.
        EditorView.editable.of(writable || vim),
        EditorView.contentAttributes.of({ 'aria-label': t('File contents'), spellcheck: 'false' }),
        // The description of a skill is one long line, and so is each paragraph of a memory.
        file.skill || file.memory ? EditorView.lineWrapping : [],
        lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(),
        search({ top: true }), history(), language.of([]), syntaxHighlighting(codeHighlightStyle), hover?.extensions ?? [],
        keymap.of([{ key: 'Mod-s', run: () => { if (writable) void commands.current.save(); return true; } }, ...searchKeymap.filter(({ key }) => !key?.includes('Mod-g')), ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(Transaction.remote))) {
            usePanelStore.getState().edit(view, file.id, update.state.sliceDoc());
          }
        }),
        // The panel shows through the gutters, so the code has to end at them instead of scrolling below them.
        EditorView.domEventObservers({
          scroll: (_, { scrollDOM }) => scrollDOM.style.setProperty('--under-gutters', `${scrollDOM.scrollLeft}px`),
        }),
        EditorView.theme({
          '&': { height: '100%', color: 'var(--foreground)' },
          '.cm-scroller': { fontFamily: 'var(--font-mono)', fontSize: 'var(--code-content-size)', overflow: 'auto' },
          '.cm-gutters': { color: 'var(--muted-foreground)', background: 'none', border: '0' },
          '.cm-activeLine, .cm-activeLineGutter': { background: 'var(--muted)' },
          '.cm-content': { padding: '8px 0', caretColor: 'var(--foreground)', clipPath: 'inset(0 0 0 var(--under-gutters, 0px))' },
          '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px' },
          '.cm-line': { padding: '0 12px 0 6px' },
          '.cm-panels': { background: 'none', color: 'var(--foreground)' },
          '.cm-panels-top': { borderBottomColor: 'var(--border)' },
          '.cm-panel.cm-search': { padding: '4px 8px 8px' },
          '.cm-panel.cm-search label': { fontSize: 'var(--text-xs)' },
          '.cm-panel.cm-search [name=close]': { top: '6px', right: '12px', fontSize: 'var(--text-lg)' },
          '.cm-panel.cm-search .cm-button, .cm-panel.cm-search .cm-textfield': {
            padding: '4px 10px', fontSize: 'var(--text-xs)', color: 'var(--foreground)', background: 'var(--surface)', border: '0', borderRadius: 'var(--radius)',
          },
          '.cm-panel.cm-search .cm-button': { borderRadius: '9999px' },
          '.cm-panel.cm-search .cm-textfield::placeholder': { color: 'var(--muted-foreground)' },
          '.cm-panel.cm-search .cm-button:hover': { background: 'var(--secondary)' },
          '.cm-panel.cm-search input[type=checkbox]': { accentColor: 'var(--primary)', verticalAlign: 'middle' },
          '.cm-searchMatch': { background: 'var(--selected)', borderRadius: '3px' },
          '.cm-searchMatch-selected': { background: 'var(--primary)' },
          '.cm-searchMatch-selected, .cm-searchMatch-selected *': { color: 'var(--primary-foreground)' },
          '.cm-tooltip': { border: '0', background: 'none' },
          // CodeMirror limits the height of this box, and the card in it follows.
          '.cm-tooltip-hover': { display: 'flex', flexDirection: 'column' },
          '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
          '&.cm-focused': { outline: 'none' },
        }),
      ],
    };
    const editorView = new EditorView({
      parent: host.current,
      state: file.place ? EditorState.fromJSON(file.place.editor, config, SAVED) : EditorState.create({ ...config, doc: text }),
      scrollTo: file.place?.scroll,
    });
    editor.current = editorView;
    // The file can have changed since the user left it.
    showText(editorView, text);
    let disposed = false;
    void languageForFile(file.path).then((support) => {
      if (!disposed) editorView.dispatch({ effects: language.reconfigure(support ?? []) });
    }).catch(() => {});
    return () => {
      disposed = true;
      hover?.dispose();
      editor.current = null;
      editorView.destroy();
    };
  }, [view, file.id, file.path, folder?.projectId, folder?.sessionId, lineEnding, ready, writable, vim]);

  useEffect(() => {
    if (editor.current) showText(editor.current, text);
  }, [text]);

  useEffect(() => {
    const editorView = editor.current;
    if (!editorView || !file.position) return;
    const line = editorView.state.doc.line(Math.min(file.position.line, editorView.state.doc.lines));
    const anchor = Math.min(line.to, line.from + (file.position.column ?? 1) - 1);
    editorView.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
  }, [file.id, file.position, ready, writable]);

  return (
    <section ref={findScope} data-find-in-view={ready ? '' : undefined} className="col-span-2 row-span-2 grid min-h-0 min-w-0 grid-cols-subgrid grid-rows-subgrid">
      <header className={cn(filePanelHeader, 'col-span-2 pl-4')}>
        <FilePath path={pathLabel(file.path)} className="flex-1" />
        {hoverStatus && <Badge variant="outline" role="status" title={hoverStatus}>
          {hoverStatus === t('Starting type hover…') ? hoverStatus : t('Type hover unavailable')}
        </Badge>}
        {ready && !writable ? <Badge variant="outline">{t('Read-only')}</Badge> : null}
        {canPreview ? (
          <Button size="xs" variant="outline" onClick={() => {
            setQuery(null);
            usePanelStore.getState().setPreview(view, file.id, !file.preview);
          }}>
            {showingPreview ? t('Source') : t('Preview')}
          </Button>
        ) : null}
        {showingPreview ? (
          <Button size="xs" variant="outline" disabled={downloading} onClick={() => void download()}>
            {downloading ? <Spinner label={t('Downloading')} /> : <Download data-icon="inline-start" />}
            {t('Download')}
          </Button>
        ) : null}
        {writable ? (
          <Button size="xs" variant="outline" disabled={!isDirty(file) || file.saving} onClick={() => void commands.current.save()}>
            {file.saving ? <Spinner label={t('Saving')} /> : <Save data-icon="inline-start" />}
            {file.saving ? t('Saving…') : t('Save')}
          </Button>
        ) : null}
        {controls}
      </header>
      <div className="flex min-h-0 min-w-0 flex-col">
      {file.loadError ? <div className="p-3"><Alert variant="destructive"><AlertCircle /><AlertDescription>{file.loadError}</AlertDescription></Alert></div> : null}
      {!ready && !file.loadError ? <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Spinner label={t('Loading')} className="text-muted-foreground" />{t('Loading file…')}</p> : null}
      {/* The panels of CodeMirror would otherwise lie over a dialog. */}
      <div ref={host} data-vim={vim ? '' : undefined} hidden={showingPreview} className="isolate min-h-0 flex-1" />
      {showingPreview && query !== null ? (
        <FindBar input={findInput} label={t('Find in preview')} query={query}
          status={matches.length ? t('{index} of {count}', { index: matchIndex + 1, count: matches.length }) : needle ? t('No matches') : ''}
          canNavigate={matches.length > 0} onChange={setQuery}
          onMove={(direction) => setMatchIndex((index) => (index + direction + matches.length) % matches.length)}
          onClose={() => {
            setQuery(null);
            previewContent.current?.focus();
          }} />
      ) : null}
      {showingPreview ? (
        <div ref={previewContent} className="min-h-0 flex-1 overflow-auto p-4" role="region" aria-label={t('Markdown preview')} tabIndex={0}>
          {text ? <Markdown text={text} /> : <Empty><EmptyDescription>{t('This file is empty.')}</EmptyDescription></Empty>}
        </div>
      ) : null}
      </div>
    </section>
  );
}

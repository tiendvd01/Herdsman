// The keys of Vim for the editor of a file.
import { EditorState, Facet, Prec, Transaction } from '@codemirror/state';
import { drawSelection, EditorView, keymap, ViewPlugin } from '@codemirror/view';
import { getCM, Vim, vim } from '@replit/codemirror-vim';
import { api } from '@/lib/api';

/** What saving and closing do in one editor. */
export interface FileCommands {
  /** False when the file could not be saved. */
  save: () => Promise<boolean>;
  close: (discard?: boolean) => void;
}

/** The package has the same commands and mappings for all editors, so each editor brings its own functions for them. */
const fileCommands = Facet.define<{ current: FileCommands }, { current: FileCommands }>({ combine: ([commands]) => commands });

function command(name: string, prefix: string, run: (commands: FileCommands, forced: boolean) => void) {
  // It is missing without an argument, although the types of the package say otherwise.
  Vim.defineEx(name, prefix, (cm, { argString }) => run(cm.cm6.state.facet(fileCommands).current, argString?.trim() === '!'));
}
const saveAndClose = async ({ save, close }: FileCommands) => { if (await save()) close(); };
command('write', 'w', ({ save }) => void save());
command('quit', 'q', ({ close }, forced) => close(forced));
command('wq', 'wq', saveAndClose);
command('xit', 'x', saveAndClose);
Vim.map('jk', '<Esc>', 'insert');

// What goes into no register by name is on the clipboard too, as with "unnamedplus".
const registers = Vim.getRegisterController();
const { pushText } = registers;
registers.pushText = (register, operator, text, ...rest) => {
  pushText.call(registers, register, operator, text, ...rest);
  if (!register && text) void navigator.clipboard?.writeText(text).catch(() => {});
};

const inserts = (view: EditorView) => !!getCM(view)?.state.vim?.insertMode;

/** Only in insert mode a key is text, which a program such as OpenKey may compose. */
const plainKeys = ViewPlugin.fromClass(class {
  on = false;
  constructor(readonly view: EditorView) {
    getCM(view)!.on('vim-mode-change', () => this.sync());
  }
  sync() {
    this.set(this.view.hasFocus && !inserts(this.view));
  }
  destroy() {
    this.set(false);
  }
  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    void api.secureInput(on).catch(() => {});
  }
}, {
  // The editor itself notices the loss of the focus late, or not at all after its context menu.
  eventHandlers: {
    focus() { this.sync(); },
    blur() { this.set(false); },
  },
});

/** What the user writes in insert mode is one step for "u", with the change of the command that led there. */
function undoByCommand() {
  let inserting = () => false;
  let changed = false;
  return [
    ViewPlugin.define((view) => {
      inserting = () => inserts(view);
      const begin = () => { if (!inserting()) changed = false; };
      // Vim calls a command done before it runs it.
      getCM(view)!.on('vim-command-done', begin);
      getCM(view)!.on('vim-mode-change', begin);
      return {
        update({ transactions }) {
          if (transactions.some((tr) => tr.docChanged && tr.annotation(Transaction.addToHistory) !== false)) changed = true;
        },
      };
    }),
    EditorState.transactionFilter.of((tr) => changed && inserting() && (tr.isUserEvent('input') || tr.isUserEvent('delete')) ? {
      changes: tr.changes, selection: tr.selection, effects: tr.effects, scrollIntoView: tr.scrollIntoView,
      // CodeMirror always adds such a change to the one before it.
      annotations: Transaction.userEvent.of('input.type.compose'),
    } : tr),
  ];
}

/** These lines are selected up to their ends, where the view would go and hide how they start. */
const keepsLineStart = EditorView.scrollHandler.of((view, { head }) => {
  if (!getCM(view)?.state.vim?.visualLine) return false;
  const { scrollDOM, documentPadding } = view;
  const { top, bottom } = view.lineBlockAt(head);
  if (top < scrollDOM.scrollTop) scrollDOM.scrollTop = top;
  else if (bottom + documentPadding.top > scrollDOM.scrollTop + scrollDOM.clientHeight) {
    scrollDOM.scrollTop = bottom + documentPadding.top + documentPadding.bottom - scrollDOM.clientHeight;
  }
  return true;
});

const theme = EditorView.theme({
  '.cm-selectionBackground': { background: 'color-mix(in srgb, var(--foreground) 15%, transparent) !important' },
  // The selection is behind the text, and the line of the cursor must not cover it.
  '.cm-vimMode .cm-activeLine': { background: 'color-mix(in srgb, var(--muted) 50%, transparent)' },
  '.cm-fat-cursor': { background: 'var(--primary) !important', color: 'var(--primary-foreground) !important' },
  '&:not(.cm-focused) .cm-fat-cursor': { background: 'none !important', outlineColor: 'var(--primary) !important' },
  '.cm-panels-bottom': { borderTopColor: 'var(--border)' },
  '.cm-vim-panel': { padding: '4px 12px', color: 'var(--muted-foreground)', fontFamily: 'var(--font-mono)', fontSize: 'var(--code-content-size)' },
  '.cm-vim-panel input': { color: 'var(--foreground)', font: 'inherit' },
});

/** Comes before all other keys of the editor. */
export const vimMode = (commands: { current: FileCommands }) => [
  vim({ status: true }), drawSelection({ cursorBlinkRate: 0 }), fileCommands.of(commands), plainKeys, undoByCommand(), keepsLineStart, theme,
  // macOS edits text with these, and Vim leaves them free.
  Prec.high(keymap.of(['h', 'k', 't'].map((key) => ({ key: `Ctrl-${key}`, run: (view) => !inserts(view) })))),
];

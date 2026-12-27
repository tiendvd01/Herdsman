// The text field of the message box. It holds Markdown and shows its format while the user types, with the name of each image at its place.
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react';
import { history, historyKeymap, isolateHistory, standardKeymap } from '@codemirror/commands';
import { insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState, Facet, type Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, placeholder as hint, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { codeHighlightStyle } from '@/lib/highlightCode';
import { findImageMarks, IMAGE_NAME } from '@/lib/imageMarks';
import { cn } from '@/lib/utils';

export interface PlacedImage {
  /** What stands for it in the text, where its name shows. A file has none. */
  mark?: string;
  name: string;
}

const placedImages = Facet.define<readonly PlacedImage[], readonly PlacedImage[]>({ combine: ([images = []]) => images });

class ImageName extends WidgetType {
  constructor(readonly name: string) { super(); }
  eq({ name }: ImageName) { return name === this.name; }
  toDOM() {
    const dom = document.createElement('span');
    dom.className = IMAGE_NAME;
    dom.textContent = this.name;
    return dom;
  }
}

const TEXT: Record<string, Decoration> = Object.fromEntries(Object.entries({
  StrongEmphasis: 'font-bold',
  Emphasis: 'italic',
  Strikethrough: 'line-through',
  InlineCode: 'rounded-xs bg-code px-0.5 font-mono text-content-code',
  Link: 'underline underline-offset-2',
  ListMark: 'text-muted-foreground',
}).map(([name, className]) => [name, Decoration.mark({ class: className })]));

const LINES: Record<string, Decoration> = Object.fromEntries(Object.entries({
  ATXHeading1: 'text-[1.35em] font-bold',
  ATXHeading2: 'text-[1.2em] font-bold',
  ATXHeading3: 'text-[1.05em] font-bold',
  ATXHeading4: 'font-bold',
  ATXHeading5: 'font-bold',
  ATXHeading6: 'font-bold',
  FencedCode: 'bg-code font-mono text-content-code',
  Blockquote: 'border-l-2 border-edge text-muted-foreground',
}).map(([name, className]) => [name, Decoration.line({ class: className })]));

/** The signs of the format. They show only while the caret is at what they format. */
const SIGNS = new Set(['HeaderMark', 'EmphasisMark', 'StrikethroughMark', 'CodeMark', 'QuoteMark', 'LinkMark', 'URL', 'LinkTitle']);
const hidden = Decoration.replace({});

function format(view: EditorView): DecorationSet {
  const { state } = view;
  const found: Range<Decoration>[] = [];
  const atCaret = (from: number, to: number) => view.hasFocus && state.selection.ranges.some((range) => range.from <= to && range.to >= from);
  for (const visible of view.visibleRanges) {
    syntaxTree(state).iterate({ ...visible, enter({ name, from, to, node }) {
      if (from === to) return;
      if (LINES[name]) {
        for (let at = Math.max(from, visible.from); at <= Math.min(to, visible.to); at = state.doc.lineAt(at).to + 1) {
          found.push(LINES[name].range(state.doc.lineAt(at).from));
        }
      }
      // `[x]` alone is no link for the reader.
      if (TEXT[name] && !(name === 'Link' && !node.getChild('URL'))) found.push(TEXT[name].range(from, to));
      const { parent } = node;
      if (!SIGNS.has(name) || !parent || parent.name === 'FencedCode' || (/^(LinkMark|URL|LinkTitle)$/.test(name) && !(parent.name === 'Link' && parent.getChild('URL')))) return;
      const line = state.doc.lineAt(from);
      const block = name === 'HeaderMark' || name === 'QuoteMark';
      if (block ? atCaret(line.from, line.to) : atCaret(parent.from, parent.to)) return;
      // The space after the sign belongs to it.
      found.push(hidden.range(from, block && state.sliceDoc(to, to + 1) === ' ' ? to + 1 : to));
    } });
  }
  return Decoration.set(found, true);
}

const formatted = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = format(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.focusChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = format(update.view);
    }
  }
}, { decorations: ({ decorations }) => decorations });

function images(view: EditorView) {
  const placed = view.state.facet(placedImages);
  return Decoration.set(findImageMarks(view.state.sliceDoc()).flatMap(({ mark, from }) => {
    const image = placed.find((image) => image.mark === mark);
    return image ? [Decoration.replace({ widget: new ImageName(image.name) }).range(from, from + mark.length)] : [];
  }));
}

const imageNames = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = images(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.startState.facet(placedImages) !== update.state.facet(placedImages)) this.decorations = images(update.view);
  }
}, {
  decorations: ({ decorations }) => decorations,
  // The caret moves over an image, and Backspace deletes it, in one step.
  provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
});

const theme = EditorView.theme({
  '&': { minHeight: '0', flex: '1', color: 'inherit', background: 'none' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit', overflowX: 'hidden', overflowY: 'auto' },
  '.cm-content': { padding: '0', caretColor: 'var(--foreground)' },
  '.cm-line': { padding: '0 4px' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
});

const extensions = [
  history(),
  EditorView.lineWrapping,
  keymap.of([
    { key: 'Shift-Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
    ...standardKeymap,
    ...historyKeymap,
  ]),
  // A line of dashes below a text starts a list more often than it makes a heading, and pasted text is often indented.
  markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false, extensions: { remove: ['SetextHeading', 'IndentedCode'] } }),
  // Only the code in a block has the colours of a syntax.
  syntaxHighlighting({ style: codeHighlightStyle.style, scope: (type) => type.name !== 'Document' }),
  formatted,
  imageNames,
  theme,
];

const viewOf = (box: HTMLElement) => EditorView.findFromDOM(box)!;

export function setCaret(box: HTMLElement, at: number) {
  viewOf(box).dispatch({ selection: { anchor: at }, scrollIntoView: true });
}

/** Moves the caret to where the pointer is, unless that is beside the text. */
export function setCaretAt(box: HTMLElement, { clientX: x, clientY: y }: { clientX: number; clientY: number }) {
  const at = viewOf(box).posAtCoords({ x, y });
  if (at !== null) setCaret(box, at);
}

/** Shows the end of the text when the caret is there. */
export function showEnd(box: HTMLElement) {
  const { state, scrollDOM } = viewOf(box);
  if (state.selection.main.to === state.doc.length) scrollDOM.scrollTop = scrollDOM.scrollHeight;
}

/** Puts text at the caret, with a space between it and the words beside it. */
export function insertAtCaret(box: HTMLElement, text: string) {
  const view = viewOf(box);
  const { from, to } = view.state.selection.main;
  const insert = (/\S$/.test(view.state.sliceDoc(0, from)) ? ' ' : '') + text + (/^\s/.test(view.state.sliceDoc(to)) ? '' : ' ');
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input.paste', annotations: isolateHistory.of('full') });
}

type Props = {
  id: string;
  label: string;
  describedBy?: string;
  value: string;
  placeholder: string;
  images: readonly PlacedImage[];
  disabled?: boolean;
  readOnly?: boolean;
  onChange: (text: string, caret: number) => void;
  onCaret: (caret: number) => void;
  /** Gets a key or a paste before the text does. */
  onKeyDown: (event: KeyboardEvent) => void;
  onPaste: (event: ClipboardEvent) => void;
  className?: string;
  style?: CSSProperties;
};

/** `ref` is the element that takes the focus. */
export const MarkdownInput = forwardRef<HTMLElement, Props>(function MarkdownInput(props, ref) {
  const { id, label, describedBy, value, placeholder, images, disabled, readOnly, onKeyDown, onPaste, className, style } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null!);
  const latest = useRef(props);
  latest.current = props;
  const [settings] = useState(() => new Compartment());

  const configuration = () => {
    const { id, label, describedBy, placeholder, images, disabled, readOnly } = latest.current;
    return [
      hint(placeholder),
      EditorState.readOnly.of(!!readOnly),
      EditorView.editable.of(!disabled),
      EditorView.contentAttributes.of({
        id, 'aria-label': label, spellcheck: 'true', tabindex: disabled ? '-1' : '0',
        ...(describedBy && { 'aria-describedby': describedBy }), ...(disabled && { 'aria-disabled': 'true' }),
      }),
      placedImages.of(images),
    ];
  };
  const newState = (text: string) => EditorState.create({
    doc: text,
    selection: { anchor: text.length },
    extensions: [
      settings.of(configuration()),
      extensions,
      EditorView.updateListener.of(({ docChanged, selectionSet, state }) => {
        const caret = state.selection.main.head;
        if (docChanged) latest.current.onChange(state.sliceDoc(), caret);
        else if (selectionSet) latest.current.onCaret(caret);
      }),
    ],
  });
  const text = value.replace(/\r\n?/g, '\n');

  useLayoutEffect(() => {
    const editor = view.current = new EditorView({ parent: host.current!, state: newState(text) });
    return () => editor.destroy();
  }, []);
  useLayoutEffect(() => {
    view.current.dispatch({ effects: settings.reconfigure(configuration()) });
  }, [id, label, describedBy, placeholder, images, disabled, readOnly]);
  // A text from elsewhere starts anew: Undo must not mix it with what was typed before.
  useLayoutEffect(() => {
    if (view.current.state.sliceDoc() !== text) view.current.setState(newState(text));
  }, [text]);
  useImperativeHandle(ref, () => view.current.contentDOM, []);

  return (
    <div ref={host} data-slot="input-group-control" className={cn('flex min-w-0 flex-col', className)} style={style}
      onKeyDownCapture={onKeyDown} onPasteCapture={onPaste} />
  );
});

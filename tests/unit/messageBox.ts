// Lets a test use the message box, which is an editor, like a textarea: `fireEvent.change(box, { target: { value } })`, `box.value` and so on.
import { EditorView } from '@codemirror/view';
import { act } from '@testing-library/react';

const editor = (box: HTMLElement) => box.classList.contains('cm-content') ? EditorView.findFromDOM(box) : null;
const caret = {
  get(this: HTMLElement) { return editor(this)?.state.selection.main.head; },
  set(this: HTMLElement, at: number) { act(() => editor(this)!.dispatch({ selection: { anchor: at } })); },
};

Object.defineProperties(HTMLDivElement.prototype, {
  value: {
    get(this: HTMLElement) { return editor(this)?.state.sliceDoc(); },
    set(this: HTMLElement, text: string) {
      const view = editor(this)!;
      act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } }));
    },
  },
  selectionStart: caret,
  selectionEnd: caret,
  disabled: { get(this: HTMLElement) { return editor(this) && this.getAttribute('contenteditable') === 'false'; } },
  readOnly: { get(this: HTMLElement) { return editor(this)?.state.readOnly; } },
  placeholder: { get(this: HTMLElement) { return this.getAttribute('aria-placeholder') ?? undefined; } },
});

// The editor measures the caret, and jsdom has no layout.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
EditorView.prototype.posAtCoords = (() => null) as unknown as typeof EditorView.prototype.posAtCoords;

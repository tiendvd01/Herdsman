import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

const STEPS: Record<string, number> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1, Home: -Infinity, End: Infinity };

/** Moves the focus from the row of a list that has it to another one. */
export function navigateRows(event: KeyboardEvent | ReactKeyboardEvent, list: ParentNode, selector = 'button') {
  const step = STEPS[event.key];
  if (!step || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const rows = [...list.querySelectorAll<HTMLElement>(selector)].filter((row) => !row.closest('[hidden]'));
  const index = rows.findIndex((row) => row === event.target);
  // Without a focus the keys lead into a list that listens on the whole page.
  if (!rows.length || (index < 0 && !(step > 0 && event.target instanceof Element && event.target.matches('body, main')))) return;
  event.preventDefault();
  rows[index < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, index + step))].focus();
}

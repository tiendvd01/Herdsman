import { matchShortcut } from './keyboardShortcuts';
import { IS_MAC } from './platform';

export const EXPAND_KEY = IS_MAC ? 'Meta+Enter' : 'Control+Enter';

/** Whether an event is for the page that holds this element. Menus and dialogs are beside the page in the body, and have their own keys and presses. */
export const inPageOf = (element: Element | null, { target }: Event) => target === document.body
  || [...document.body.children].some((child) => child.contains(element) && child.contains(target as Node));

/** Cmd+Enter expands a drawer or the side panel, and restores it. In a message or a comment it sends, and the user can give it to another action. */
export function onExpandKey(element: { current: Element | null }, run: () => void) {
  const listen = (event: KeyboardEvent) => {
    const { key, metaKey, ctrlKey, shiftKey, altKey } = event;
    if (key !== 'Enter' || !(IS_MAC ? metaKey && !ctrlKey : ctrlKey) || shiftKey || altKey || event.isComposing) return;
    // A terminal reads its keys through a text field of its own.
    if (!inPageOf(element.current, event) || (event.target as Element).closest('textarea:not(.terminal-viewport *), [data-slot="prompt-input"]') || matchShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  // Before an editor, which adds a line with this key.
  window.addEventListener('keydown', listen, true);
  return () => window.removeEventListener('keydown', listen, true);
}

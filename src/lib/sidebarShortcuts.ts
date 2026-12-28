import { t } from '@/lib/i18n';
import { detailsFit } from '@/lib/layout';
import { panelShows, useUiStore, widthsNow } from '@/stores/useUiStore';

export type SidebarSide = 'left' | 'right';

export function isDialogOpen(): boolean {
  if (useUiStore.getState().cmdOpen) return true;
  // Only overlay dialogs/popovers (Radix sets data-state="open"); the inline permission card is role="alertdialog" too but is not modal,
  // and neither are the details beside a list.
  return !!document.querySelector('[role="dialog"][data-state="open"]:not([data-beside]), [role="alertdialog"][data-state="open"]');
}

const columnOf = (side: SidebarSide) => document.querySelector<HTMLElement>(`[data-panel-column="${side}"]:not([inert])`)
  ?? document.querySelector<HTMLElement>(`aside[aria-label="${side === 'left' ? t('Sidebar') : t('Side panel')}"]`);

/** Same result as the header buttons; if focus was inside the column being hidden, move it to the composer (or main). */
export function toggleSidebar(side: SidebarSide) {
  const ui = useUiStore.getState();
  const open = side === 'left' ? ui.sidebarOpen : panelShows(ui);
  const active = document.activeElement;
  const focusInside = open && !!active && !!columnOf(side)?.contains(active);
  if (side === 'left') ui.setSidebarOpen(!open);
  else ui.setRightOpen(!open);
  if (!focusInside) return;
  requestAnimationFrame(() => {
    const current = useUiStore.getState();
    if (side === 'left' ? current.sidebarOpen : current.rightOpen) return;
    if (document.activeElement !== active && document.activeElement !== document.body) return;
    focusMessageBox();
  });
}

const shown = (root: ParentNode, selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.closest('[inert], [hidden]'));

/** Shows or hides the details: beside the session when there is room, or else over it. */
export function toggleDetails() {
  const ui = useUiStore.getState();
  if (ui.screen !== 'projects' || !ui.projectId || ui.panelMaximized) return;
  if (!detailsFit(widthsNow(ui))) {
    ui.setDetailsOver(!ui.detailsOver);
    return;
  }
  const focusInside = !!document.activeElement?.closest('[data-slot="session-details"]');
  ui.setDetailsOpen(!ui.detailsOpen);
  if (focusInside) requestAnimationFrame(focusMessageBox);
}

export function focusMessageBox() {
  // The sessions that are not on view have a message box too, and so has a side chat.
  const box = shown(document, '[id^="composer-"]:not([aria-disabled])').find((box) => !box.closest('[data-panel-tabs]'));
  (box ?? document.querySelector<HTMLElement>('main'))?.focus();
}

/** What takes keys in the side panel: a text, one that can only be read, a terminal or message box, a preview, the files, and their search until they are loaded. */
const TAKES_KEYS = ['.cm-content[contenteditable="true"]', '.cm-scroller', 'textarea', '.terminal-viewport', '[role="region"][tabindex="0"]', '[role="tree"]', 'input'];

/** Gives the focus to what takes keys in the side panel or in one of its terminals, or else to the panel itself. */
export function focusSidePanel(area = document.querySelector<HTMLElement>('[data-panel-tabs]')) {
  if (area) (TAKES_KEYS.flatMap((selector) => shown(area, selector))[0] ?? area).focus({ preventScroll: true });
}

const CHAT = 'main [data-slot="chat"]';

/** Moves the focus to the area beside the one that has it: the threads, the conversation, the side panel, or a further terminal in its tab. */
export function focusArea(step: 1 | -1) {
  const areas = [`aside[aria-label="${t('Sidebar')}"]`, CHAT, '[data-panel-tabs]'].flatMap((selector) => shown(document, selector))
    .concat(shown(document, '[data-terminal-pane]').slice(1));
  // The further terminals are inside of the panel, so the last area with the focus is the one.
  const at = areas.reduce((last, area, index) => area.contains(document.activeElement) ? index : last, -1);
  const next = areas[(at < 0 ? areas.findIndex((area) => area.matches(CHAT)) : at) + step];
  if (next?.matches(CHAT)) focusMessageBox();
  else if (next?.matches('aside')) (next.querySelector<HTMLElement>('[aria-current="page"]') ?? next.querySelector<HTMLElement>('[data-new-session]'))?.focus();
  else if (next) focusSidePanel(next);
}

/** Scrolls what the user reads by a page, while the focus is in the message box or on the side panel itself. False when the key has a use of its own there. */
export function scrollPage({ key, target }: KeyboardEvent) {
  const from = target instanceof Element ? target : document.body;
  const panel = from.closest('[data-panel-tabs]');
  if ((!panel && from !== document.body && !from.closest('main')) || from.closest('[data-page-keys], [role="tree"]')) return false;
  const field = from.closest('input, textarea, select, [contenteditable="true"], .terminal-viewport');
  // A long message scrolls in its box.
  const box = field?.id.startsWith('composer-') && field.closest('.cm-scroller');
  if (field && !(box && box.scrollHeight - box.clientHeight < 2)) return false;
  const [scroller] = shown(panel ?? document, panel ? '[data-page-keys]' : `${CHAT} [data-page-keys]`);
  if (!scroller) return false;
  // A conversation holds the place of the reader until the wheel turns.
  scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  // What lies over it does not count.
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(scroller);
  const page = scroller.clientHeight - (parseFloat(scrollPaddingTop) || 0) - (parseFloat(scrollPaddingBottom) || 0);
  scroller.scrollTop += (key === 'PageDown' ? 0.9 : -0.9) * page;
  return true;
}

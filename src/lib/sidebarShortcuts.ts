import { panelShows, useUiStore } from '@/stores/useUiStore';

export type SidebarSide = 'left' | 'right';

export function isDialogOpen(): boolean {
  if (useUiStore.getState().cmdOpen) return true;
  // Only overlay dialogs/popovers (Radix sets data-state="open"); the inline permission card is role="alertdialog" too but is not modal.
  return !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
}

const columnOf = (side: SidebarSide) => document.querySelector<HTMLElement>(`[data-panel-column="${side}"]:not([inert])`)
  ?? document.querySelector<HTMLElement>(side === 'left' ? 'aside[aria-label="Sidebar"]' : 'aside[aria-label="Side panel"]');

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

export function focusMessageBox() {
  // The sessions that are not on view have a message box too.
  const box = [...document.querySelectorAll<HTMLElement>('textarea[id^="composer-"]:not(:disabled)')].find((box) => !box.closest('[inert]'));
  (box ?? document.querySelector<HTMLElement>('main'))?.focus();
}

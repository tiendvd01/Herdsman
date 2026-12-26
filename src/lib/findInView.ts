import { useEffect, useRef } from 'react';

const scope = '[data-find-in-view]';
const hidden = '[hidden], [inert], [aria-hidden="true"]';

export function openFindInView(target: EventTarget | null) {
  const focused = target instanceof Element ? target : document.activeElement;
  const visible = (element: Element) => !element.closest(hidden);
  const surface = [
    focused?.closest(scope),
    ...focused?.closest('#floating-terminal-panel, [data-panel-tabs]')?.querySelectorAll(scope) ?? [],
    ...document.querySelectorAll(`[data-slot="chat"] ${scope}`),
    // The side panel can lie over the conversation.
    ...document.querySelectorAll(`[data-panel-tabs] ${scope}`),
  ].find((element) => element && visible(element));
  if (!surface) return false;
  surface.dispatchEvent(new Event('find-in-view'));
  return true;
}

export function useFindInView<T extends HTMLElement>(open: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    element?.addEventListener('find-in-view', open);
    return () => element?.removeEventListener('find-in-view', open);
  }, [open]);
  return ref;
}

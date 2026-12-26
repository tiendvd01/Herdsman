import { vi } from 'vitest';
import { usePanelStore, type FileTab } from '@/stores/usePanelStore';

/** The file on view in the side panel of a session. */
export function fileOnView(view: string) {
  const panel = usePanelStore.getState().panels[view];
  const tab = panel?.tabs.find(({ id }) => id === panel.active);
  return tab?.kind === 'file' ? tab : undefined;
}

/** Opens only this file. */
export const showOnly = (view: string, file: FileTab) => usePanelStore.setState({ panels: { [view]: { tabs: [file], active: file.id } } });

/** CodeMirror measures its text, for which jsdom has no function. */
export function mockTextSize() {
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => [],
    getBoundingClientRect: () => new DOMRect(),
  }));
}

export const resetPanels = () => usePanelStore.setState({ panels: {}, expanded: {}, opened: null, question: null });

import { usePanelStore, type FileTab } from '@/stores/usePanelStore';

/** The file on view in the side panel of a session. */
export function fileOnView(view: string) {
  const panel = usePanelStore.getState().panels[view];
  const tab = panel?.tabs.find(({ id }) => id === panel.active);
  return tab?.kind === 'file' ? tab : undefined;
}

/** Opens only this file. */
export const showOnly = (view: string, file: FileTab) => usePanelStore.setState({ panels: { [view]: { tabs: [file], active: file.id } } });

export const resetPanels = () => usePanelStore.setState({ panels: {}, expanded: {}, opened: null, question: null });

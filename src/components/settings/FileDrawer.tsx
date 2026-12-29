// The file that the user edits on a screen without tabs, in a drawer over the list that it is from.
import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { FileEditor } from '@/components/files/FileEditor';
import { useDrawerWidth } from '@/components/layout/useDrawerWidth';
import { Button } from '@/components/ui/button';
import { usePanelStore } from '@/stores/usePanelStore';
import { t } from '@/lib/i18n';

/** `row` is the selector of the row that opened the file. The children stand at the right of the text. */
export function FileDrawer({ view, name, row, children }: { view: string; name: string; row?: string; children?: ReactNode }) {
  const tab = usePanelStore((s) => s.panels[view]?.tabs[0]);
  const file = tab?.kind === 'file' ? tab : undefined;
  const opened = usePanelStore((s) => s.opened);
  const label = name.toLowerCase();
  const close = () => { if (file) usePanelStore.getState().close(view, file.id); };
  const { area, width, resizeHandle, expandButton } = useDrawerWidth(label, !!file, close);

  // The user opened it to write in it.
  const loaded = !!file?.document;
  useEffect(() => {
    if (!loaded || opened?.view !== view) return;
    usePanelStore.setState({ opened: null });
    area.current!.querySelector<HTMLElement>('.cm-content')?.focus({ preventScroll: true });
  }, [opened, loaded, view]);

  // Its row has the focus again after the file is closed.
  const last = useRef(row);
  useEffect(() => {
    if (row) last.current = row;
    else if (last.current && document.activeElement === document.body) {
      document.querySelector<HTMLElement>(last.current)?.focus({ preventScroll: true });
    }
  }, [row]);

  if (!file) return null;
  return (
    <div ref={area} className="pointer-events-none absolute inset-0 z-10">
      <section aria-label={name} style={{ width }}
        className="glass pointer-events-auto absolute inset-y-0 right-0 grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] overflow-clip rounded-2xl motion-safe:animate-[github-detail-enter_220ms_ease-out_both]">
        {/* Over both columns and rows, as in the side panel. */}
        <div className="col-[1/3] row-[1/3] grid min-h-0 min-w-0 grid-cols-subgrid grid-rows-subgrid">
          <FileEditor key={file.id} view={view} file={file} folder={null} controls={<>
            {expandButton}
            <Button variant="muted" size="icon-sm" aria-label={t('Close {label}', { label })} title={t('Close')} onClick={close}>
              <X aria-hidden="true" />
            </Button>
          </>} />
        </div>
        {children}
        {resizeHandle}
      </section>
    </div>
  );
}

import { useLayoutEffect, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Content as DialogPanel, Title as DialogTitle } from '@radix-ui/react-dialog';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useDrawerWidth } from './useDrawerWidth';
import { t } from '@/lib/i18n';

interface GitHubDetailDrawerProps {
  kind: 'Pull request' | 'Issue';
  itemKey?: string;
  headingRef: RefObject<HTMLHeadingElement>;
  triggerRef: MutableRefObject<HTMLButtonElement | null>;
  fallbackFocusRef: RefObject<HTMLElement>;
  className: string;
  onClose: () => void;
  children: ReactNode;
}

export function GitHubDetailDrawer({ kind, itemKey, headingRef, triggerRef, fallbackFocusRef, className, onClose, children }: GitHubDetailDrawerProps) {
  const [closingContent, setClosingContent] = useState<ReactNode>(null);
  const displayed = itemKey ? children : closingContent;
  const visible = displayed != null;
  const { area, width, covers, expanded, setExpanded, resizeHandle, expandButton } = useDrawerWidth(t('{kind} details', { kind: kind.toLowerCase() }), visible);

  useLayoutEffect(() => {
    if (!itemKey) return;
    setClosingContent(null);
    headingRef.current?.focus({ preventScroll: true });
  }, [headingRef, itemKey]);

  if (!visible) return null;

  return (
    // Clips the way in and out, but 8px beyond the list on both sides, so that the shadow stays whole.
    <div data-covers={(itemKey && covers) || undefined} className={cn('pointer-events-none z-10 -mx-2 min-h-0 overflow-x-clip px-2', className)}>
      <div ref={area} className="relative h-full">
        <Dialog modal={false} open={!!itemKey} onOpenChange={(open) => {
          if (open || !itemKey) return;
          setClosingContent(children);
          onClose();
        }}>
          <DialogPanel
            ref={(panel) => { if (panel) panel.inert = !itemKey; }}
            data-beside=""
            aria-describedby={undefined}
            aria-hidden={!itemKey || undefined}
            // The ground under the glass keeps the texts of the list from showing through those of the details.
            className="glass pointer-events-auto absolute inset-y-0 right-0 flex w-full min-w-0 flex-col overflow-clip rounded-2xl bg-background/40 outline-none data-[state=closed]:pointer-events-none motion-safe:data-[state=open]:animate-[github-detail-enter_220ms_ease-out_both] motion-safe:data-[state=closed]:animate-[github-detail-exit_160ms_ease-in_both]"
            style={{ width }}
            onFocusOutside={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => {
              if (event.target instanceof Element && event.target.closest('[data-github-detail-trigger]')) event.preventDefault();
            }}
            onEscapeKeyDown={(event) => {
              if (!expanded) return;
              event.preventDefault();
              setExpanded(false);
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              headingRef.current?.focus({ preventScroll: true });
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (headingRef.current?.isConnected) return;
              setClosingContent(null);
              setExpanded(false);
              const trigger = triggerRef.current;
              triggerRef.current = null;
              if (document.activeElement !== document.body) return;
              (trigger?.isConnected ? trigger : fallbackFocusRef.current)?.focus({ preventScroll: true });
            }}>
            {itemKey && resizeHandle}
            <div className="flex h-panel-bar shrink-0 items-center justify-between gap-2 px-4 sm:px-6">
              <DialogTitle className="sr-only">{t('{kind} details', { kind })}</DialogTitle>
              <DialogClose asChild>
                <Button variant="ghost" size="sm" className="-ml-3">
                  <ArrowLeft aria-hidden="true" data-icon="inline-start" />{t('Back to list')}
                </Button>
              </DialogClose>
              {expandButton}
            </div>
            {displayed}
          </DialogPanel>
        </Dialog>
      </div>
    </div>
  );
}

import { useLayoutEffect, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Content as DialogPanel, Title as DialogTitle } from '@radix-ui/react-dialog';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useDrawerWidth } from './useDrawerWidth';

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
  const { area, width, covers, expanded, setExpanded, resizeHandle, expandButton } = useDrawerWidth(`${kind.toLowerCase()} details`, visible);

  useLayoutEffect(() => {
    if (!itemKey) return;
    setClosingContent(null);
    headingRef.current?.focus({ preventScroll: true });
  }, [headingRef, itemKey]);

  if (!visible) return null;

  return (
    <div ref={area} className={cn('pointer-events-none z-10 min-h-0 overflow-clip', className)}>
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
          // The area clips the top and bottom lines, because the panel under the drawer has its own there.
          className={cn('pointer-events-auto absolute -inset-y-[1.5px] right-0 flex w-full min-w-0 flex-col overflow-clip border-y-[1.5px] border-edge bg-background outline-none data-[state=closed]:pointer-events-none motion-safe:data-[state=open]:animate-[github-detail-enter_220ms_ease-out_both] motion-safe:data-[state=closed]:animate-[github-detail-exit_160ms_ease-in_both]',
            !covers && 'rounded-l-xl border-l-[1.5px]')}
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
          <div className="flex h-panel-bar shrink-0 items-center justify-between gap-2 border-b-[1.5px] border-edge px-4">
            <DialogTitle className="sr-only">{kind} details</DialogTitle>
            <DialogClose asChild>
              <Button variant="ghost" size="sm" className="-ml-2">
                <ArrowLeft aria-hidden="true" data-icon="inline-start" />Back to list
              </Button>
            </DialogClose>
            {expandButton}
          </div>
          {displayed}
        </DialogPanel>
      </Dialog>
    </div>
  );
}

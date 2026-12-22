import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Content as DialogPanel, Title as DialogTitle } from '@radix-ui/react-dialog';
import { ArrowLeft, Maximize2, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { ResizeHandle } from './ResizeHandle';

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
  const area = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState(0);
  const [width, setWidth] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  const [closingContent, setClosingContent] = useState<ReactNode>(null);
  const displayed = itemKey ? children : closingContent;
  const visible = displayed != null;
  const minWidth = Math.min(480, areaWidth);
  const defaultWidth = areaWidth < 768 ? areaWidth : Math.min(720, Math.round(areaWidth * 0.6));
  const drawerWidth = expanded ? areaWidth : Math.min(areaWidth, Math.max(minWidth, width ?? defaultWidth));
  const label = `${kind.toLowerCase()} details`;

  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    const measure = () => setAreaWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  useLayoutEffect(() => {
    if (!itemKey) return;
    setClosingContent(null);
    headingRef.current?.focus({ preventScroll: true });
  }, [headingRef, itemKey]);

  if (!visible) return null;

  return (
    <div ref={area} className={cn('pointer-events-none z-10 min-h-0 overflow-hidden', className)}>
      <Dialog modal={false} open={!!itemKey} onOpenChange={(open) => {
        if (open || !itemKey) return;
        setClosingContent(children);
        onClose();
      }}>
        <DialogPanel
          ref={(panel) => { if (panel) panel.inert = !itemKey; }}
          aria-describedby={undefined}
          aria-hidden={!itemKey || undefined}
          className="pointer-events-auto absolute inset-y-0 right-0 flex w-full min-w-0 flex-col border-l border-border bg-background shadow-xl outline-none data-[state=closed]:pointer-events-none motion-safe:data-[state=open]:animate-[github-detail-enter_220ms_ease-out_both] motion-safe:data-[state=closed]:animate-[github-detail-exit_160ms_ease-in_both]"
          style={{ width: drawerWidth || undefined }}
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
          {itemKey && !expanded && minWidth < areaWidth && (
            <ResizeHandle side="right" label={`Resize ${label}`} value={drawerWidth} min={minWidth} max={areaWidth}
              onChange={setWidth} onReset={() => setWidth(undefined)} />
          )}
          <div className="flex shrink-0 items-center justify-between gap-2 bg-surface px-4 pt-2">
            <DialogTitle className="sr-only">{kind} details</DialogTitle>
            <DialogClose asChild>
              <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                <ArrowLeft aria-hidden="true" data-icon="inline-start" />Back to list
              </Button>
            </DialogClose>
            {(expanded || drawerWidth < areaWidth) && (
              <Button variant="ghost" size="icon-sm" aria-label={`${expanded ? 'Restore' : 'Expand'} ${label}`}
                title={expanded ? 'Restore panel size' : 'Expand panel'} onClick={() => setExpanded((value) => !value)}>
                {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
              </Button>
            )}
          </div>
          {displayed}
        </DialogPanel>
      </Dialog>
    </div>
  );
}

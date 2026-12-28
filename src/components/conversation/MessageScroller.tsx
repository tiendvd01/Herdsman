// React 18 viewport composition adapted from shadcn/ui Message Scroller (MIT).
import { forwardRef, useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export function useMessageScroller() {
  const stick = useRef(true);
  const lastScrollTop = useRef(0);
  const [awayFromLatest, setAwayFromLatest] = useState(false);

  function updateScroll(element: HTMLDivElement) {
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    const scrollingDown = element.scrollTop > lastScrollTop.current;
    lastScrollTop.current = element.scrollTop;
    stick.current = (stick.current || scrollingDown) && nearBottom;
    setAwayFromLatest(!nearBottom);
  }

  const followLatest = useCallback(() => {
    stick.current = true;
    setAwayFromLatest(false);
  }, []);

  const restoreScroll = useCallback((element: HTMLDivElement) => {
    stick.current = false;
    lastScrollTop.current = element.scrollTop;
  }, []);

  return { stick, awayFromLatest, updateScroll, followLatest, restoreScroll };
}

/** The room that floating layers cover at both ends of the viewport: the title line of the thread, and `OverMessages`. */
export function covered(viewport: Element) {
  const { paddingTop, paddingBottom } = getComputedStyle(viewport);
  return { above: parseFloat(paddingTop) || 0, below: parseFloat(paddingBottom) || 0 };
}

/** What floats over the end of the conversation beside it. The viewport reaches below it, and needs its height so that the last message can come clear of it. */
export function OverMessages({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => layer.parentElement?.style.setProperty('--below', `${layer.offsetHeight}px`));
    observer.observe(layer);
    return () => observer.disconnect();
  }, []);
  // Not positioned, as the sheet of a task inside of it covers the whole chat.
  return <div ref={ref} className="z-10 flex min-h-0 shrink flex-col">{children}</div>;
}

export const MessageScroller = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(
  function MessageScroller(props, ref) {
    return <div ref={ref} data-slot="message-scroller" className="@container-[size] relative flex min-h-0 flex-1 flex-col" {...props} />;
  },
);

export const MessageScrollerViewport = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'> & { besideDetails?: boolean }>(
  function MessageScrollerViewport({ besideDetails, ...props }, ref) {
    // Always with a scroll bar: without one WebKit reserves gutters of another width, so messages that fit would lie off the column.
    return (
      <div
        ref={ref}
        data-slot="message-scroller-viewport"
        data-page-keys=""
        role="region"
        aria-label={t('Conversation')}
        tabIndex={-1}
        // Reaches under the column of the details (w-81 in SessionPane), so that its scroll bar lies at the edge of the centre.
        className={cn('min-h-0 flex-1 overflow-y-scroll [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]',
          // It reaches below the title line, where the messages fade out, and below the message box. Its scroll bar lies between them.
          '[margin-block:calc(-1*var(--above,0px))_calc(-1*var(--below,0px))] [padding-block:var(--above,0px)_var(--below,0px)] [scroll-padding-block:var(--above,0px)_var(--below,0px)]',
          '[&::-webkit-scrollbar-track]:[margin-block:var(--above,0px)_var(--below,0px)]',
          // At the bottom they fade behind the top of what floats there, so that none shows between or below the cards.
          '[mask-image:linear-gradient(transparent_calc(var(--above,0px)*.95),#000_calc(var(--above,0px)*1.35),#000_calc(100%-var(--below,0px)),transparent_calc(100%-max(var(--below,0px)-6rem,min(var(--below,0px),2.5rem))))]',
          besideDetails && '-mr-81 pr-81')}
        {...props}
      />
    );
  },
);

export function MessageScrollerButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      data-slot="message-scroller-button"
      className="absolute bottom-3 left-1/2 -translate-x-1/2 [@container(max-height:5.5rem)]:hidden"
      variant="glass"
      size="icon"
      aria-label={t('Jump to latest')}
      onClick={onClick}
    >
      <ArrowDown aria-hidden="true" />
    </Button>
  );
}

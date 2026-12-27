// React 18 viewport composition adapted from shadcn/ui Message Scroller (MIT).
import { forwardRef, useCallback, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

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
        aria-label="Conversation"
        tabIndex={-1}
        // Reaches under the column of the details (w-81 in SessionPane), so that its scroll bar lies at the edge of the centre.
        className={cn('min-h-0 flex-1 overflow-y-scroll [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]', besideDetails && '-mr-81 pr-81')}
        {...props}
      />
    );
  },
);

export function MessageScrollerButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      data-slot="message-scroller-button"
      className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-sm [@container(max-height:5.5rem)]:hidden"
      variant="outline"
      size="icon"
      aria-label="Jump to latest"
      onClick={onClick}
    >
      <ArrowDown aria-hidden="true" />
    </Button>
  );
}

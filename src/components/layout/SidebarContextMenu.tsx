import { Slot } from '@radix-ui/react-slot';
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export function SidebarContextMenu({ row, label, onClosed, children }: {
  row: ReactElement;
  label: string;
  /** Runs after the row has the focus again. */
  onClosed?: () => void;
  children: ReactNode;
}) {
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const invoker = useRef<HTMLElement | null>(null);

  return (
    <DropdownMenu open={!!point} onOpenChange={(open) => { if (!open) setPoint(undefined); }}>
      <Slot
        data-menu-open={point ? '' : undefined}
        onContextMenu={(event) => {
          if (event.defaultPrevented) return;
          event.preventDefault();
          invoker.current = (event.target as Element).closest('button') ?? event.currentTarget.querySelector('button');
          setPoint({ x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (event.defaultPrevented || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
          event.preventDefault();
          invoker.current = event.target as HTMLElement;
          const { left, bottom } = invoker.current.getBoundingClientRect();
          setPoint({ x: left, y: bottom });
        }}
      >
        {row}
      </Slot>
      {point && createPortal(
        <DropdownMenuTrigger aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0"
          style={{ left: point.x, top: point.y }} />,
        document.body,
      )}
      <DropdownMenuContent aria-label={label} aria-labelledby={undefined} sideOffset={0} onCloseAutoFocus={(event) => {
        event.preventDefault();
        invoker.current?.focus();
        onClosed?.();
      }}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

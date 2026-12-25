import * as React from 'react';
import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;
export const DialogTitle = D.Title;

export function DialogContent({ className, bodyClassName, overlayClassName, children, hideClose, ...props }: React.ComponentProps<typeof D.Content> & { bodyClassName?: string; overlayClassName?: string; hideClose?: boolean }) {
  return (
    <D.Portal>
      <D.Overlay className={cn('fixed inset-0 z-50 bg-scrim', overlayClassName)} />
      <D.Content
        className={cn(
          'fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100%_-_2rem)] w-[min(480px,calc(100%-32px))] flex-col overflow-hidden border-[1.5px] border-edge rounded-xl bg-popover text-popover-foreground shadow-sm focus:outline-none',
          className,
        )}
        {...props}
      >
        <div className={cn('flex min-h-0 flex-col gap-4 overflow-y-auto p-6 scroll-pb-2', hideClose ? 'scroll-pt-2' : 'scroll-pt-11', bodyClassName)}>
          {children}
        </div>
        {hideClose ? null : (
          <D.Close className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-md bg-popover text-muted-foreground hover:bg-accent hover:text-accent-foreground" aria-label="Close">
            <X className="size-4" />
          </D.Close>
        )}
      </D.Content>
    </D.Portal>
  );
}

export function DialogHeader({ title, description }: { title: React.ReactNode; description?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 pr-6">
      <D.Title className="font-display text-lg leading-tight font-extrabold">{title}</D.Title>
      {description ? <D.Description className="text-sm text-muted-foreground">{description}</D.Description> : <D.Description />}
    </div>
  );
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex justify-end gap-2 pt-1', className)} {...props} />;
}

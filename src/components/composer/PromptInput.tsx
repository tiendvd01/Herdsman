// Prompt Input and Input Group composition adapted from shadcn/ui AI Elements (MIT).
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** `top` is joined to the upper edge of the box. */
export function PromptInput({ children, top, ...props }: ComponentPropsWithoutRef<'form'> & { top?: ReactNode }) {
  return (
    <form data-slot="prompt-input" className="flex min-h-0 flex-col" {...props}>
      {top}
      <div data-slot="input-group" className="relative flex min-h-0 flex-col gap-1 rounded-lg border-[1.5px] border-edge bg-surface p-2 has-[textarea:focus,.cm-content:focus]:ring-1 has-[textarea:focus,.cm-content:focus]:ring-ring">
        {children}
      </div>
    </form>
  );
}

export const PromptInputTextarea = forwardRef<HTMLTextAreaElement, ComponentPropsWithoutRef<'textarea'>>(
  function PromptInputTextarea({ className, ...props }, ref) {
    return <textarea data-slot="input-group-control" ref={ref} className={cn('min-w-0', className)} {...props} />;
  },
);

export function PromptInputFooter({ className, ...props }: ComponentPropsWithoutRef<'div'>) {
  return <div data-slot="input-group-addon" data-align="block-end" className={cn('@container/composer flex min-w-0 items-center gap-1.5', className)} {...props} />;
}

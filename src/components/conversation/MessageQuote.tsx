import type { ReactNode } from 'react';
import { Quote, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function MessageQuote({ attribution, children, className, onJump, onRemove }: {
  attribution: string;
  children: ReactNode;
  className?: string;
  onJump?: () => void;
  onRemove?: () => void;
}) {
  const content = (
    <>
      <span className="block text-xs font-medium text-muted-foreground">{attribution}</span>
      {children}
    </>
  );

  return (
    <blockquote className={cn('flex min-w-0 shrink-0 items-center gap-1 rounded-r-sm border-l-[1.5px] border-edge bg-muted px-2 py-1 text-xs', className)}>
      <Quote aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      {onJump ? (
        <Button type="button" variant="ghost" size="sm" aria-label="Jump to quoted message"
          className="h-auto min-w-0 flex-1 flex-col items-start gap-0 py-1 text-left"
          onClick={onJump}>
          {content}
        </Button>
      ) : (
        <div className="min-w-0 flex-1 px-3 py-1">{content}</div>
      )}
      {onRemove && (
        <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label="Remove quote" onClick={onRemove}>
          <X data-icon="inline-start" />
        </Button>
      )}
    </blockquote>
  );
}

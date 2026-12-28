import { TruncatedText } from '@/components/ui/truncated-text';
import { cn } from '@/lib/utils';

/** Where an agent works or what it works on. */
export function EarTag({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 min-w-0 items-center rounded-full bg-secondary px-2.5 text-xs font-medium text-muted-foreground', className)}>
      <TruncatedText className="min-w-0 truncate">{children}</TruncatedText>
    </span>
  );
}

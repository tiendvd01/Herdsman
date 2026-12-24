import { TruncatedText } from '@/components/ui/truncated-text';
import { cn } from '@/lib/utils';

/** Where a robot works or what it works on, as an ear tag. The hole keeps it apart from a status badge. */
export function EarTag({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 min-w-0 items-center gap-1.5 rounded-l-[11px] rounded-r-sm border-[1.5px] border-edge bg-surface pr-2 pl-1.5 font-mono text-xs font-medium text-foreground', className)}>
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full border-[1.5px] border-edge bg-ground" />
      <TruncatedText className="min-w-0 truncate">{children}</TruncatedText>
    </span>
  );
}

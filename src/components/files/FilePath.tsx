import { TruncatedText } from '@/components/ui/truncated-text';
import { cn } from '@/lib/utils';

/** A path in which the folder gives way before the name of the file. */
export function FilePath({ path, className }: { path: string; className?: string }) {
  const slash = path.lastIndexOf('/') + 1;
  return (
    <span className={cn('flex min-w-0 font-mono text-xs', className)}>
      {slash > 0 && <TruncatedText className="min-w-0 truncate text-muted-foreground">{path.slice(0, slash)}</TruncatedText>}
      <TruncatedText className="max-w-full shrink-0 truncate">{path.slice(slash)}</TruncatedText>
    </span>
  );
}

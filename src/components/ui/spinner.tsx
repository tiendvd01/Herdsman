import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** Spinner for loading and for a running tool or task. An agent at work is a StatusDot. Fixed size so toggling it never shifts layout; stops spinning under reduced motion. */
export function Spinner({ className, label = t('Working') }: { className?: string; label?: string }) {
  return <Loader2 role="img" aria-label={label} className={cn('size-3 shrink-0 animate-spin motion-reduce:animate-none', className)} />;
}

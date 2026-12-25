import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

/** `what` names the thing that `copy` puts on the clipboard. */
export function CopyButton({ what, copy, text = 'Copy', className }: {
  what: string;
  copy: () => Promise<void>;
  text?: string;
  className?: string;
}) {
  const [state, setState] = useState<'idle' | 'pending' | 'copied'>('idle');
  useEffect(() => {
    if (state !== 'copied') return;
    const timer = window.setTimeout(() => setState('idle'), 1200);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function run() {
    if (state === 'pending') return;
    setState('pending');
    try {
      await copy();
      setState('copied');
    } catch {
      setState('idle');
      toast(`Could not copy ${what}. Try again.`, 'error');
    }
  }

  return (
    <Button variant="muted" size="xs" className={cn('focus-visible:ring-inset focus-visible:ring-offset-0', className)}
      onClick={() => void run()} aria-disabled={state === 'pending'} aria-label={`Copy ${what}`}>
      {state === 'pending' ? <Spinner label="Copying" /> : state === 'copied' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
      <span aria-live="polite">{state === 'pending' ? 'Copying…' : state === 'copied' ? 'Copied' : text}</span>
    </Button>
  );
}

import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';

export async function copyLinks(...urls: string[]) {
  const noun = urls.length > 1 ? 'Links' : 'Link';
  try {
    await navigator.clipboard.writeText(urls.join('\n'));
    toast(`${noun} copied`);
  } catch {
    toast(`Could not copy ${noun.toLowerCase()}. Try again.`, 'error');
  }
}

export function CopyGitHubLinkButton({ url, label, className }: { url: string; label: string; className?: string }) {
  return (
    <Tooltip content="Copy link">
      <Button type="button" variant="muted" size="icon-sm" className={className}
        aria-label={`Copy link for ${label}`} onClick={() => void copyLinks(url)}>
        <Copy aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

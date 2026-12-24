import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';

export function CopyGitHubLinkButton({ url, label, className }: { url: string; label: string; className?: string }) {
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      toast('Could not copy link. Try again.', 'error');
    }
  }

  return (
    <Tooltip content="Copy link">
      <Button type="button" variant="muted" size="icon-sm" className={className}
        aria-label={`Copy link for ${label}`} onClick={() => void copyLink()}>
        <Copy aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

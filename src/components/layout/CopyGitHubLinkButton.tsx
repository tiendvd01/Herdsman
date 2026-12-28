import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

export async function copyLinks(...urls: string[]) {
  try {
    await navigator.clipboard.writeText(urls.join('\n'));
    toast(urls.length > 1 ? t('Links copied') : t('Link copied'));
  } catch {
    toast(urls.length > 1 ? t('Could not copy the links. Try again.') : t('Could not copy the link. Try again.'), 'error');
  }
}

export function CopyGitHubLinkButton({ url, label, className }: { url: string; label: string; className?: string }) {
  return (
    <Tooltip content={t('Copy link')}>
      <Button type="button" variant="muted" size="icon-sm" className={className}
        aria-label={t('Copy link for {label}', { label })} onClick={() => void copyLinks(url)}>
        <Copy aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

import { MessagesSquare, Quote } from 'lucide-react';
import { SIDE_CHAT, type Citation } from '@/lib/citations';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export const citationIcon = ({ author }: Citation) => author === SIDE_CHAT ? MessagesSquare : Quote;

/** A cited passage in a sent message, in the words around it. Find skips it: the passage is found where it was written. */
export function CitationCard({ citation, onJump, className }: { citation: Citation; onJump?: () => void; className?: string }) {
  const Icon = citationIcon(citation);
  const body = (
    <>
      <span className="flex items-center gap-1 text-xs font-medium text-foreground">
        <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        {citation.author}
      </span>
      <span className="line-clamp-2 text-muted-foreground">
        {citation.before && `…${citation.before}`}
        <mark className="rounded-sm bg-foreground/10 px-0.5 text-foreground">{citation.text}</mark>
        {citation.after && `${citation.after}…`}
      </span>
    </>
  );
  const box = cn('flex w-full min-w-0 flex-col gap-0.5 rounded-lg bg-foreground/5 px-2 py-1.5 text-left text-sm whitespace-normal', className);
  return onJump ? (
    <button type="button" data-find-ignore="" title={t('Go to the passage')} onClick={onJump}
      className={cn(box, 'cursor-pointer hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
      {body}
    </button>
  ) : <div data-find-ignore="" className={box}>{body}</div>;
}

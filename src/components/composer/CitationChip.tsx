import { useRef, useState } from 'react';
import { MessageSquarePlus, MessageSquareText, X } from 'lucide-react';
import { citationIcon } from '@/components/conversation/CitationCard';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Tooltip } from '@/components/ui/tooltip';
import { CITATION_COMMENT_MAX, type Citation } from '@/lib/citations';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** A citation in the message box: where it leads, its comment and its removal. */
export function CitationChip({ citation, open, onOpen, onSave, onClose, onRemove, onJump, onSend, sendLabel, canSend, focusText }: {
  citation: Citation;
  /** Its comment field is open. */
  open: boolean;
  onOpen: () => void;
  /** Saves the comment and closes the field. */
  onSave: (comment: string) => void;
  /** Closes the field without a change. */
  onClose: () => void;
  onRemove: () => void;
  onJump?: () => void;
  /** Sends the message once the comment is saved. */
  onSend: () => void;
  sendLabel: string;
  canSend: boolean;
  focusText: () => void;
}) {
  const label = `${citation.author}: ${citation.text.slice(0, 200)}`;
  const Icon = citationIcon(citation);
  const Comment = citation.comment ? MessageSquareText : MessageSquarePlus;
  return (
    <Popover open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <PopoverAnchor asChild>
        <li className="flex h-6 max-w-full min-w-0 items-center gap-0.5 rounded-full bg-secondary pl-2 text-xs text-secondary-foreground">
          <Icon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
          {onJump ? (
            <button type="button" title={t('Go to the passage')} onClick={onJump}
              className="h-full max-w-[16em] min-w-0 truncate rounded-sm px-1 text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {label}
            </button>
          ) : <span className="max-w-[16em] min-w-0 truncate px-1">{label}</span>}
          <Tooltip content={citation.comment ? <span className="line-clamp-6 whitespace-pre-wrap">{citation.comment}</span> : t('Add a comment')}>
            <Button type="button" variant="muted" size="icon-sm" aria-label={citation.comment ? t('Edit comment') : t('Add comment')}
              className={cn('size-6 [&_svg]:size-3.5', citation.comment && 'text-foreground')} onClick={onOpen}>
              <Comment aria-hidden="true" />
            </Button>
          </Tooltip>
          <Button type="button" variant="muted" size="icon-sm" aria-label={t('Remove citation')} className="size-6 [&_svg]:size-3.5" onClick={onRemove}>
            <X aria-hidden="true" />
          </Button>
        </li>
      </PopoverAnchor>
      {open && <CommentField comment={citation.comment ?? ''} onSave={onSave} onClose={onClose} onSend={onSend}
        sendLabel={sendLabel} canSend={canSend} focusText={focusText} />}
    </Popover>
  );
}

function CommentField({ comment, onSave, onClose, onSend, sendLabel, canSend, focusText }: {
  comment: string;
  onSave: (comment: string) => void;
  onClose: () => void;
  onSend: () => void;
  sendLabel: string;
  canSend: boolean;
  focusText: () => void;
}) {
  const [value, setValue] = useState(comment);
  const tooLong = value.length > CITATION_COMMENT_MAX;
  const done = useRef(false);
  const close = (save: boolean, then?: () => void) => {
    if (done.current || (save && tooLong)) return;
    done.current = true;
    if (save) onSave(value);
    else onClose();
    then?.();
  };
  return (
    <PopoverContent side="top" align="start" className="flex w-80 flex-col gap-1.5"
      onCloseAutoFocus={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        close(false, focusText);
      }}
      // A click elsewhere keeps what was typed, and the focus stays where the user clicked.
      onInteractOutside={(event) => {
        if (tooLong) event.preventDefault();
        else close(true);
      }}>
      <textarea aria-label={t('Comment on cited passage')} placeholder={t('Add an optional comment…')} rows={2} value={value}
        aria-invalid={tooLong || undefined}
        className="max-h-40 min-h-12 w-full resize-none rounded-lg bg-code px-2 py-1 text-sm field-sizing-content placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset aria-invalid:border-destructive"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (event.metaKey || event.ctrlKey) {
            if (canSend) close(true, onSend);
          } else close(true, focusText);
        }} />
      {tooLong && <p role="alert" className="text-xs text-destructive">{t('A comment can hold up to {CITATIONCOMMENTMAX} characters.', { CITATIONCOMMENTMAX: CITATION_COMMENT_MAX.toLocaleString('en-US') })}</p>}
      <div className="flex justify-end gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={() => close(false, focusText)}>{t('Cancel')}</Button>
        <Button type="button" variant="outline" size="xs" disabled={tooLong} onClick={() => close(true, focusText)}>{t('Save')}</Button>
        <Button type="button" size="xs" disabled={tooLong || !canSend} onClick={() => close(true, onSend)}>{sendLabel}</Button>
      </div>
    </PopoverContent>
  );
}

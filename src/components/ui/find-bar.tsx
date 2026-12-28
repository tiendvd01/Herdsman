import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, type RefObject } from 'react';
import { Button } from './button';
import { Input } from './input';
import { t } from '@/lib/i18n';

export function FindBar({ input, label, query, status, canNavigate, onChange, onMove, onClose }: {
  input: RefObject<HTMLInputElement>;
  label: string;
  query: string;
  status: string;
  canNavigate: boolean;
  onChange: (query: string) => void;
  onMove: (direction: number) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [input]);

  return (
    <div role="search" aria-label={label} className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border p-2"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === 'Enter' && event.target === input.current) {
          event.preventDefault();
          if (canNavigate) onMove(event.shiftKey ? -1 : 1);
        }
      }}>
      <Input ref={input} type="search" aria-label={label} placeholder={label}
        className="min-w-28 flex-1" value={query} onChange={(event) => onChange(event.target.value)} />
      <span role="status" className="px-1 text-xs tabular-nums text-muted-foreground">{status}</span>
      <Button type="button" variant="muted" size="icon-sm" aria-label={t('Previous match')} disabled={!canNavigate}
        onClick={() => onMove(-1)}><ChevronUp aria-hidden="true" /></Button>
      <Button type="button" variant="muted" size="icon-sm" aria-label={t('Next match')} disabled={!canNavigate}
        onClick={() => onMove(1)}><ChevronDown aria-hidden="true" /></Button>
      <Button type="button" variant="muted" size="icon-sm" aria-label={t('Close find')} onClick={onClose}><X aria-hidden="true" /></Button>
    </div>
  );
}

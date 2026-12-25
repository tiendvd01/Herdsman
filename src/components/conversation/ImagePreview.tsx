import { TruncatedText } from '@/components/ui/truncated-text';
import { useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export type ImageSelection = { src: string; label: string; trigger: HTMLButtonElement };

export function ImagePreview({ image, onClose }: { image: ImageSelection | null; onClose: () => void }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  return (
    <Dialog open={image !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {image && (
        <DialogContent
          className="w-[min(960px,calc(100%-32px))]"
          bodyClassName="p-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            image.trigger.focus({ preventScroll: true });
          }}
        >
          <DialogHeader title={<TruncatedText className="block truncate">{image.label}</TruncatedText>} />
          {failedSrc === image.src ? <p role="status">Image unavailable</p> : (
            <img
              src={image.src}
              alt={image.label}
              className="mx-auto min-h-0 max-w-full shrink object-contain"
              onError={() => setFailedSrc(image.src)}
            />
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

export function ImageThumbnail({ src, label, caption, className, imageClassName, onSelect }: {
  src: string;
  label: string;
  caption?: string;
  className?: string;
  imageClassName?: string;
  onSelect: (image: ImageSelection) => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (failedSrc === src) return <UnavailableImage label={label} />;
  return (
    <button
      type="button"
      aria-label={`View ${label}`}
      className={cn('inline-flex shrink-0 cursor-pointer overflow-hidden rounded-md border-[1.5px] border-edge focus-visible:outline-offset-1', className)}
      onClick={(event) => onSelect({ src, label, trigger: event.currentTarget })}
    >
      <img src={src} alt="" className={cn('object-cover', caption ? 'size-5 rounded-sm' : 'size-full', imageClassName)} onError={() => setFailedSrc(src)} />
      {caption && <TruncatedText className="max-w-[160px] truncate font-mono">{caption}</TruncatedText>}
    </button>
  );
}

export function UnavailableImage({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">
      <ImageIcon aria-hidden="true" className="size-4" /> {label}: Image unavailable
    </span>
  );
}

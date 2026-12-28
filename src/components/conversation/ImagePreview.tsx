import { TruncatedText } from '@/components/ui/truncated-text';
import { useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ZoomViewer } from './ZoomViewer';
import { t } from '@/lib/i18n';

export type ImageSelection = { src: string; label: string; trigger: HTMLButtonElement };

export function ImagePreview({ image, onClose }: { image: ImageSelection | null; onClose: () => void }) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!image) return null;
  return (
    <ZoomViewer
      open
      realSize
      title={<TruncatedText className="block truncate">{image.label}</TruncatedText>}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        image.trigger.focus({ preventScroll: true });
      }}
    >
      {failedSrc === image.src ? <p role="status">{t('Image unavailable')}</p> : (
        <img
          src={image.src}
          alt={image.label}
          draggable={false}
          className="max-w-none"
          // An SVG that names no size takes none here.
          onLoad={({ currentTarget: img }) => { if (!img.offsetWidth) img.width = img.naturalWidth; }}
          onError={() => setFailedSrc(image.src)}
        />
      )}
    </ZoomViewer>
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
      aria-label={t('View {label}', { label })}
      className={cn('inline-flex shrink-0 cursor-pointer overflow-hidden rounded-lg focus-visible:outline-offset-1', className)}
      onClick={(event) => onSelect({ src, label, trigger: event.currentTarget })}
    >
      <img src={src} alt="" className={cn('object-cover', caption ? 'size-5 rounded-sm' : 'size-full', imageClassName)} onError={() => setFailedSrc(src)} />
      {caption && <TruncatedText className="max-w-[160px] truncate font-mono">{caption}</TruncatedText>}
    </button>
  );
}

export function UnavailableImage({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-lg bg-surface px-2 py-1 text-xs text-muted-foreground">
      <ImageIcon aria-hidden="true" className="size-4" /> {t('{label}: Image unavailable', { label })}
    </span>
  );
}

import * as React from 'react';
import * as A from '@radix-ui/react-alert-dialog';
import { Button } from './button';
import { t } from '@/lib/i18n';

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = t('Confirm'),
  destructive,
  busy,
  onConfirm,
  onCloseAutoFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCloseAutoFocus?: React.ComponentProps<typeof A.Content>['onCloseAutoFocus'];
  children?: React.ReactNode;
}) {
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-50 bg-scrim" />
        <A.Content onCloseAutoFocus={onCloseAutoFocus} className="glass fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100%_-_2rem)] w-[min(460px,calc(100%-32px))] flex-col overflow-hidden rounded-3xl">
          <div className="flex min-h-0 scroll-py-2 flex-col gap-4 overflow-y-auto p-6">
          <div className="flex flex-col gap-1.5">
            <A.Title className="text-lg leading-tight font-bold">{title}</A.Title>
            {description ? <A.Description className="text-sm text-muted-foreground">{description}</A.Description> : <A.Description />}
          </div>
          {children}
          <div className="flex justify-end gap-2 pt-1">
            <A.Cancel asChild>
              <Button variant="outline">{t('Cancel')}</Button>
            </A.Cancel>
            <Button
              variant={destructive ? 'destructive' : 'default'}
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                onConfirm();
              }}
            >
              {busy ? t('Working…') : confirmLabel}
            </Button>
          </div>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}

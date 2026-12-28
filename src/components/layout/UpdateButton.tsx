import { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { checkForUpdate, downloadUpdate, restartToUpdate, useUpdateStore } from '@/stores/useUpdateStore';
import { t } from '@/lib/i18n';

const BUSY = { checking: 'Checking…', downloading: 'Downloading…', restarting: 'Restarting…' } as const;

/** The next step to a newer version of the app. */
export const UpdateButton = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof Button>>(function UpdateButton(props, ref) {
  const { step, update } = useUpdateStore();
  const busy = step === 'checking' || step === 'downloading' || step === 'restarting';
  const [label, run] = step === 'ready' ? [t('Restart to Update'), restartToUpdate]
    : update ? [t('Update to v{version}', { version: update.version }), downloadUpdate]
    : [t('Check for Updates'), checkForUpdate];
  return (
    <Button ref={ref} {...props} disabled={busy} onClick={() => void run()}>
      {busy && <Spinner data-icon="inline-start" />}{busy ? t(BUSY[step]) : label}
    </Button>
  );
});

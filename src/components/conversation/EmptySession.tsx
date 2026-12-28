
import { t } from '@/lib/i18n';// Waiting for the first prompt of a newly created session.
// Blank for a session: keeps the composer pinned to the bottom.
export function EmptySession({ sideChat }: { sideChat: boolean }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-8 text-center text-sm text-muted-foreground">
      {sideChat && <p className="max-w-72">{t('Claude knows the conversation so far. Nothing from here is added to it.')}</p>}
    </div>
  );
}

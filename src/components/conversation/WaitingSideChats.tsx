import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { useSideChats } from '@/lib/queries';
import { useWaitingSideChats } from '@/lib/sessions';
import type { SessionStatus } from '@/lib/types';
import { usePanelShows } from '@/lib/useLayoutWidths';
import { tabOnView, usePanelStore } from '@/stores/usePanelStore';
import { COLUMN } from './MessageList';
import { t } from '@/lib/i18n';

/** Above the message box: something needs the user that nothing else on view tells. */
export function AttentionChip({ status, onClick, children }: { status: SessionStatus; onClick: () => void; children: ReactNode }) {
  return (
    <div className={`${COLUMN} flex shrink-0 justify-center pb-2`}>
      <Button variant="glass" size="xs" className="shrink-0 after:inset-ring after:inset-ring-attention/45 appear" onClick={onClick}>
        <StatusDot status={status} label="" className="size-5!" />
        {children}
      </Button>
    </div>
  );
}

/** Above the message box of a session: a side chat waits for the user where they do not see it. */
export function WaitingSideChats({ sessionId }: { sessionId: string }) {
  const waiting = useWaitingSideChats(sessionId);
  const { data: chats = [] } = useSideChats();
  const active = usePanelStore((s) => tabOnView(s.panels[sessionId]));
  const shows = usePanelShows();
  const [next] = waiting.filter(({ id }) => !shows || id !== active);
  if (!next) return null;
  const count = chats.filter(({ side_of }) => side_of === sessionId).length;
  return (
    <AttentionChip status="blocked" onClick={() => usePanelStore.getState().openSideChat(sessionId, { kind: 'side', id: next.id })}>
      {count === 1 ? t('A side chat waits for you') : waiting.length === 1 ? t('{count} side chats · 1 waits for you', { count })
        : t('{count} side chats · {waiting} wait for you', { count, waiting: waiting.length })}
    </AttentionChip>
  );
}

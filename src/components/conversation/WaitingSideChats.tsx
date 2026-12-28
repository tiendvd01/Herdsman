import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { useSideChats } from '@/lib/queries';
import { useWaitingSideChats } from '@/lib/sessions';
import { usePanelShows } from '@/lib/useLayoutWidths';
import { tabOnView, usePanelStore } from '@/stores/usePanelStore';
import { COLUMN } from './MessageList';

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
    <div className={`${COLUMN} flex shrink-0 justify-center pb-2`}>
      <Button variant="glass" size="xs" className="shrink-0 after:inset-ring after:inset-ring-attention/45 appear"
        onClick={() => usePanelStore.getState().openSideChat(sessionId, { kind: 'side', id: next.id })}>
        <StatusDot status="blocked" label="" className="size-5!" />
        {count === 1 ? 'A side chat waits for you' : `${count} side chats · ${waiting.length} ${waiting.length === 1 ? 'waits' : 'wait'} for you`}
      </Button>
    </div>
  );
}

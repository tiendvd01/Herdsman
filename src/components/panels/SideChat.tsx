// A side chat: a conversation of its own beside a session, which it knows up to the time it was opened.
import { useQuery } from '@tanstack/react-query';
import { SessionView } from '@/components/conversation/SessionView';
import { Spinner } from '@/components/ui/spinner';
import { api, errCode, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useSeen } from '@/lib/sessions';
import { usePanelStore, type SideTab } from '@/stores/usePanelStore';

/** The session of a tab, also of one that was closed and brought back. */
export const useSideChat = ({ id, starting }: SideTab) =>
  useQuery({ queryKey: qk.session(id), queryFn: () => api.sessionGet(id), enabled: !starting });

export function SideChat({ view, tab, visible }: { view: string; tab: SideTab; visible: boolean }) {
  const { data: chat, error } = useSideChat(tab);
  useSeen(chat, visible);
  if (!chat) {
    return (
      <div role={error ? 'alert' : 'status'} className="flex flex-1 items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        {error ? (errCode(error) === 'not_found' ? 'This side chat no longer exists.' : errMsg(error)) : <><Spinner /> Reading the conversation so far…</>}
      </div>
    );
  }
  return <SessionView key={chat.id} session={chat} visible={visible} first={tab.first}
    onFirst={() => usePanelStore.getState().replaceSideChat(view, tab.id, { kind: 'side', id: tab.id })} />;
}

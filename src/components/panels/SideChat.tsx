// A side chat: a conversation of its own beside a session, which it knows up to the time it was opened.
import { useQuery } from '@tanstack/react-query';
import { SessionView } from '@/components/conversation/SessionView';
import { Spinner } from '@/components/ui/spinner';
import { api, errCode, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { useSeen } from '@/lib/sessions';
import { usePanelStore, type SideTab, type WorkerTab } from '@/stores/usePanelStore';
import { t } from '@/lib/i18n';

/** The session of a tab, also of one that was closed and brought back. */
export const useSideChat = ({ id, starting }: Pick<SideTab, 'id' | 'starting'>) =>
  useQuery({ queryKey: qk.session(id), queryFn: () => api.sessionGet(id), enabled: !starting });

export function SideChat({ view, tab, visible }: { view: string; tab: SideTab; visible: boolean }) {
  const { data: chat, error } = useSideChat(tab);
  useSeen(chat, visible);
  if (!chat) {
    return (
      <div role={error ? 'alert' : 'status'} className="flex flex-1 items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        {error ? (errCode(error) === 'not_found' ? t('This side chat no longer exists.') : errMsg(error)) : <><Spinner /> {t('Reading the conversation so far…')}</>}
      </div>
    );
  }
  return <SessionView key={chat.id} session={chat} visible={visible} first={tab.first}
    onFirst={() => usePanelStore.getState().replaceSideChat(view, tab.id, { kind: 'side', id: tab.id })} />;
}

/** A worker beside the session that started it, the view. */
export function WorkerBeside({ view, tab, visible }: { view: string; tab: WorkerTab; visible: boolean }) {
  const { data: worker, error } = useSideChat(tab);
  useSeen(worker, visible);
  if (!worker) {
    return (
      <div role={error ? 'alert' : 'status'} className="flex flex-1 items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        {error ? (errCode(error) === 'not_found' ? t('This worker no longer exists.') : errMsg(error)) : <Spinner label={t('Opening the worker')} />}
      </div>
    );
  }
  return <SessionView key={worker.id} session={worker} visible={visible} beside={view} />;
}

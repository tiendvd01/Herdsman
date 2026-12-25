import { useShallow } from 'zustand/react/shallow';
import type { UserQuestion } from '@/lib/types';
import { useSessionStore, type PermissionReq } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';

/** Whether the message box answers this request. A secret needs a field that hides it. */
export const isForMessageBox = ({ tool, input }: PermissionReq) =>
  tool === 'UserQuestion' && !(input.questions as UserQuestion[]).some(({ isSecret }) => isSecret);

/** What the message box of a session can answer: first the questions that the agent waits for, then the ones that it asked on the side.
 * Nothing is known while the session loads or cannot be read. */
export function useOpenQuestions(sessionId: string) {
  const skipped = useUiStore((s) => s.skippedQuestions[sessionId] ?? 0);
  return useSessionStore(useShallow((s) => {
    const view = s.sessions[sessionId];
    if (!view?.synced || view.error) return;
    return [...(view.closed ? [] : view.pending.filter(isForMessageBox)), ...(view.asked ?? []).filter(({ seq }) => seq > skipped)];
  }));
}

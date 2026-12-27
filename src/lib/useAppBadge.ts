import { useEffect } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useUiStore, waitingSessions } from '@/stores/useUiStore';
import { useSessionList, useSideChats } from './queries';

/** The number at the app icon: the threads that the shortcut to the next waiting one goes through, and what is unread from GitHub. */
export function useAppBadge(unread: number) {
  const { data: sessions } = useSessionList();
  const { data: sideChats } = useSideChats();
  const count = unread + useUiStore((s) => waitingSessions(sessions, sideChats, s).length);
  useEffect(() => {
    if (isTauri()) void getCurrentWindow().setBadgeCount(count || undefined).catch(console.error);
  }, [count]);
}

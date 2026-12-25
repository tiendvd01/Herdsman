import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type InboxItem } from '@/lib/api';
import { IS_MAC } from '@/lib/platform';
import { useUiStore } from '@/stores/useUiStore';

type Item = Pick<InboxItem, 'repository' | 'number'>;

export function itemKey({ repository, number }: Item) {
  return `${repository}#${number}`;
}

/** What GitHub notified the user about. `notify` tells macOS about what is new since the last read. */
export function useInbox<T extends InboxItem>(name: string, list: (account: string | null) => Promise<T[]>, notify?: (item: T) => Promise<unknown>) {
  const account = useUiStore((state) => state.githubAccount);
  const query = useQuery({
    queryKey: [name, account],
    queryFn: () => list(account),
    enabled: isTauri(),
    retry: false,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const previous = useRef<{ account: typeof account; at: number; updates: Map<string, string> }>();
  const items = query.data;
  const readAt = query.dataUpdatedAt;
  useEffect(() => {
    if (!notify || !IS_MAC || !items) return;
    const last = previous.current;
    const sameAccount = last?.account === account;
    const updates = sameAccount ? new Map(last.updates) : new Map<string, string>();
    for (const item of items) {
      // A new project or account brings old items, which are not news. GitHub can take minutes to list one.
      const recent = !!last && Date.parse(item.actedAt) > last.at - 10 * 60_000;
      if (sameAccount && recent && item.unread && updates.get(item.threadId) !== item.actedAt) {
        notify(item).catch((error) => console.error('Could not send a GitHub notification', error));
      }
      updates.set(item.threadId, item.actedAt);
    }
    previous.current = { account, at: readAt, updates };
  }, [account, items, notify, readAt]);
  return query;
}

/** The unread flag of the items of `useInbox`, that all views share. */
export function useInboxRead<T extends InboxItem>(name: string, items: T[] | undefined) {
  const queryKey = [name, useUiStore((state) => state.githubAccount)];
  const qc = useQueryClient();
  // GitHub has no API to mark a notification unread, so "Mark as unread" is kept locally, by `itemKey`.
  const storageKey = `herdsman-${name}-unread`;
  const [local, setLocal] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storageKey) ?? '[]'));
    } catch {
      return new Set();
    }
  });
  const byKey = new Map(items?.map((item) => [itemKey(item), item]));
  function setLocally(changed: Item[], unread: boolean) {
    setLocal((old) => {
      const next = new Set(old);
      for (const key of changed.map(itemKey)) {
        if (unread) next.add(key);
        else next.delete(key);
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // Without storage the marks last until the app closes.
      }
      return next;
    });
  }
  const isUnread = (item: Item) => !!byKey.get(itemKey(item))?.unread || local.has(itemKey(item));
  async function markRead(read: Item[]) {
    setLocally(read, false);
    const unread = read.flatMap((item) => byKey.get(itemKey(item)) ?? []).filter((item) => item.unread);
    if (!unread.length) return;
    await qc.cancelQueries({ queryKey });
    const threads = new Set(unread.map(({ threadId }) => threadId));
    qc.setQueryData<T[]>(queryKey, (old) => old?.map((item) => threads.has(item.threadId) ? { ...item, unread: false } : item));
    try {
      // One after the other, because each one starts a process.
      for (const { account, threadId } of unread) await api.issueMentionMarkRead(account, threadId);
    } catch (error) {
      toast(errMsg(error), 'error');
      void qc.invalidateQueries({ queryKey });
    }
  }
  const markUnread = (items: Item[]) => setLocally(items, true);
  return {
    find: (item: Item) => byKey.get(itemKey(item)),
    isUnread,
    markRead,
    markUnread,
    toggle: (item: Item) => isUnread(item) ? void markRead([item]) : markUnread([item]),
  };
}

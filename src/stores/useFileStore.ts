// The drawer beside the conversation. Each session has one item in it, and so have the new session chats of a project together (the view).
import { create } from 'zustand';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type GitIndexArea, type ProjectFileDocument } from '@/lib/api';
import { folderName } from '@/lib/sessions';
import type { Folder, FolderRef } from '@/lib/types';

export type FilePosition = { line: number; column?: number };

export interface FileItem {
  kind: 'file';
  id: string;
  /** null for a file that was opened by its path, without a project. */
  folder: FolderRef | null;
  path: string;
  name: string;
  document?: ProjectFileDocument;
  draft?: string;
  loadError?: string;
  saving?: boolean;
  /** Shows Markdown as it reads instead of its source. */
  preview?: boolean;
  position?: FilePosition;
}

export type DiffTarget =
  | { commit: { id: string; shortId: string; original?: string }; base?: never; area?: never }
  | { commit?: never; base: { ref: string; label: string; original?: string }; area?: never }
  | { commit?: never; base?: never; area: GitIndexArea };

export type ChangesItem = DiffTarget & { kind: 'changes'; id: string; folder: Folder; path: string; name: string };

export type DrawerItem =
  | FileItem
  | ChangesItem
  | { kind: 'neovim'; id: string; folder: Folder; address: string }
  | { kind: 'log'; id: string };

export const isDirty = (item: DrawerItem | undefined) =>
  item?.kind === 'file' && item.document !== undefined && item.draft !== item.document.text;

interface FileState {
  items: Record<string, DrawerItem | undefined>;
  /** Changes whenever the user opens something, so that the drawer takes the focus then and only then. */
  opened: { view: string } | null;
  /** Edits that the user has to save or discard before `then` goes on. */
  question: { view: string; then: () => void } | null;
  /** Runs `then` once the file in the drawer of this view has no unsaved edits. Cancelling changes nothing. */
  leave: (view: string, then: () => void) => void;
  openFile: (view: string, folder: FolderRef | null, path: string, position?: FilePosition) => Promise<void>;
  openSessionFile: (sessionId: string, reference: string, isCurrent: () => boolean, position?: FilePosition) => Promise<void>;
  openChanges: (view: string, folder: Folder, path: string, target: DiffTarget) => void;
  openNeovim: (view: string, folder: Folder, address: string) => void;
  openLog: (view: string) => void;
  close: (view: string) => void;
  /** Closes the drawer without a question: its session is closed, or what it showed has ended. */
  release: (view: string) => void;
  refresh: (view: string) => Promise<void>;
  setPreview: (view: string, preview: boolean) => void;
  edit: (view: string, draft: string) => void;
  save: (view: string) => Promise<void>;
}

export const useFileStore = create<FileState>((set, get) => {
  const reads = new WeakMap<FileItem, Promise<void>>();

  function patch(view: string, id: string, values: Partial<FileItem>) {
    set(({ items }) => {
      const item = items[view];
      return item?.kind === 'file' && item.id === id ? { items: { ...items, [view]: { ...item, ...values } } } : {};
    });
  }

  function put(view: string, item?: DrawerItem) {
    set(({ items }) => ({ items: { ...items, [view]: item }, ...(item && { opened: { view } }) }));
    if (item?.kind === 'file' && !item.document) void get().refresh(view);
  }

  function replace(view: string, item?: DrawerItem) {
    get().leave(view, () => {
      const current = get().items[view];
      if (current?.kind !== 'neovim') return put(view, item);
      // Neovim ends with the drawer. It refuses to while it has unsaved buffers, and says so.
      api.folderTerminalStop(current.folder, current.address).then(() => {
        const now = get().items[view];
        if (!now || now === current) put(view, item);
      }, (error) => toast(errMsg(error), 'error'));
    });
  }

  return {
    items: {},
    opened: null,
    question: null,
    leave: (view, then) => {
      const item = get().items[view];
      if (item?.kind === 'file' && item.saving) toast(`Wait until ${item.name} is saved.`, 'error');
      else if (isDirty(item)) set({ question: { view, then } });
      else then();
    },
    openFile: async (view, folder, path, position) => {
      const current = get().items[view];
      if (current?.kind === 'file' && current.path === path) {
        set({ opened: { view } });
        await get().refresh(view);
        if (position) patch(view, current.id, { position, preview: false });
        return;
      }
      replace(view, { kind: 'file', id: crypto.randomUUID(), folder, path, name: folderName(path), position });
      await get().refresh(view);
    },
    openSessionFile: async (sessionId, reference, isCurrent, position) => {
      const before = get().items[sessionId];
      const { projectId, path, document } = await api.sessionFileRead(sessionId, reference, true);
      if (!isCurrent()) return;
      const current = get().items[sessionId];
      if (current?.kind === 'file' && current.path === path) {
        const untouched = current === before && !current.saving && !isDirty(current);
        patch(sessionId, current.id, {
          ...(untouched && { document, draft: document.text, loadError: undefined }),
          ...(position && { position, preview: false }),
        });
        set({ opened: { view: sessionId } });
        return;
      }
      replace(sessionId, {
        kind: 'file', id: crypto.randomUUID(), folder: { projectId, sessionId }, path, name: folderName(path),
        document, draft: document.text, position,
      });
    },
    openChanges: (view, folder, path, target) =>
      replace(view, { kind: 'changes', id: crypto.randomUUID(), folder, path, name: folderName(path), ...target }),
    openNeovim: (view, folder, address) => {
      const current = get().items[view];
      if (current?.kind === 'neovim' && current.address === address) set({ opened: { view } });
      else replace(view, { kind: 'neovim', id: crypto.randomUUID(), folder, address });
    },
    openLog: (view) => {
      if (get().items[view]?.kind === 'log') set({ opened: { view } });
      else replace(view, { kind: 'log', id: crypto.randomUUID() });
    },
    close: (view) => replace(view),
    release: (view) => put(view),
    refresh: (view) => {
      const item = get().items[view];
      if (item?.kind !== 'file' || item.saving || isDirty(item)) return Promise.resolve();
      const pending = reads.get(item);
      if (pending) return pending;

      // Edits and a newer read that came meanwhile stay.
      const settle = (values: Partial<FileItem>) => { if (get().items[view] === item) patch(view, item.id, values); };
      const read = (async () => {
        try {
          const document = !item.folder || item.path.startsWith('/')
            ? await api.absoluteFileRead(item.path)
            : await api.projectFileRead(item.folder, item.path);
          if (document.text !== item.document?.text || document.writable !== item.document?.writable || item.loadError) {
            settle({ document, draft: document.text, loadError: undefined });
          }
        } catch (error) {
          settle({ loadError: errMsg(error) });
        }
      })();
      reads.set(item, read);
      return read.finally(() => reads.delete(item));
    },
    setPreview: (view, preview) => {
      const item = get().items[view];
      if (item) patch(view, item.id, { preview });
    },
    edit: (view, draft) => {
      const item = get().items[view];
      if (item) patch(view, item.id, { draft });
    },
    save: async (view) => {
      const file = get().items[view];
      if (file?.kind !== 'file' || !file.folder || !file.document?.writable || !isDirty(file) || file.saving || file.draft === undefined) return;
      const { id, folder, path, draft, document } = file;
      patch(view, id, { saving: true });
      try {
        await api.projectFileSave(folder, path, document.text, draft);
        patch(view, id, { document: { ...document, text: draft } });
      } finally {
        patch(view, id, { saving: false });
      }
    },
  };
});

import { create } from 'zustand';
import { api, errMsg, type GitIndexArea, type ProjectFileDocument } from '@/lib/api';

export type FilePosition = { line: number; column?: number };

export interface FileTab {
  id: string;
  openedId?: string;
  projectId: string;
  workspaceId?: string;
  /** Workspace showing the tab, independent of the file system root. */
  tabWorkspaceId?: string;
  path: string;
  name: string;
  document?: ProjectFileDocument;
  draft?: string;
  loadError?: string;
  saving?: boolean;
  position?: FilePosition;
}

export type DiffTarget =
  | { commit: { id: string; shortId: string; original?: string }; base?: never; area?: never }
  | { commit?: never; base: { ref: string; label: string; original?: string }; area?: never }
  | { commit?: never; base?: never; area: GitIndexArea };

export type DiffTab = DiffTarget & {
  id: string;
  openedId?: string;
  projectId: string;
  workspaceId: string;
  path: string;
  name: string;
};

export const isDirty = (file: FileTab) => file.document !== undefined && file.draft !== file.document.text;

interface FileState {
  tabs: FileTab[];
  diffs: DiffTab[];
  openDiff: (projectId: string, workspaceId: string, path: string, target: DiffTarget) => void;
  closeDiff: (id: string) => void;
  active: Record<string, string | undefined>;
  open: (project: { id: string }, path: string, name: string, workspaceId?: string, position?: FilePosition, tabWorkspaceId?: string) => Promise<void>;
  openSessionFile: (sessionId: string, path: string, isCurrent: () => boolean, position?: FilePosition, allowExternal?: boolean, tabWorkspaceId?: string) => Promise<void>;
  moveWorkspace: (workspaceId: string, projectId: string, scopeProjectFiles: boolean) => void;
  activate: (scope: string, id?: string) => Promise<void>;
  refresh: (id: string) => void;
  previews: Record<string, boolean | undefined>;
  setPreview: (id: string, preview: boolean) => void;
  edit: (id: string, draft: string) => void;
  save: (id: string) => Promise<void>;
  close: (id: string) => void;
}

export const useFileStore = create<FileState>((set, get) => {
  function update(id: string, apply: (file: FileTab) => FileTab) {
    set((state) => ({ tabs: state.tabs.map((file) => file.id === id ? apply(file) : file) }));
  }

  const reads = new WeakMap<FileTab, Promise<void>>();

  function refresh(tab: FileTab) {
    if (tab.saving || isDirty(tab)) return;
    const pending = reads.get(tab);
    if (pending) return pending;

    const settle = (patch: Partial<FileTab>) => update(tab.id, (file) => file === tab ? { ...file, ...patch } : file);
    const read = (async () => {
      try {
        const scope = tab.workspaceId ? [tab.workspaceId] as const : [] as const;
        const document = tab.path.startsWith('/')
          ? await api.absoluteFileRead(tab.path)
          : await api.projectFileRead(tab.projectId, tab.path, ...scope);
        if (document.text !== tab.document?.text || document.writable !== tab.document?.writable || tab.loadError) {
          settle({ document, draft: document.text, loadError: undefined });
        }
      } catch (error) {
        settle({ loadError: errMsg(error) });
      }
    })();
    reads.set(tab, read);
    return read.finally(() => reads.delete(tab));
  }

  return {
    tabs: [],
    diffs: [],
    moveWorkspace: (workspaceId, projectId, scopeProjectFiles) => {
      set((state) => ({
        tabs: state.tabs.map((file) => {
          if (file.workspaceId === workspaceId) return { ...file, projectId };
          if (file.tabWorkspaceId !== workspaceId) return file;
          if (file.path.startsWith('/')) return { ...file, projectId };
          return scopeProjectFiles && !file.workspaceId ? { ...file, projectId, workspaceId } : file;
        }),
        diffs: state.diffs.map((diff) => diff.workspaceId === workspaceId ? { ...diff, projectId } : diff),
      }));
      for (const file of get().tabs) {
        if ((file.workspaceId === workspaceId || file.tabWorkspaceId === workspaceId)
          && file.projectId === projectId && !file.document) void refresh(file);
      }
    },
    previews: {},
    setPreview: (id, preview) => set((state) => ({ previews: { ...state.previews, [id]: preview } })),
    openDiff: (projectId, workspaceId, path, target) => set((state) => {
      const { commit, base, area } = target;
      const id = JSON.stringify(commit ? ['commit-diff', workspaceId, commit.id, path]
        : base ? ['branch-diff', workspaceId, base.ref, path]
        : ['git-index-diff', workspaceId, area, path]);
      const tab = { id, openedId: crypto.randomUUID(), projectId, workspaceId, path, name: path.slice(path.lastIndexOf('/') + 1), ...target };
      return {
        diffs: state.diffs.some((diff) => diff.id === id) ? state.diffs : [...state.diffs, tab],
        active: { ...state.active, [workspaceId]: id },
      };
    }),
    closeDiff: (id) => set((state) => {
      const tab = state.diffs.find((diff) => diff.id === id);
      if (!tab) return state;
      return {
        diffs: state.diffs.filter((diff) => diff.id !== id),
        active: state.active[tab.workspaceId] === id
          ? { ...state.active, [tab.workspaceId]: undefined }
          : state.active,
      };
    }),
    active: {},
    activate: async (scope, id) => {
      set((state) => ({ active: { ...state.active, [scope]: id } }));
      const tab = get().tabs.find((file) => file.id === id);
      if (tab && (tab.document || tab.loadError)) await refresh(tab);
    },
    open: async (project, path, name, workspaceId, position, tabWorkspaceId = workspaceId) => {
      const projectId = project.id;
      const scope = tabWorkspaceId ?? projectId;
      const existing = get().tabs.find((file) => file.projectId === projectId && file.path === path
        && file.tabWorkspaceId === tabWorkspaceId && file.workspaceId === workspaceId);
      if (existing) {
        const { id } = existing;
        if (!position) return get().activate(scope, id);
        await Promise.all([reads.get(existing), get().activate(scope, id)]);
        update(id, (file) => file.openedId === existing.openedId ? { ...file, position } : file);
        return;
      }
      const id = crypto.randomUUID();
      const tab = { id, openedId: id, projectId, workspaceId, tabWorkspaceId, path, name, position };
      set((state) => ({ tabs: [...state.tabs, tab], active: { ...state.active, [scope]: id } }));
      await refresh(tab);
    },
    openSessionFile: async (sessionId, reference, isCurrent, position, allowExternal, tabWorkspaceId) => {
      const previousTabs = get().tabs;
      const { projectId, path, document } = await api.sessionFileRead(sessionId, reference, allowExternal);
      if (!isCurrent()) return;
      const scope = tabWorkspaceId ?? projectId;
      set((state) => {
        const existing = state.tabs.find((file) => file.projectId === projectId && file.path === path
          && file.tabWorkspaceId === tabWorkspaceId && !file.workspaceId);
        const id = existing?.id ?? crypto.randomUUID();
        const active = { ...state.active, [scope]: id };
        if (existing?.document) {
          const refresh = previousTabs.includes(existing) && !existing.saving && !isDirty(existing);
          const tab = {
            ...existing,
            ...(refresh ? { document, draft: document.text, loadError: undefined } : {}),
            ...(position ? { position } : {}),
          };
          return { active, tabs: state.tabs.map((file) => file === existing ? tab : file),
            ...(position && { previews: { ...state.previews, [id]: false } }) };
        }
        const tab = {
          id, openedId: existing?.openedId ?? id, projectId, tabWorkspaceId, path,
          name: path.slice(path.lastIndexOf('/') + 1), document, draft: document.text, position,
        };
        const tabs = existing
          ? state.tabs.map((file) => file === existing ? tab : file)
          : [...state.tabs, tab];
        return { active, tabs };
      });
    },
    refresh: (id) => {
      const tab = get().tabs.find((file) => file.id === id);
      if (tab) void refresh(tab);
    },
    edit: (id, draft) => update(id, (file) => ({ ...file, draft })),
    save: async (id) => {
      const file = get().tabs.find((item) => item.id === id);
      if (!file?.document?.writable || !isDirty(file) || file.saving || file.draft === undefined) return;
      const { draft, document } = file;
      update(id, (item) => ({ ...item, saving: true }));
      try {
        const scope = file.workspaceId ? [file.workspaceId] as const : [] as const;
        await api.projectFileSave(file.projectId, file.path, document.text, draft, ...scope);
        update(id, (item) => ({ ...item, document: { ...document, text: draft } }));
      } finally {
        update(id, (item) => ({ ...item, saving: false }));
      }
    },
    close: (id) => set((state) => {
      const file = state.tabs.find((item) => item.id === id);
      if (!file || file.saving) return state;
      const tabs = state.tabs.filter((item) => item.id !== id);
      const previews = { ...state.previews };
      delete previews[id];
      const scope = file.tabWorkspaceId ?? file.projectId;
      const active = state.active[scope] === id
        ? { ...state.active, [scope]: [...tabs].reverse().find((item) => (item.tabWorkspaceId ?? item.projectId) === scope)?.id }
        : state.active;
      return { tabs, active, previews };
    }),
  };
});

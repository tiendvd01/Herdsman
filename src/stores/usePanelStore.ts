// The tabs of the side panel. Each session has its own, and so have the new session chats of a project together (the view).
import type { StateEffect } from '@codemirror/state';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { toast } from '@/components/ui/toast';
import { api, errMsg, type GitIndexArea, type ProjectFileDocument } from '@/lib/api';
import { folderName } from '@/lib/sessions';
import type { Folder, FolderRef } from '@/lib/types';
import type { Task } from '@/components/conversation/SessionTasks';
import { newSessionKey, panelShows, useUiStore } from './useUiStore';
import { t } from '@/lib/i18n';

export type FilePosition = { line: number; column?: number };

/** Where the reader left a file: the editor with its selection and its history, and how far it and the preview are scrolled. */
export interface FilePlace {
  editor: unknown;
  scroll: StateEffect<unknown>;
  preview?: number;
}

export interface FileTab {
  kind: 'file';
  id: string;
  /** null for a file that was opened by its path, without a project. */
  folder: FolderRef | null;
  /** The worker beside this session that named the file. It has a folder of its own, where a file can have the same path. */
  worker?: string;
  /** The folder of the skill that this file belongs to. `path` is absolute then, and `folder` is the project whose skills are on view. */
  skill?: string;
  /** A file of the Memory screen. `path` is absolute then, and `folder` is the project, or null for the memory of all projects. */
  memory?: boolean;
  path: string;
  name: string;
  /** The next file takes the place of this one, until the user keeps it. */
  temporary?: boolean;
  /** Shows Markdown as it reads instead of its source. */
  preview?: boolean;
  document?: ProjectFileDocument;
  draft?: string;
  loadError?: string;
  saving?: boolean;
  position?: FilePosition;
  place?: FilePlace;
}

/** What the Diff tab compares. */
export type DiffScope =
  | { kind: 'uncommitted' }
  /** What the branch changed since it left `base`. An empty one means the default branch. */
  | { kind: 'branch'; base: string }
  | { kind: 'commit'; id: string; shortId: string; subject: string };

export interface DiffTab {
  kind: 'diff';
  id: 'diff';
  scope: DiffScope;
  /** The file to bring into view. */
  target?: { path: string; area: GitIndexArea };
}

export interface SideTab {
  kind: 'side';
  /** The ID of the side chat. Until there is one, the tab has an ID of its own. */
  id: string;
  /** The conversation is still copied. */
  starting?: boolean;
  /** What it does once it is on view: it starts its agent while the user writes, or it sends its draft. */
  first?: 'start' | 'send';
}

export interface WorkerTab {
  kind: 'worker';
  /** The ID of the worker's session. */
  id: string;
}

/** A subagent or a command in the background. */
export interface TaskTab {
  kind: 'task';
  /** The key of the task. */
  id: string;
  /** The session whose agent started it: that of the view, or a worker or side chat beside it. */
  sessionId: string;
  /** The task as it was when it was opened. Its session does not list it for ever. */
  task: Task;
}

export type PanelTab = FileTab | DiffTab | SideTab | WorkerTab | TaskTab | { kind: 'files'; id: 'files' } | { kind: 'log'; id: 'log' };

export interface Panel {
  tabs: PanelTab[];
  /** The ID of the tab on view. While a terminal is on view, that of the one that shows again after it. */
  active?: string;
  /**
   * A terminal is on view. Its tab is not one of these, because all sessions of the folder have it.
   * `revealed`: the panel was closed before.
   */
  terminal?: 'shown' | 'revealed';
}

/** The ID of the tab on view. None while a terminal is. */
export const tabOnView = (panel: Panel | undefined) => panel?.terminal ? undefined : panel?.active;

/** The view that has this folder, as `useView` names it. */
export const viewOf = ({ projectId, sessionId }: FolderRef) => sessionId ?? newSessionKey(projectId);

/** The view of the Skills screen for this project. It holds one file at a time, because it has no tabs. */
export const skillsView = (projectId: string) => `skills:${projectId}`;

/** The view of the Memory screen for this project, or for the memory of all projects. It holds one file at a time too. */
export const memoryView = (projectId?: string) => `memory:${projectId ?? ''}`;

export const isDirty = (tab: PanelTab | undefined) =>
  tab?.kind === 'file' && tab.document !== undefined && tab.draft !== tab.document.text;

/** Whether the user can lose what is in this tab when it closes now. */
export const isUnsaved = (tab: PanelTab) => isDirty(tab) || (tab.kind === 'file' && !!tab.saving);

/** Runs `then` once no file of any view has unsaved edits. Cancelling changes nothing. */
export function reviewFiles(then: () => void) {
  const { panels, leave } = usePanelStore.getState();
  const unsaved = Object.keys(panels).find((view) => panels[view]?.tabs.some(isUnsaved));
  if (unsaved === undefined) then();
  else leave(unsaved, () => reviewFiles(then));
}

/** Closes these tabs one after the other, until the user cancels a question about unsaved edits. */
export function closeTabs(view: string, [id, ...rest]: string[]) {
  if (id === undefined) return;
  const { close, leave } = usePanelStore.getState();
  leave(view, () => {
    close(view, id);
    closeTabs(view, rest);
  }, id);
}

interface PanelState {
  panels: Record<string, Panel | undefined>;
  /** The open folders in the tree of each folder, by its path. */
  expanded: Record<string, string[] | undefined>;
  setExpanded: (folder: string, expanded: string[]) => void;
  /** Changes whenever the user opens something, so that the panel takes the focus then and only then. */
  opened: { view: string } | null;
  /** Edits that the user has to save or discard before `then` goes on. */
  question: { view: string; id: string; then: () => void } | null;
  /** Runs `then` once no file of this view, or only the given one, has unsaved edits. Cancelling changes nothing. */
  leave: (view: string, then: () => void, id?: string) => void;
  openFile: (view: string, folder: FolderRef | null, path: string, position?: FilePosition) => Promise<void>;
  /** Opens what a session names. That of a side chat or a worker opens beside its session, the view. */
  openSessionFile: (sessionId: string, reference: string, isCurrent: () => boolean, position?: FilePosition, view?: string) => Promise<void>;
  /** Puts a file of a skill on view in the Skills screen, once the one before it has no unsaved edits. */
  openSkillFile: (projectId: string, skill: string, name?: string) => void;
  /** Puts a file on view in the Memory screen, in the same way. */
  openMemory: (projectId: string | undefined, path: string) => void;
  openFiles: (view: string) => void;
  /** Shows the changes that the tab showed last, or a file that is not committed yet. */
  openDiff: (view: string, target?: DiffTab['target']) => void;
  openLog: (view: string) => void;
  openSideChat: (view: string, tab: SideTab) => void;
  /** Shows a worker beside the session that started it. */
  openWorker: (view: string, id: string) => void;
  /** Shows a subagent or a command in the background. */
  openTask: (view: string, sessionId: string, task: Task) => void;
  /** Puts another state of a side chat into its tab. False when the user has closed the tab. */
  replaceSideChat: (view: string, id: string, tab: SideTab) => boolean;
  /** Shows a terminal in the view that has this folder. */
  showTerminal: (folder: Folder, address: string) => void;
  setScope: (view: string, scope: DiffScope) => void;
  /** Without an ID no tab is on view. */
  select: (view: string, id?: string) => void;
  /** A temporary tab stays from now on. */
  keep: (view: string, id: string) => void;
  close: (view: string, id: string) => void;
  /** Closes all tabs without a question: their session is closed. */
  release: (view: string) => void;
  refresh: (view: string, id: string) => Promise<void>;
  setPreview: (view: string, id: string, preview: boolean) => void;
  setPlace: (view: string, id: string, place: FilePlace) => void;
  edit: (view: string, id: string, draft: string) => void;
  save: (view: string, id: string) => Promise<void>;
}

export const usePanelStore = create<PanelState>()(persist((set, get) => {
  const reads = new WeakMap<FileTab, Promise<void>>();

  const fileOf = (view: string, matches: (file: FileTab) => boolean) =>
    get().panels[view]?.tabs.find((tab): tab is FileTab => tab.kind === 'file' && matches(tab));

  function patch(view: string, id: string, values: Partial<FileTab> | Partial<DiffTab>) {
    set(({ panels }) => {
      const panel = panels[view];
      return panel?.tabs.some((tab) => tab.id === id) ? { panels: { ...panels, [view]: {
        ...panel, tabs: panel.tabs.map((tab) => tab.id === id ? { ...tab, ...values } as PanelTab : tab),
      } } } : {};
    });
  }

  /** Puts a tab on view, in place of the one with its ID. A new file takes the place of the temporary one. */
  function show(view: string, tab: PanelTab) {
    set(({ panels }) => {
      const tabs = panels[view]?.tabs ?? [];
      const before = tabs.find(({ id }) => id === tab.id)
        ?? (tab.kind === 'file' ? tabs.find((other) => other.kind === 'file' && other.temporary) : undefined);
      return {
        panels: { ...panels, [view]: { tabs: before ? tabs.map((other) => other === before ? tab : other) : [...tabs, tab], active: tab.id } },
        opened: { view },
      };
    });
    useUiStore.getState().setRightOpen(true);
  }

  /** Puts a file on view in a screen that holds one at a time, once the one before it has no unsaved edits. */
  function showAlone(view: string, values: Pick<FileTab, 'folder' | 'skill' | 'memory' | 'path'>) {
    if (fileOf(view, (file) => file.path === values.path)) {
      set({ opened: { view } });
      return;
    }
    get().leave(view, () => {
      const id = crypto.randomUUID();
      set(({ panels }) => ({
        panels: { ...panels, [view]: { tabs: [{ kind: 'file', id, name: folderName(values.path), ...values }], active: id } },
        opened: { view },
      }));
      void get().refresh(view, id);
    });
  }

  return {
    panels: {},
    expanded: {},
    setExpanded: (folder, expanded) => set((s) => ({ expanded: { ...s.expanded, [folder]: expanded } })),
    opened: null,
    question: null,
    leave: (view, then, id) => {
      const file = fileOf(view, (tab) => (!id || tab.id === id) && isUnsaved(tab));
      if (!file) then();
      else if (file.saving) toast(t('Wait until {name} is saved.', { name: file.name }), 'error');
      // Another file with edits comes after this one.
      else set({ question: { view, id: file.id, then: () => get().leave(view, then, id) } });
    },
    openFile: async (view, folder, path, position) => {
      const current = fileOf(view, (file) => file.path === path && !file.worker);
      if (current) {
        show(view, current);
        await get().refresh(view, current.id);
        if (position) patch(view, current.id, { position, preview: false });
        return;
      }
      const id = crypto.randomUUID();
      show(view, { kind: 'file', id, folder, path, name: folderName(path), temporary: true, position });
      await get().refresh(view, id);
    },
    openSessionFile: async (sessionId, reference, isCurrent, position, view = sessionId) => {
      const before = get().panels[view]?.tabs;
      const { projectId, path, document } = await api.sessionFileRead(sessionId, reference, true);
      if (!isCurrent()) return;
      const worker = before?.some((tab) => tab.kind === 'worker' && tab.id === sessionId) ? sessionId : undefined;
      const current = fileOf(view, (file) => file.path === path && file.worker === worker);
      show(view, current ?? {
        kind: 'file', id: crypto.randomUUID(), folder: { projectId, sessionId }, worker, path, name: folderName(path), temporary: true,
        document, draft: document.text, position,
      });
      if (current) patch(view, current.id, {
        ...(before?.includes(current) && !isUnsaved(current) && { document, draft: document.text, loadError: undefined }),
        ...(position && { position, preview: false }),
      });
    },
    openSkillFile: (projectId, skill, name = 'SKILL.md') =>
      showAlone(skillsView(projectId), { folder: { projectId }, skill, path: `${skill}/${name}` }),
    openMemory: (projectId, path) =>
      showAlone(memoryView(projectId), { folder: projectId ? { projectId } : null, memory: true, path }),
    openFiles: (view) => show(view, { kind: 'files', id: 'files' }),
    openDiff: (view, target) => {
      const shown = get().panels[view]?.tabs.find((tab) => tab.kind === 'diff');
      show(view, { kind: 'diff', id: 'diff', scope: !target && shown?.kind === 'diff' ? shown.scope : { kind: 'uncommitted' }, target });
    },
    openLog: (view) => show(view, { kind: 'log', id: 'log' }),
    openSideChat: show,
    openWorker: (view, id) => show(view, { kind: 'worker', id }),
    openTask: (view, sessionId, task) => show(view, { kind: 'task', id: task.key, sessionId, task }),
    replaceSideChat: (view, id, tab) => {
      const panel = get().panels[view];
      if (!panel?.tabs.some((other) => other.id === id)) return false;
      set(({ panels }) => ({ panels: { ...panels, [view]: {
        ...panel, tabs: panel.tabs.map((other) => other.id === id ? tab : other), active: panel.active === id ? tab.id : panel.active,
      } } }));
      return true;
    },
    showTerminal: (folder, address) => {
      const view = viewOf(folder);
      const ui = useUiStore.getState();
      ui.selectTerminal(folder.path, address);
      set(({ panels }) => ({
        panels: { ...panels, [view]: { tabs: [], ...panels[view], terminal: panelShows(ui) ? panels[view]?.terminal ?? 'shown' : 'revealed' } },
        opened: { view },
      }));
      ui.setRightOpen(true);
    },
    setScope: (view, scope) => patch(view, 'diff', { scope, target: undefined }),
    select: (view, id) => set(({ panels }) => ({ panels: { ...panels, [view]: { tabs: panels[view]?.tabs ?? [], active: id } } })),
    keep: (view, id) => patch(view, id, { temporary: false }),
    close: (view, id) => get().leave(view, () => set(({ panels }) => {
      const { tabs = [], active, terminal } = panels[view] ?? {};
      const at = tabs.findIndex((tab) => tab.id === id);
      // A worker or a side chat takes its tasks along, which are read with its conversation.
      const others = tabs.filter((tab) => tab.id !== id && !(tab.kind === 'task' && tab.sessionId === id));
      return { panels: { ...panels, [view]: { tabs: others, active: active === id ? (others[at] ?? others[at - 1])?.id : active, terminal } } };
    }), id),
    release: (view) => set(({ panels: { [view]: _, ...panels } }) => ({ panels })),
    refresh: (view, id) => {
      const file = fileOf(view, (tab) => tab.id === id);
      if (!file || isUnsaved(file)) return Promise.resolve();
      const pending = reads.get(file);
      if (pending) return pending;

      // Edits and a newer read that came meanwhile stay.
      const settle = (values: Partial<FileTab>) => { if (fileOf(view, (tab) => tab === file)) patch(view, id, values); };
      const read = (async () => {
        try {
          const document = file.memory ? await api.memoryRead(file.folder?.projectId, file.path)
            : file.skill ? await api.skillFileRead(file.folder!.projectId, file.path) : !file.folder || file.path.startsWith('/')
            ? await api.absoluteFileRead(file.path)
            : await api.projectFileRead(file.folder, file.path);
          if (document.text !== file.document?.text || document.writable !== file.document?.writable || file.loadError) {
            settle({ document, draft: document.text, loadError: undefined });
          }
        } catch (error) {
          settle({ loadError: errMsg(error) });
        }
      })();
      reads.set(file, read);
      return read.finally(() => reads.delete(file));
    },
    setPreview: (view, id, preview) => patch(view, id, { preview }),
    setPlace: (view, id, place) => patch(view, id, { place, position: undefined }),
    edit: (view, id, draft) => patch(view, id, { draft, temporary: false }),
    save: async (view, id) => {
      const file = fileOf(view, (tab) => tab.id === id);
      if (!file?.document?.writable || !isDirty(file) || file.saving || file.draft === undefined) return;
      const { folder, path, draft, document } = file;
      patch(view, id, { saving: true });
      try {
        if (file.memory) await api.memorySave(folder?.projectId, path, document.text, draft);
        else if (file.skill) await api.skillFileSave(folder!.projectId, path, document.text, draft);
        else if (!folder || path.startsWith('/')) await api.absoluteFileSave(path, document.text, draft);
        else await api.projectFileSave(folder, path, document.text, draft);
        patch(view, id, { document: { ...document, text: draft } });
      } finally {
        patch(view, id, { saving: false });
      }
    },
  };
}, {
  name: 'herdsman-panel',
  // Files are read again, and the app asks about unsaved edits before it quits.
  partialize: ({ panels }) => ({ panels: Object.fromEntries(Object.entries(panels).filter(([, panel]) => panel?.tabs.length).map(([view, panel]) => [view, {
    active: panel?.active,
    tabs: panel?.tabs.filter((tab) => tab.kind !== 'side' || !tab.starting).map((tab) => {
      if (tab.kind === 'diff') return { ...tab, target: undefined };
      if (tab.kind === 'side') return { kind: tab.kind, id: tab.id };
      if (tab.kind !== 'file') return tab;
      const { kind, id, folder, worker, skill, memory, path, name, temporary, preview } = tab;
      return { kind, id, folder, worker, skill, memory, path, name, temporary, preview };
    }),
  }])) }),
}));

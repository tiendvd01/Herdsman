// UI selection (open project/workspace/session, panels, theme); remembers the latest choice.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Engine, PermissionMode, Session, SessionStatus, Workspace } from '@/lib/types';
import { clampWidth, COMPOSER, LEFT, RIGHT } from '@/lib/layout';
import { DEFAULT_FONT } from '@/lib/fonts';
import { clampContentStep, clampZoom, CONTENT_STEP, nextZoom, normalizeCodeFontSize, ZOOM_DEFAULT } from '@/lib/uiZoom';

export type Theme = 'system' | 'light' | 'dark';
/** theme ids picked for Light and for Dark (built-in `light`/`paper`/`dark` or a custom theme file name). */
export const isThemeId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
export type Screen = 'projects' | 'pull-requests' | 'issue-mentions' | 'notes' | 'skills' | 'mcp' | 'hc-terminals' | 'processes' | 'settings';
export type RightTab = 'agents' | 'files' | 'project-files' | 'history';

interface LiveStatus {
  state: SessionStatus;
  kind?: string | null;
  project_id?: string;
  workspace_id?: string;
  completionSeq?: number;
  completionTs?: number;
}

type HistoryTab = { session: Session; workspace: Workspace };

/** The new session chat of a project: what the user chose, and how the start goes. Empty text means the default. */
export interface NewSession {
  place:
    | { kind: 'project' }
    | { kind: 'worktree'; path: string }
    /** `existing`: the user picked a branch that Git had, so it must not become a new one when it is gone. */
    | { kind: 'branch'; branch: string; base: string; existing: boolean };
  engine: Engine;
  model: string;
  effort: string;
  mode: PermissionMode | '';
  starting: boolean;
  error: string;
}

export const NEW_SESSION: NewSession = {
  place: { kind: 'project' }, engine: 'claude', model: '', effort: '', mode: '', starting: false, error: '',
};

interface UiState {
  projectId: string | null;
  /** On view in each project: a session, null for the new session chat, no entry for the first of the list. */
  sessionByProject: Record<string, string | null>;
  newSessions: Record<string, NewSession | undefined>;
  selectProject: (projectId: string) => void;
  /** Selects the project too; null shows its new session chat. */
  showSession: (projectId: string, sessionId: string | null) => void;
  /** Changes what is on view in a project without going there; undefined for the first of the list. */
  setSessionOnView: (projectId: string, sessionId: string | null | undefined) => void;
  sessionClosed: (session: Session) => void;
  /** The session that the close dialog asks about. */
  closeRequest: Session | null;
  /** Sessions whose agent is being ended. */
  closing: Record<string, boolean>;
  setNewSession: (projectId: string, values: Partial<NewSession>) => void;
  clearNewSession: (projectId: string) => void;
  workspaceId: string | null;
  sessionByWorkspace: Record<string, string>;
  workspaceTerminalTab: Record<string, { address: string } | undefined>;
  selectWorkspaceTerminalTab: (workspaceId: string, address?: string) => void;
  recentWorkspaceIds: string[];
  reopenedWorkspaceIds: string[];
  tempTabs: Record<string, string[]>; // finished sessions reopened from history (temporary tabs)
  historyTabs: Record<string, Record<string, HistoryTab>>;
  collapsed: Record<string, boolean>;
  rightTab: RightTab;
  gitTreeView: boolean;
  gitCompareTreeView: boolean;
  rightOpen: boolean;
  rightWidth: number; // saved width of the right side panel (px)
  sidebarOpen: boolean;
  sidebarWidth: number; // saved width of the left sidebar (px)
  composerHeight: number; // saved height of the expanded composer editor (px)
  theme: Theme;
  lightTheme: string;
  darkTheme: string;
  zoom: number; // whole-UI zoom step
  contentStep: number; // content text-size offset (px)
  /** Last zoom/text-size change, for the on-screen indicator (not persisted). */
  zoomFlash: { kind: 'zoom' | 'text'; at: number } | null;
  uiFont: string; // Settings → Appearance
  codeFont: string;
  codeFontSize: number | null;
  completionNotifications: boolean;
  completionSound: boolean;
  githubAccount: string | null;
  /** Model Notes asks for help (Settings → Notes). */
  notesModel: string;
  setNotesModel: (model: string) => void;
  /** The Notes dialog: `{}` for today's note, `{ date }` for another day's; null when closed. */
  noteDialog: { date?: string } | null;
  setNoteDialog: (dialog: { date?: string } | null) => void;
  statuses: Record<string, LiveStatus>;
  viewedCompletions: Record<string, string>;
  // Transient UI state (not persisted)
  agentOutput: { sessionId: string; toolKey: string } | null;
  showAgentOutput: (sessionId: string, toolKey: string) => void;
  cmdOpen: boolean;
  sessionLauncherOpen: boolean;
  setSessionLauncherOpen: (open: boolean) => void;
  addProjectOpen: boolean;
  newWorkspaceFor: string | null;
  screen: Screen;
  workspaceTerminalNames: Record<string, string>;
  setWorkspaceTerminalName: (address: string, name?: string) => void;
  workspaceTerminalOpen: boolean;
  setWorkspaceTerminalOpen: (open: boolean) => void;
  selectWorkspace: (projectId: string, workspaceId: string | null) => void;
  reopenWorkspace: (projectId: string, workspaceId: string) => void;
  hideReopenedWorkspace: (workspaceId: string) => void;
  selectSession: (workspaceId: string, sessionId: string | null) => void;
  addTempTab: (workspaceId: string, sessionId: string) => void;
  removeTempTab: (workspaceId: string, sessionId: string) => void;
  openHistoryTab: (workspaceId: string, tab: HistoryTab) => void;
  hideHistoryTab: (workspaceId: string, sessionId: string) => void;
  toggleCollapsed: (projectId: string) => void;
  setCollapsed: (projectId: string, collapsed: boolean) => void;
  setRightTab: (t: RightTab) => void;
  toggleGitTreeView: () => void;
  toggleGitCompareTreeView: () => void;
  setRightOpen: (o: boolean) => void;
  setRightWidth: (px: number) => void;
  setSidebarOpen: (o: boolean) => void;
  setSidebarWidth: (px: number) => void;
  setComposerHeight: (px: number) => void;
  setTheme: (t: Theme) => void;
  setLightTheme: (id: string) => void;
  setDarkTheme: (id: string) => void;
  setUiFont: (id: string) => void;
  setCodeFont: (id: string) => void;
  setCodeFontSize: (size: number | null) => void;
  setCompletionNotifications: (enabled: boolean) => void;
  setCompletionSound: (enabled: boolean) => void;
  setGitHubAccount: (account: string | null) => void;
  setScreen: (screen: Screen) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  contentBigger: () => void;
  contentSmaller: () => void;
  contentReset: () => void;
  setStatus: (sid: string, status: LiveStatus) => void;
  acknowledgeCompletion: (session: Session) => void;
  setCmdOpen: (o: boolean) => void;
  setAddProjectOpen: (o: boolean) => void;
  setNewWorkspaceFor: (projectId: string | null) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      projectId: null,
      sessionByProject: {},
      newSessions: {},
      selectProject: (projectId) => set({ projectId, screen: 'projects' }),
      showSession: (projectId, sessionId) => {
        get().selectProject(projectId);
        get().setSessionOnView(projectId, sessionId);
      },
      setSessionOnView: (projectId, sessionId) => set((s) => {
        const { [projectId]: _, ...sessionByProject } = s.sessionByProject;
        return { sessionByProject: sessionId === undefined ? sessionByProject : { ...sessionByProject, [projectId]: sessionId } };
      }),
      sessionClosed: ({ id, project_id }) => {
        const { projectId, sessionByProject, setSessionOnView } = get();
        if (sessionByProject[project_id] === id) setSessionOnView(project_id, project_id === projectId ? null : undefined);
      },
      closeRequest: null,
      closing: {},
      setNewSession: (projectId, values) => set((s) => ({
        newSessions: { ...s.newSessions, [projectId]: { ...NEW_SESSION, ...s.newSessions[projectId], ...values } },
      })),
      clearNewSession: (projectId) => set((s) => ({ newSessions: { ...s.newSessions, [projectId]: undefined } })),
      workspaceId: null,
      sessionByWorkspace: {},
      recentWorkspaceIds: [],
      reopenedWorkspaceIds: [],
      tempTabs: {},
      historyTabs: {},
      collapsed: {},
      rightTab: 'agents',
      agentOutput: null,
      showAgentOutput: (sessionId, toolKey) => set({
        agentOutput: { sessionId, toolKey }, rightTab: 'agents', rightOpen: true,
      }),
      gitTreeView: false,
      gitCompareTreeView: false,
      rightOpen: true,
      rightWidth: RIGHT.def,
      sidebarOpen: true,
      sidebarWidth: LEFT.def,
      composerHeight: COMPOSER.def,
      theme: 'system',
      lightTheme: 'light',
      darkTheme: 'dark',
      zoom: ZOOM_DEFAULT,
      contentStep: CONTENT_STEP.def,
      zoomFlash: null,
      uiFont: DEFAULT_FONT.ui,
      codeFont: DEFAULT_FONT.code,
      codeFontSize: null,
      completionNotifications: true,
      completionSound: true,
      githubAccount: null,
      statuses: {},
      viewedCompletions: {},
      cmdOpen: false,
      sessionLauncherOpen: false,
      setSessionLauncherOpen: (open) => set(open ? { sessionLauncherOpen: true, screen: 'projects' } : { sessionLauncherOpen: false }),
      addProjectOpen: false,
      newWorkspaceFor: null,
      screen: 'projects',
      workspaceTerminalNames: {},
      workspaceTerminalTab: {},
      selectWorkspaceTerminalTab: (workspaceId, address) => set((s) => ({
        workspaceTerminalTab: { ...s.workspaceTerminalTab, [workspaceId]: address ? { address } : undefined },
      })),
      setWorkspaceTerminalName: (address, name) => set((s) => {
        const workspaceTerminalNames = { ...s.workspaceTerminalNames };
        if (name) workspaceTerminalNames[address] = name;
        else delete workspaceTerminalNames[address];
        return { workspaceTerminalNames };
      }),
      workspaceTerminalOpen: false,
      setWorkspaceTerminalOpen: (open) => set({ workspaceTerminalOpen: open }),
      selectWorkspace: (projectId, workspaceId) => set((s) => ({
        projectId,
        workspaceId,
        sessionLauncherOpen: false,
        recentWorkspaceIds: workspaceId
          ? [workspaceId, ...s.recentWorkspaceIds.filter((id) => id !== workspaceId)].slice(0, 10)
          : s.recentWorkspaceIds,
      })),
      reopenWorkspace: (projectId, workspaceId) => {
        get().selectWorkspace(projectId, workspaceId);
        set((s) => ({
          collapsed: { ...s.collapsed, [projectId]: false },
          reopenedWorkspaceIds: s.reopenedWorkspaceIds.includes(workspaceId)
            ? s.reopenedWorkspaceIds
            : [...s.reopenedWorkspaceIds, workspaceId],
        }));
      },
      hideReopenedWorkspace: (workspaceId) => set((s) => ({
        reopenedWorkspaceIds: s.reopenedWorkspaceIds.filter((id) => id !== workspaceId),
      })),
      selectSession: (workspaceId, sessionId) =>
        set((s) => {
          const sessionByWorkspace = { ...s.sessionByWorkspace };
          if (sessionId === null) delete sessionByWorkspace[workspaceId];
          else sessionByWorkspace[workspaceId] = sessionId;
          return sessionId === null ? { sessionByWorkspace } : {
            workspaceId, sessionByWorkspace,
            workspaceTerminalTab: { ...s.workspaceTerminalTab, [workspaceId]: undefined },
          };
        }),
      addTempTab: (workspaceId, sessionId) =>
        set((s) => {
          const cur = s.tempTabs[workspaceId] ?? [];
          return cur.includes(sessionId) ? s : { tempTabs: { ...s.tempTabs, [workspaceId]: [...cur, sessionId] } };
        }),
      removeTempTab: (workspaceId, sessionId) =>
        set((s) => ({ tempTabs: { ...s.tempTabs, [workspaceId]: (s.tempTabs[workspaceId] ?? []).filter((x) => x !== sessionId) } })),
      openHistoryTab: (workspaceId, tab) => set((s) => ({
        historyTabs: { ...s.historyTabs, [workspaceId]: { ...s.historyTabs[workspaceId], [tab.session.id]: tab } },
        sessionByWorkspace: { ...s.sessionByWorkspace, [workspaceId]: tab.session.id },
        workspaceTerminalTab: { ...s.workspaceTerminalTab, [workspaceId]: undefined },
      })),
      hideHistoryTab: (workspaceId, sessionId) => set((s) => {
        const tabs = { ...s.historyTabs[workspaceId] };
        delete tabs[sessionId];
        const sessionByWorkspace = { ...s.sessionByWorkspace };
        if (sessionByWorkspace[workspaceId] === sessionId) delete sessionByWorkspace[workspaceId];
        return { historyTabs: { ...s.historyTabs, [workspaceId]: tabs }, sessionByWorkspace };
      }),
      toggleCollapsed: (projectId) => set((s) => ({ collapsed: { ...s.collapsed, [projectId]: !s.collapsed[projectId] } })),
      setCollapsed: (projectId, collapsed) => set((s) => ({ collapsed: { ...s.collapsed, [projectId]: collapsed } })),
      setRightTab: (rightTab) => set({ rightTab, rightOpen: true }),
      toggleGitTreeView: () => set((s) => ({ gitTreeView: !s.gitTreeView })),
      toggleGitCompareTreeView: () => set((s) => ({ gitCompareTreeView: !s.gitCompareTreeView })),
      setRightOpen: (rightOpen) => set({ rightOpen }),
      setRightWidth: (px) => set({ rightWidth: clampWidth(px, RIGHT) }),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      setSidebarWidth: (px) => set({ sidebarWidth: clampWidth(px, LEFT) }),
      setComposerHeight: (px) => set({ composerHeight: clampWidth(px, COMPOSER) }),
      setTheme: (theme) => set({ theme }),
      setLightTheme: (id) => set({ lightTheme: isThemeId(id) ? id : 'light' }),
      setDarkTheme: (id) => set({ darkTheme: isThemeId(id) ? id : 'dark' }),
      setUiFont: (uiFont) => set({ uiFont }),
      setCodeFont: (codeFont) => set({ codeFont }),
      setCodeFontSize: (size) => set({ codeFontSize: normalizeCodeFontSize(size) }),
      setCompletionNotifications: (completionNotifications) => set({ completionNotifications }),
      setCompletionSound: (completionSound) => set({ completionSound }),
      setGitHubAccount: (githubAccount) => set({ githubAccount }),
      notesModel: 'haiku',
      setNotesModel: (notesModel) => set({ notesModel }),
      noteDialog: null,
      setNoteDialog: (noteDialog) => set({ noteDialog }),
      setScreen: (screen) => set({ screen, sessionLauncherOpen: false }),
      zoomIn: () => set((s) => ({ zoom: nextZoom(s.zoom, 1), zoomFlash: { kind: 'zoom', at: Date.now() } })),
      zoomOut: () => set((s) => ({ zoom: nextZoom(s.zoom, -1), zoomFlash: { kind: 'zoom', at: Date.now() } })),
      zoomReset: () => set({ zoom: ZOOM_DEFAULT, zoomFlash: { kind: 'zoom', at: Date.now() } }),
      contentBigger: () => set((s) => ({ contentStep: clampContentStep(s.contentStep + 1), zoomFlash: { kind: 'text', at: Date.now() } })),
      contentSmaller: () => set((s) => ({ contentStep: clampContentStep(s.contentStep - 1), zoomFlash: { kind: 'text', at: Date.now() } })),
      contentReset: () => set({ contentStep: CONTENT_STEP.def, zoomFlash: { kind: 'text', at: Date.now() } }),
      setStatus: (sid, status) => set((s) => {
        const previousSeq = s.statuses[sid]?.completionSeq;
        if (previousSeq !== undefined && status.completionSeq !== undefined && status.completionSeq < previousSeq) {
          return s;
        }
        return { statuses: { ...s.statuses, [sid]: status } };
      }),
      acknowledgeCompletion: (session) => set((s) => {
        const key = completionKey(session, s.statuses[session.id]);
        if (key === undefined || s.viewedCompletions[session.id] === key) return s;
        return { viewedCompletions: { ...s.viewedCompletions, [session.id]: key } };
      }),
      setCmdOpen: (cmdOpen) => set({ cmdOpen }),
      setAddProjectOpen: (addProjectOpen) => set({ addProjectOpen }),
      setNewWorkspaceFor: (newWorkspaceFor) => set({ newWorkspaceFor }),
    }),
    {
      name: 'herdsman-ui',
      version: 6,
      migrate: migrateUi,
      // Saved widths may be stale or corrupt: always clamp them back into range.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Omit<UiState, 'rightTab'>> & { rightTab?: RightTab | 'tasks' | 'log' };
        const rightTab = p.rightTab === 'tasks' || p.rightTab === 'log' ? 'agents' : p.rightTab ?? current.rightTab;
        return { ...current, ...p,
          rightTab, sidebarWidth: clampWidth(p.sidebarWidth, LEFT), rightWidth: clampWidth(p.rightWidth, RIGHT), composerHeight: clampWidth(p.composerHeight, COMPOSER), zoom: clampZoom(p.zoom), contentStep: clampContentStep(p.contentStep), codeFontSize: normalizeCodeFontSize(p.codeFontSize), lightTheme: isThemeId(p.lightTheme) ? p.lightTheme : 'light', darkTheme: isThemeId(p.darkTheme) ? p.darkTheme : 'dark', completionNotifications: p.completionNotifications !== false, completionSound: p.completionSound !== false };
      },
      partialize: (s) => ({
        projectId: s.projectId,
        sessionByProject: s.sessionByProject,
        collapsed: s.collapsed,
        rightTab: s.rightTab,
        gitCompareTreeView: s.gitCompareTreeView,
        rightOpen: s.rightOpen,
        rightWidth: s.rightWidth,
        workspaceTerminalNames: s.workspaceTerminalNames,
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        composerHeight: s.composerHeight,
        theme: s.theme,
        lightTheme: s.lightTheme,
        darkTheme: s.darkTheme,
        zoom: s.zoom,
        contentStep: s.contentStep,
        uiFont: s.uiFont,
        codeFont: s.codeFont,
        codeFontSize: s.codeFontSize,
        completionNotifications: s.completionNotifications,
        completionSound: s.completionSound,
        githubAccount: s.githubAccount,
        notesModel: s.notesModel,
        viewedCompletions: s.viewedCompletions,
      }),
    },
  ),
);

/** v0 → v1: the two-step `rightWide` toggle became a pixel `rightWidth`; the left sidebar gained `sidebarWidth`. */
export function migrateUi(persisted: unknown, version: number): Partial<UiState> {
  const p = { ...((persisted ?? {}) as Record<string, unknown>) };
  if (version < 1) {
    p.rightWidth = p.rightWide === true ? RIGHT.wide : RIGHT.def;
    p.sidebarWidth = LEFT.def;
    delete p.rightWide;
  }
  if (version < 2) {
    // whole-UI zoom and content text size
    p.zoom = ZOOM_DEFAULT;
    p.contentStep = CONTENT_STEP.def;
  }
  if (version < 3) {
    // font choices for Settings → Appearance.
    p.uiFont ??= DEFAULT_FONT.ui;
    p.codeFont ??= DEFAULT_FONT.code;
  }
  if (version < 4) {
    // the Light style became a theme id for Light and one for Dark.
    p.lightTheme = p.lightStyle === 'paper' ? 'paper' : 'light';
    p.darkTheme = 'dark';
    delete p.lightStyle;
  }
  if (version < 5) {
    delete p.windowTransparency;
    delete p.backgroundBlur;
  }
  if (version < 6) {
    // Sessions took the place of workspaces, and the sessions of before were deleted.
    for (const key of ['workspaceId', 'sessionByWorkspace', 'recentWorkspaceIds', 'reopenedWorkspaceIds',
      'collapsed', 'workspaceTerminalNames', 'viewedCompletions']) delete p[key];
  }
  return p as Partial<UiState>;
}

function completionKey(session: Session, live?: LiveStatus): string | undefined {
  const status = live?.state ?? session.status;
  // The next change of a failed session is its resume, so the time names this failure.
  if (status === 'error') return `failed:${session.updated_at}`;
  if (status === 'done' && session.ended_at != null) return `ended:${session.ended_at}`;
  if (status !== 'idle') return;
  const seq = live ? live.completionSeq : session.completion_seq;
  if (seq !== undefined) return `turn:${seq}`;
}

export function sessionTabStatus(session: Session, live?: LiveStatus, viewed?: string): SessionStatus {
  const key = completionKey(session, live);
  const status = live?.state ?? session.status;
  if (key !== undefined) return key === viewed ? 'idle' : status === 'error' ? 'error' : 'done';
  return status === 'idle' && live?.kind === 'turn_complete' ? 'done' : status;
}

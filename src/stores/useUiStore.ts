// UI selection (project, session, panels, theme); remembers the latest choice.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RobotState } from '@/components/ui/status-dot';
import type { PermissionMode, Session, SessionStatus } from '@/lib/types';
import { clampWidth, COMPOSER, layoutWidths, LEFT, RAIL, railRoom, RIGHT } from '@/lib/layout';
import { DEFAULT_FONT } from '@/lib/fonts';
import type { UsagePeriod } from '@/lib/usageSummary';
import { clampContentStep, clampZoom, CONTENT_STEP, currentZoomFactor, nextZoom, normalizeCodeFontSize, ZOOM_DEFAULT } from '@/lib/uiZoom';

export type Theme = 'system' | 'light' | 'dark';
export type Language = 'en' | 'vi';
/** theme ids picked for Light and for Dark (built-in `light`/`paper`/`dark` or a custom theme file name). */
export const isThemeId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
/** `project-list` shows every saved project, `projects` the one whose tab is selected. */
export type Screen = 'project-list' | 'projects' | 'pull-requests' | 'issue-mentions' | 'notes' | 'skills' | 'mcp' | 'memory' | 'dashboard' | 'hc-terminals' | 'processes';

interface LiveStatus {
  state: SessionStatus;
  kind?: string | null;
  project_id?: string;
  completionSeq?: number;
  completionTs?: number;
}

/** A step of a start, with its result or with what went wrong. */
export type StartStep = 'name' | 'fetch' | 'worktree' | 'agent';
/** A step of the start of a session that sleeps or whose agent stopped. */
export type WakeStep = 'folder' | 'terminal' | 'agent' | 'engine';
export interface StepState {
  state: 'waiting' | 'running' | 'done' | 'warning' | 'failed';
  detail: string;
}

/** A new session chat: what the user chose in it, and how the start goes. Empty text means the default. */
export interface NewSession {
  /** Undefined while the settings of the project decide. */
  place?:
    | { kind: 'project' }
    /** A new worktree whose branch is named after the message. An empty `base` means the default one. */
    | { kind: 'new'; base: string }
    | { kind: 'worktree'; path: string }
    /** `existing`: the user picked a branch that Git had, so it must not become a new one when it is gone. */
    | { kind: 'branch'; branch: string; base: string; existing: boolean };
  /** Its ID. Empty only while nothing is written or chosen, so that a message never goes to another one than the user saw. */
  provider: string;
  model: string;
  effort: string;
  fast: boolean;
  mode: PermissionMode | '';
  /** When the start began; 0 while nothing starts. */
  startedAt: number;
  steps: Partial<Record<StartStep, StepState>>;
  error: string;
}

export const NEW_SESSION: NewSession = {
  provider: '', model: '', effort: '', fast: false, mode: '', startedAt: 0, steps: {}, error: '',
};

/** The new session chats of a project, by their keys. Those with a message are drafts, which have a row in the list. */
interface NewSessionChats {
  /** Newest first. */
  chats: string[];
  /** The one that shows while no session is on view. */
  current: string;
}

/** Names what the new session chats of a project share, and the first of them. */
export const newSessionKey = (projectId: string) => `new-session:${projectId}`;

export function newSessionChats(state: Pick<UiState, 'newSessionChats'>, projectId: string): NewSessionChats {
  const key = newSessionKey(projectId);
  return state.newSessionChats[projectId] ?? { chats: [key], current: key };
}

/** An issue or a pull request, as this account reads it. */
interface GitHubItemRef {
  account: string;
  repository: string;
  number: number;
}

interface UiState {
  projectId: string | null;
  /** On view in each project: a session, null for a new session chat, no entry for the first of the list. */
  sessionByProject: Record<string, string | null>;
  /** By the key of the chat. */
  newSessions: Record<string, NewSession | undefined>;
  newSessionChats: Record<string, NewSessionChats | undefined>;
  selectProject: (projectId: string) => void;
  /** Selects the project too; null shows its current new session chat. */
  showSession: (projectId: string, sessionId: string | null) => void;
  /** Changes what is on view in a project without going there; undefined for the first of the list. */
  setSessionOnView: (projectId: string, sessionId: string | null | undefined) => void;
  sessionClosed: (session: Session) => void;
  /** The session that the close dialog asks about. */
  closeRequest: Session | null;
  /** The session that the same dialog asks about before it is deleted. */
  deleteRequest: Session | null;
  /** Whether that session is deleted as a worker: with its worktree and its branch. */
  deletesWorker: boolean;
  /** Sessions whose agent is being ended. */
  closing: Record<string, boolean>;
  /** The steps of the last start of the agent of each session. */
  waking: Record<string, Partial<Record<WakeStep, StepState>>>;
  /** Records a step; without one, forgets the steps of the session. */
  setWakeStep: (sessionId: string, step?: WakeStep, state?: StepState) => void;
  setNewSession: (chat: string, values: Partial<NewSession>) => void;
  /** Puts a chat on view, which becomes the newest when it is new. */
  openNewSession: (projectId: string, chat: string) => void;
  /** Takes a chat away with its choices. An empty chat takes its place on view. */
  removeNewSession: (projectId: string, chat: string) => void;
  rightOpen: boolean;
  /** The side panel lies over the session (not persisted). */
  panelMaximized: boolean;
  /** The details show beside the session whenever there is room. */
  detailsOpen: boolean;
  /** Without that room: they lie over the session for a moment (not persisted). */
  detailsOver: boolean;
  /** Whether the tree shows beside a file, and beside the changes. */
  fileTree: boolean;
  diffTree: boolean;
  rightWidth: number; // saved width of the right side panel (px)
  sidebarOpen: boolean;
  sidebarWidth: number; // saved width of the left sidebar (px)
  railWidth: number; // saved width of the open navigation rail (px)
  /** Whether the navigation rail names its screens (not persisted). */
  railOpen: boolean;
  composerHeight: number; // saved height of the expanded composer editor (px)
  language: Language;
  setLanguage: (language: Language) => void;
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
  /** How far the desktop shows through the window, in percent; null for what the theme says. */
  windowTransparency: number | null;
  /** How soft the desktop behind the window is, in percent; null for the blur of macOS. */
  backgroundBlur: number | null;
  /** The editor of a file has the keys of Vim. */
  vimMode: boolean;
  setVimMode: (vimMode: boolean) => void;
  completionNotifications: boolean;
  completionSound: boolean;
  /** A new version of the app is downloaded without asking (Settings → About). */
  autoUpdate: boolean;
  setAutoUpdate: (autoUpdate: boolean) => void;
  githubAccount: string | null;
  /** The model that writes notes (Settings → Notes). */
  notesModel: string;
  setNotesModel: (model: string) => void;
  /** The New note dialog, with a text to start from or the IDs of notes that Claude has just written; null when closed. */
  noteDialog: { text?: string; written?: string[] } | null;
  setNoteDialog: (dialog: UiState['noteDialog']) => void;
  statuses: Record<string, LiveStatus>;
  viewedCompletions: Record<string, string>;
  /** The reset time of the usage window in which the user dismissed each limit warning. */
  dismissedLimits: Record<string, number>;
  dismissLimit: (limit: string, resetsAt: number) => void;
  /** Up to which event of a session the user has answered or skipped the questions that the agent does not wait for. */
  skippedQuestions: Record<string, number>;
  skipQuestions: (sessionId: string, seq: number) => void;
  // Transient UI state (not persisted)
  cmdOpen: boolean;
  addProjectOpen: boolean;
  screen: Screen;
  /** What the Dashboard shows; kept while the app runs. A null provider means all of them. */
  dashboard: { period: UsagePeriod; provider: string | null };
  setDashboard: (change: Partial<UiState['dashboard']>) => void;
  terminalNames: Record<string, string>;
  setTerminalName: (address: string, name?: string) => void;
  /** The terminal of each folder that the user was in last, by the path of the folder. */
  selectedTerminals: Record<string, string | undefined>;
  selectTerminal: (folder: string, address: string) => void;
  /** The ID of the action that the user ran last in each project. */
  lastActions: Record<string, string>;
  /** The ID of the provider that the user last used in each project. The backend keeps its model and its effort. */
  lastProviders: Record<string, string>;
  setLastProvider: (projectId: string, provider: string) => void;
  setRightOpen: (o: boolean) => void;
  setPanelMaximized: (maximized: boolean) => void;
  setDetailsOpen: (open: boolean) => void;
  setDetailsOver: (over: boolean) => void;
  toggleFileTree: () => void;
  toggleDiffTree: () => void;
  setRightWidth: (px: number) => void;
  setSidebarOpen: (o: boolean) => void;
  setSidebarWidth: (px: number) => void;
  setRailWidth: (px: number) => void;
  setComposerHeight: (px: number) => void;
  setTheme: (t: Theme) => void;
  setLightTheme: (id: string) => void;
  setDarkTheme: (id: string) => void;
  setUiFont: (id: string) => void;
  setCodeFont: (id: string) => void;
  setCodeFontSize: (size: number | null) => void;
  setWindowTransparency: (percent: number | null) => void;
  setBackgroundBlur: (percent: number | null) => void;
  setCompletionNotifications: (enabled: boolean) => void;
  setCompletionSound: (enabled: boolean) => void;
  setGitHubAccount: (account: string | null) => void;
  setScreen: (screen: Screen) => void;
  /** Settings are a dialog over the screen on view (not persisted). */
  settingsOpen: boolean;
  /** Where they open; undefined for the first section. */
  settingsSection?: 'appearance' | 'keyboard-shortcuts';
  setSettingsOpen: (open: boolean, section?: UiState['settingsSection']) => void;
  /** The issue that the Issues screen has to open, or the ID of its GitHub notification (not persisted). */
  issueToOpen: string | GitHubItemRef | null;
  setIssueToOpen: (issue: string | GitHubItemRef | null) => void;
  /** The same for a pull request and the Pull Requests screen. */
  pullToOpen: string | GitHubItemRef | null;
  setPullToOpen: (pull: string | GitHubItemRef | null) => void;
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
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      projectId: null,
      sessionByProject: {},
      newSessions: {},
      newSessionChats: {},
      selectProject: (projectId) => set({ projectId, screen: 'projects', settingsOpen: false }),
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
      deleteRequest: null,
      deletesWorker: false,
      closing: {},
      waking: {},
      setWakeStep: (sessionId, step, state) => set((s) => ({
        waking: { ...s.waking, [sessionId]: step && state ? { ...s.waking[sessionId], [step]: state } : {} },
      })),
      setNewSession: (chat, values) => set((s) => ({
        newSessions: { ...s.newSessions, [chat]: { ...NEW_SESSION, ...s.newSessions[chat], ...values } },
      })),
      openNewSession: (projectId, chat) => {
        set((s) => {
          const { chats } = newSessionChats(s, projectId);
          return { newSessionChats: { ...s.newSessionChats, [projectId]: {
            chats: chats.includes(chat) ? chats : [chat, ...chats], current: chat,
          } } };
        });
        get().showSession(projectId, null);
      },
      removeNewSession: (projectId, chat) => set((s) => {
        const { chats, current } = newSessionChats(s, projectId);
        const others = chats.filter((other) => other !== chat);
        const empty = `${newSessionKey(projectId)}:${crypto.randomUUID()}`;
        return {
          newSessions: { ...s.newSessions, [chat]: undefined },
          newSessionChats: { ...s.newSessionChats, [projectId]: current === chat
            ? { chats: [empty, ...others], current: empty } : { chats: others, current } },
        };
      }),
      rightOpen: true,
      panelMaximized: false,
      detailsOpen: true,
      detailsOver: false,
      fileTree: true,
      diffTree: false,
      rightWidth: RIGHT.def,
      sidebarOpen: true,
      sidebarWidth: LEFT.def,
      railWidth: RAIL.def,
      railOpen: true,
      composerHeight: COMPOSER.def,
      language: 'en',
      setLanguage: (language) => set({ language }),
      theme: 'system',
      lightTheme: 'light',
      darkTheme: 'dark',
      zoom: ZOOM_DEFAULT,
      contentStep: CONTENT_STEP.def,
      zoomFlash: null,
      uiFont: DEFAULT_FONT.ui,
      codeFont: DEFAULT_FONT.code,
      codeFontSize: null,
      windowTransparency: null,
      backgroundBlur: null,
      vimMode: false,
      completionNotifications: true,
      completionSound: true,
      autoUpdate: true,
      githubAccount: null,
      statuses: {},
      viewedCompletions: {},
      dismissedLimits: {},
      dismissLimit: (limit, resetsAt) => set((s) => ({ dismissedLimits: { ...s.dismissedLimits, [limit]: resetsAt } })),
      skippedQuestions: {},
      skipQuestions: (sessionId, seq) => set((s) => ({ skippedQuestions: { ...s.skippedQuestions, [sessionId]: seq } })),
      cmdOpen: false,
      addProjectOpen: false,
      screen: 'projects',
      dashboard: { period: '7d', provider: null },
      setDashboard: (change) => set((s) => ({ dashboard: { ...s.dashboard, ...change } })),
      terminalNames: {},
      setTerminalName: (address, name) => set((s) => {
        const terminalNames = { ...s.terminalNames };
        if (name) terminalNames[address] = name;
        else delete terminalNames[address];
        return { terminalNames };
      }),
      selectedTerminals: {},
      selectTerminal: (folder, address) => set((s) => ({ selectedTerminals: { ...s.selectedTerminals, [folder]: address } })),
      lastActions: {},
      lastProviders: {},
      setLastProvider: (projectId, provider) => set((s) => ({ lastProviders: { ...s.lastProviders, [projectId]: provider } })),
      // Without room beside the session, the panel lies over it.
      setRightOpen: (rightOpen) => set((s) => ({ rightOpen, panelMaximized: rightOpen && (s.panelMaximized || !panelShows({ ...s, rightOpen })) })),
      setPanelMaximized: (panelMaximized) => set({ panelMaximized }),
      setDetailsOpen: (detailsOpen) => set({ detailsOpen }),
      setDetailsOver: (detailsOver) => set({ detailsOver }),
      toggleFileTree: () => set((s) => ({ fileTree: !s.fileTree })),
      toggleDiffTree: () => set((s) => ({ diffTree: !s.diffTree })),
      setRightWidth: (px) => set({ rightWidth: clampWidth(px, RIGHT) }),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      setSidebarWidth: (px) => set({ sidebarWidth: clampWidth(px, LEFT) }),
      setRailWidth: (px) => set({ railWidth: clampWidth(px, RAIL) }),
      setComposerHeight: (px) => set({ composerHeight: clampWidth(px, COMPOSER) }),
      setTheme: (theme) => set({ theme }),
      setLightTheme: (id) => set({ lightTheme: isThemeId(id) ? id : 'light' }),
      setDarkTheme: (id) => set({ darkTheme: isThemeId(id) ? id : 'dark' }),
      setUiFont: (uiFont) => set({ uiFont }),
      setCodeFont: (codeFont) => set({ codeFont }),
      setCodeFontSize: (size) => set({ codeFontSize: normalizeCodeFontSize(size) }),
      setWindowTransparency: (windowTransparency) => set({ windowTransparency }),
      setBackgroundBlur: (backgroundBlur) => set({ backgroundBlur }),
      setVimMode: (vimMode) => set({ vimMode }),
      setCompletionNotifications: (completionNotifications) => set({ completionNotifications }),
      setCompletionSound: (completionSound) => set({ completionSound }),
      setAutoUpdate: (autoUpdate) => set({ autoUpdate }),
      setGitHubAccount: (githubAccount) => set({ githubAccount }),
      notesModel: 'haiku',
      setNotesModel: (notesModel) => set({ notesModel }),
      noteDialog: null,
      setNoteDialog: (noteDialog) => set({ noteDialog }),
      setScreen: (screen) => set({ screen, settingsOpen: false }),
      settingsOpen: false,
      setSettingsOpen: (settingsOpen, settingsSection) => set({ settingsOpen, settingsSection }),
      issueToOpen: null,
      setIssueToOpen: (issueToOpen) => set({ issueToOpen }),
      pullToOpen: null,
      setPullToOpen: (pullToOpen) => set({ pullToOpen }),
      zoomIn: () => set((s) => ({ zoom: nextZoom(s.zoom, 1), zoomFlash: { kind: 'zoom', at: Date.now() } })),
      zoomOut: () => set((s) => ({ zoom: nextZoom(s.zoom, -1), zoomFlash: { kind: 'zoom', at: Date.now() } })),
      zoomReset: () => set({ zoom: ZOOM_DEFAULT, zoomFlash: { kind: 'zoom', at: Date.now() } }),
      contentBigger: () => set((s) => ({ contentStep: clampContentStep(s.contentStep + 1), zoomFlash: { kind: 'text', at: Date.now() } })),
      contentSmaller: () => set((s) => ({ contentStep: clampContentStep(s.contentStep - 1), zoomFlash: { kind: 'text', at: Date.now() } })),
      contentReset: () => set({ contentStep: CONTENT_STEP.def, zoomFlash: { kind: 'text', at: Date.now() } }),
      setStatus: (sid, status) => set((s) => {
        const previous = s.statuses[sid];
        const previousSeq = previous?.completionSeq;
        if (previousSeq !== undefined && status.completionSeq !== undefined && status.completionSeq < previousSeq) {
          return s;
        }
        // A sleep ends no turn, so the last one keeps its mark.
        const next = status.kind === 'asleep' && status.completionSeq === undefined
          ? { ...status, completionSeq: previousSeq, completionTs: previous?.completionTs }
          : status;
        return { statuses: { ...s.statuses, [sid]: next } };
      }),
      acknowledgeCompletion: (session) => set((s) => {
        const key = completionKey(session, s.statuses[session.id]);
        if (key === undefined || s.viewedCompletions[session.id] === key) return s;
        return { viewedCompletions: { ...s.viewedCompletions, [session.id]: key } };
      }),
      setCmdOpen: (cmdOpen) => set({ cmdOpen }),
      setAddProjectOpen: (addProjectOpen) => set({ addProjectOpen }),
    }),
    {
      name: 'herdsman-ui',
      version: 9,
      migrate: migrateUi,
      // Saved widths may be stale or corrupt: always clamp them back into range.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<UiState>;
        return { ...current, ...p,
          sidebarWidth: clampWidth(p.sidebarWidth, LEFT), railWidth: clampWidth(p.railWidth, RAIL), rightWidth: clampWidth(p.rightWidth, RIGHT), composerHeight: clampWidth(p.composerHeight, COMPOSER), zoom: clampZoom(p.zoom), contentStep: clampContentStep(p.contentStep), codeFontSize: normalizeCodeFontSize(p.codeFontSize), lightTheme: isThemeId(p.lightTheme) ? p.lightTheme : 'light', darkTheme: isThemeId(p.darkTheme) ? p.darkTheme : 'dark', completionNotifications: p.completionNotifications !== false, completionSound: p.completionSound !== false, language: p.language === 'vi' ? 'vi' : 'en' };
      },
      partialize: (s) => ({
        projectId: s.projectId,
        sessionByProject: s.sessionByProject,
        rightOpen: s.rightOpen,
        detailsOpen: s.detailsOpen,
        fileTree: s.fileTree,
        diffTree: s.diffTree,
        rightWidth: s.rightWidth,
        terminalNames: s.terminalNames,
        lastActions: s.lastActions,
        lastProviders: s.lastProviders,
        sidebarOpen: s.sidebarOpen,
        sidebarWidth: s.sidebarWidth,
        railWidth: s.railWidth,
        composerHeight: s.composerHeight,
        language: s.language,
        theme: s.theme,
        lightTheme: s.lightTheme,
        darkTheme: s.darkTheme,
        zoom: s.zoom,
        contentStep: s.contentStep,
        uiFont: s.uiFont,
        codeFont: s.codeFont,
        codeFontSize: s.codeFontSize,
        windowTransparency: s.windowTransparency,
        backgroundBlur: s.backgroundBlur,
        vimMode: s.vimMode,
        completionNotifications: s.completionNotifications,
        completionSound: s.completionSound,
        autoUpdate: s.autoUpdate,
        githubAccount: s.githubAccount,
        notesModel: s.notesModel,
        viewedCompletions: s.viewedCompletions,
        dismissedLimits: s.dismissedLimits,
        skippedQuestions: s.skippedQuestions,
      }),
    },
  ),
);

type Widths = Pick<UiState, 'rightOpen' | 'sidebarWidth' | 'rightWidth' | 'sidebarOpen' | 'railOpen' | 'railWidth'>;

/** The widths in the window as it is now, for what runs outside of a component. */
export const widthsNow = (s: Widths) => layoutWidths({
  left: s.sidebarWidth, right: s.rightWidth, leftOpen: s.sidebarOpen, rightOpen: s.rightOpen,
  viewport: window.innerWidth / currentZoomFactor(), rail: railRoom(s.railOpen, s.railWidth),
});

/** Whether the side panel is on view: a narrow window hides an open one that does not lie over the session. */
export const panelShows = (s: Widths & Pick<UiState, 'panelMaximized'>) => s.rightOpen && (s.panelMaximized || widthsNow(s).right > 0);

/** v0 → v1: the left sidebar gained `sidebarWidth`. */
export function migrateUi(persisted: unknown, version: number): Partial<UiState> {
  const p = { ...((persisted ?? {}) as Record<string, unknown>) };
  if (version < 1) {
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
    p.lightTheme = 'light';
    p.darkTheme = 'dark';
    delete p.lightStyle;
  }
  if (version < 5) {
    delete p.windowTransparency;
    delete p.backgroundBlur;
  }
  if (version < 6) {
    // These name sessions that the update deleted.
    delete p.collapsed;
    delete p.viewedCompletions;
  }
  if (version < 7 && p.zoom !== ZOOM_DEFAULT) {
    // 100% became the size of the old 90%: a zoom the user chose keeps its size, the default takes the new one.
    p.zoom = clampZoom((p.zoom as number) / 0.9);
  }
  if (version < 8) {
    // The side panel had lists. Files and changes need more room.
    delete p.rightWidth;
    delete p.rightTab;
    delete p.gitCompareTreeView;
  }
  if (version < 9) {
    // Liquid Glass came with its own themes and the fonts of the system.
    p.theme = 'system';
    p.lightTheme = 'light';
    p.darkTheme = 'dark';
    if (p.uiFont === 'geist') p.uiFont = DEFAULT_FONT.ui;
    if (p.codeFont === 'geist-mono') p.codeFont = DEFAULT_FONT.code;
  }
  return p as Partial<UiState>;
}

/** A listed session whose agent went to sleep. A live status is newer than the session. */
export function isAsleep(session: Session, live?: LiveStatus): boolean {
  return session.listed && (live ? live.state === 'done' && live.kind === 'asleep' : !!session.asleep);
}

function completionKey(session: Session, live?: LiveStatus): string | undefined {
  // A sleep is no news: the last turn keeps its key.
  const asleep = isAsleep(session, live);
  const status = asleep ? 'idle' : live?.state ?? session.status;
  // The next change of a failed session is its resume, so the time names this failure.
  if (status === 'error') return `failed:${session.updated_at}`;
  if (status === 'done' && session.ended_at != null) return `ended:${session.ended_at}`;
  if (status !== 'idle') return;
  const seq = asleep ? live?.completionSeq ?? session.completion_seq : live ? live.completionSeq : session.completion_seq;
  if (seq !== undefined) return `turn:${seq}`;
}

/** A session whose turn is over while its background commands go on. */
export const isWaiting = (session: Session, live?: LiveStatus) => !!session.waiting && (live?.state ?? session.status) === 'working';

/** The robot of a session: like the state that its row shows, with an idle agent that sleeps and a working one that only waits. */
export function robotState(session: Session, live?: LiveStatus, viewed?: string): RobotState {
  if (isWaiting(session, live)) return 'waiting';
  const shown = shownStatus(session, live, viewed);
  return shown === 'idle' && isAsleep(session, live) ? 'asleep' : shown;
}

/** The state that a row or a project shows: what the user has seen is idle. */
export function shownStatus(session: Session, live?: LiveStatus, viewed?: string): SessionStatus {
  const key = completionKey(session, live);
  const status = isAsleep(session, live) ? 'idle' : live?.state ?? session.status;
  if (key !== undefined) return key === viewed ? 'idle' : status === 'error' ? 'error' : 'done';
  return status === 'idle' && live?.kind === 'turn_complete' ? 'done' : status;
}

/** The IDs of the workers without a row of their own, as the session that started them is listed. Their results are for that session, not for the user. */
export function rowlessWorkers(sessions: Session[]) {
  const ids = new Set(sessions.map(({ id }) => id));
  return new Set(sessions.filter(({ coordinator_id }) => coordinator_id && ids.has(coordinator_id)).map(({ id }) => id));
}

/** The sessions and side chats of any project that wait for the user, and after those the sessions with a result that they have not seen. */
export function waitingSessions(sessions: Session[] = [], sideChats: Session[] = [], { closing, statuses, viewedCompletions }: Pick<UiState, 'closing' | 'statuses' | 'viewedCompletions'>) {
  const inState = (list: Session[], ...states: SessionStatus[]) => list
    .filter((session) => !closing[session.id] && states.includes(shownStatus(session, statuses[session.id], viewedCompletions[session.id])));
  const workers = rowlessWorkers(sessions);
  return [...inState(sessions, 'blocked'), ...inState(sideChats, 'blocked'), ...inState(sessions.filter(({ id }) => !workers.has(id)), 'error', 'done')];
}

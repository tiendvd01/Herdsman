import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { PullRequestSnapshot } from '@/components/layout/PullRequests';
import { api, errCode, errMsg } from './api';

export const qk = {
  appInfo: ['appInfo'] as const,
  projects: ['projects'] as const,
  removedProjects: ['projects', 'removed'] as const,
  savedProjects: ['projects', 'saved'] as const,
  pullRequests: ['pull-requests'] as const,
  notes: ['notes'] as const,
  allSessions: ['sessions'] as const,
  sessionList: ['sessions', 'list'] as const,
  sideChats: ['sessions', 'side'] as const,
  session: (id: string) => ['sessions', 'one', id] as const,
  sessionCommands: (id: string) => ['commands', id] as const,
  /** The mutation that runs while a session changes its agent. */
  switchAgent: (sessionId: string) => ['switch-agent', sessionId] as const,
  historySessions: ['sessions', 'history'] as const,
  allWorktrees: ['worktrees'] as const,
  worktrees: (projectId: string) => ['worktrees', projectId] as const,
  projectSettings: (projectId: string) => ['project-settings', projectId] as const,
  projectActions: (projectId: string) => ['project-actions', projectId] as const,
  branches: (projectId: string) => ['branches', projectId] as const,
  remoteBranches: (projectId: string) => ['remote-branches', projectId] as const,
  allFolderTerminals: ['folder-terminals'] as const,
  folderTerminals: (folder: string) => ['folder-terminals', folder] as const,
  orchestration: ['orchestration'] as const,
  orchestrationWorkers: (sessionId: string) => ['orchestration', sessionId] as const,
  orchestrationCoordinator: (sessionId: string) => ['orchestration', 'coordinator', sessionId] as const,
  agentTree: (sessionId: string) => ['agentTree', sessionId] as const,
  // `folder` is the path: sessions in one folder share its files, Git state and terminals.
  gitHistory: (folder: string) => ['git-history', folder] as const,
  /** The changes that the Diff tab shows. */
  gitDiff: (folder: string) => ['git-diff', folder] as const,
  filesChanged: (folder: string) => ['files', folder] as const,
};

/** Installed font families; fetched once per app run. */
export const useFontFamilies = () => useQuery({ queryKey: ['fontFamilies'], queryFn: api.fontFamilies, staleTime: Infinity, retry: false });
export const useAppInfo = () => useQuery({ queryKey: qk.appInfo, queryFn: api.appInfo, refetchInterval: 15000 });
// This machine has the projects, so they are read without a network too.
export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: () => api.projectList(), networkMode: 'always' });
export const savedProjectsQuery = { queryKey: qk.savedProjects, queryFn: () => api.projectList(true), networkMode: 'always' as const };
export const useSavedProjects = (enabled = true) => useQuery({ ...savedProjectsQuery, enabled });
/** The address of the picture that the user chose, else of the favicon or logo in the folder of the project; null when it has none. */
export const projectIconQuery = (projectId: string) => queryOptions({
  queryKey: ['project-icon-url', projectId],
  queryFn: async () => {
    const bytes = await api.projectIcon(projectId);
    if (!bytes.byteLength) return null;
    // The webview knows the other formats by their bytes.
    const svg = new TextDecoder().decode(bytes.slice(0, 64)).trimStart().startsWith('<');
    // Never revoked: every place shows this one address, so the picture is there at once.
    return URL.createObjectURL(new Blob([bytes], { type: svg ? 'image/svg+xml' : '' }));
  },
  networkMode: 'always',
  retry: false,
  refetchOnWindowFocus: false,
  // Only the settings of the project replace a picture that was found.
  staleTime: ({ state }) => state.data ? 'static' : 0,
  gcTime: Infinity,
});
export const useGitHubProjects = () => useQuery({
  queryKey: [...qk.projects, 'github'],
  queryFn: api.githubProjects,
  enabled: isTauri(),
  refetchInterval: 60_000,
});
/** The pull requests of the projects, as this account reads them. */
export const pullRequestsQuery = (githubAccount: string | null) => ({
  queryKey: [...qk.pullRequests, githubAccount],
  queryFn: async (): Promise<PullRequestSnapshot> => {
    try {
      return await invoke<PullRequestSnapshot>('pull_requests_refresh', { githubAccount });
    } catch (error) {
      if (errCode(error) === 'offline') throw error;
      return { error: errMsg(error), projects: {} };
    }
  },
});
/** The listed sessions of all projects. */
export const sessionListQuery = { queryKey: qk.sessionList, queryFn: api.sessionList };
export const useSessionList = () => useQuery(sessionListQuery);
/** The side chats that the user has not closed, of all sessions. */
export const sideChatsQuery = { queryKey: qk.sideChats, queryFn: api.sideChatList };
export const useSideChats = () => useQuery(sideChatsQuery);
/** The workers of a session, read again and again while one of them is active. */
export const workersQuery = (sessionId: string) => queryOptions({
  queryKey: qk.orchestrationWorkers(sessionId),
  queryFn: () => api.orchestrationWorkers(sessionId),
  refetchInterval: ({ state }) => state.data?.some(({ finished_at }) => finished_at === null) ? 3000 : false,
  retry: false,
});
/** The linked worktrees of a project with the branch that Git has checked out there now. */
export const useWorktrees = (projectId: string | null) =>
  useQuery({ queryKey: qk.worktrees(projectId ?? ''), queryFn: () => api.worktreeList(projectId!), enabled: !!projectId });
export const useProjectSettings = (projectId: string) =>
  useQuery({ queryKey: qk.projectSettings(projectId), queryFn: () => api.projectSettingsGet(projectId), networkMode: 'always' });
export const useProjectActions = (projectId: string) =>
  useQuery({ queryKey: qk.projectActions(projectId), queryFn: () => api.projectActionList(projectId) });

/** After the user chose a model or an effort, so that the next new session chat names it from its first frame. */
export const refreshChoices = (qc: QueryClient) => void qc.invalidateQueries({ queryKey: ['settings'], refetchType: 'all' });

/** After the user saved a file of the project, or one of a skill. */
export function refreshSaved(qc: QueryClient, { skill, memory }: { skill?: string; memory?: boolean }) {
  void qc.invalidateQueries({ queryKey: ['files'] });
  if (memory) void qc.invalidateQueries({ queryKey: ['memory'] });
  if (!skill) return;
  void qc.invalidateQueries({ queryKey: ['project-skills'] });
  // The skill can be one of all projects. Their chats ask for the commands when they open, or their menu.
  void qc.invalidateQueries({ queryKey: ['model-catalog'], refetchType: 'none' });
}

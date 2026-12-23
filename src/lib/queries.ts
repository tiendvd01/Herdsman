import { useQuery } from '@tanstack/react-query';
import { isTauri } from '@tauri-apps/api/core';
import { api } from './api';

export const qk = {
  appInfo: ['appInfo'] as const,
  projects: ['projects'] as const,
  removedProjects: ['projects', 'removed'] as const,
  savedProjects: ['projects', 'saved'] as const,
  workspaces: (projectId: string, archived = false) => ['workspaces', projectId, archived] as const,
  allWorkspaces: ['workspaces'] as const,
  sessions: (workspaceId: string) => ['sessions', workspaceId] as const,
  allSessions: ['sessions'] as const,
  sessionList: ['sessions', 'list'] as const,
  session: (id: string) => ['sessions', 'one', id] as const,
  historySessions: ['sessions', 'history'] as const,
  allWorktrees: ['worktrees'] as const,
  worktrees: (projectId: string) => ['worktrees', projectId] as const,
  allFolderTerminals: ['folder-terminals'] as const,
  folderTerminals: (folder: string) => ['folder-terminals', folder] as const,
  allWorkspaceTerminals: ['workspace-terminals'] as const,
  workspaceTerminals: (workspaceId: string) => ['workspace-terminals', workspaceId] as const,
  orchestration: ['orchestration'] as const,
  allOrchestrationWorkspaceLinks: ['orchestration', 'workspace-links'] as const,
  orchestrationWorkspaceLinks: (projectId: string) => ['orchestration', 'workspace-links', projectId] as const,
  orchestrationWorkers: (sessionId: string) => ['orchestration', sessionId] as const,
  orchestrationCoordinator: (sessionId: string) => ['orchestration', 'coordinator', sessionId] as const,
  agentTree: (sessionId: string) => ['agentTree', sessionId] as const,
  projectCheckout: (projectId: string, workspaceId?: string) =>
    ['project-checkout', projectId, ...(workspaceId ? [workspaceId] : [])] as const,
  gitHistory: (workspaceId: string) => ['git-history', workspaceId] as const,
  gitIndex: (workspaceId: string) => ['git-index', workspaceId] as const,
  gitIndexDiffs: (workspaceId: string) => ['git-index-diff', workspaceId] as const,
  projectFilesChanged: (projectId: string) => ['files', 'project', projectId] as const,
};

/** Installed font families; fetched once per app run. */
export const useFontFamilies = () => useQuery({ queryKey: ['fontFamilies'], queryFn: api.fontFamilies, staleTime: Infinity, retry: false });
export const useAppInfo = () => useQuery({ queryKey: qk.appInfo, queryFn: api.appInfo, refetchInterval: 15000 });
export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: () => api.projectList() });
export const savedProjectsQuery = { queryKey: qk.savedProjects, queryFn: () => api.projectList(true) };
export const useSavedProjects = (enabled = true) => useQuery({ ...savedProjectsQuery, enabled });
export const useGitHubProjects = () => useQuery({
  queryKey: [...qk.projects, 'github'],
  queryFn: api.githubProjects,
  enabled: isTauri(),
  refetchInterval: 60_000,
});
/** The listed sessions of all projects. */
export const sessionListQuery = { queryKey: qk.sessionList, queryFn: api.sessionList };
export const useSessionList = () => useQuery(sessionListQuery);
/** The linked worktrees of a project with the branch that Git has checked out there now. */
export const useWorktrees = (projectId: string | null) =>
  useQuery({ queryKey: qk.worktrees(projectId ?? ''), queryFn: () => api.worktreeList(projectId!), enabled: !!projectId });
export const useWorkspaces = (projectId: string | null, archived = false) =>
  useQuery({ queryKey: qk.workspaces(projectId ?? '', archived), queryFn: () => api.workspaceList(projectId!, archived), enabled: !!projectId });
export const usePaletteWorkspaces = () =>
  useQuery({ queryKey: [...qk.allWorkspaces, 'palette'], queryFn: () => api.workspaceList(undefined, true, true) });
export const useSessions = (workspaceId: string | null) =>
  useQuery({ queryKey: qk.sessions(workspaceId ?? ''), queryFn: () => api.sessionHistory(workspaceId!), enabled: !!workspaceId });

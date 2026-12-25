import { HcTerminals } from './HcTerminals';
import { ProcessManager } from './ProcessManager';
import { ModuleHeader } from './ModuleHeader';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { check } from '@tauri-apps/plugin-updater';
import { useQuery } from '@tanstack/react-query';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { isDirty, useFileStore } from '@/stores/useFileStore';
import { toast } from '@/components/ui/toast';
import { errMsg } from '@/lib/api';
import { useSavedProjects } from '@/lib/queries';
import { sessionFolder, useSessionOnView } from '@/lib/sessions';
import { Sidebar } from './Sidebar';
import { useEffect, useRef, useState } from 'react';
import { RightPanel } from '@/components/panels/RightPanel';
import { IS_MAC } from '@/lib/platform';
import { cn } from '@/lib/utils';
import { useZoomEffect } from '@/lib/zoomShortcuts';
import { ZoomIndicator } from './ZoomIndicator';
import { IssuesView, useIssueMentions } from './Issues';
import { allProjects, PullRequestsView, usePullRequests } from './PullRequests';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { ProjectPickerSidebar } from './ProjectPickerSidebar';
import { StatusBar } from './StatusBar';
import { NavigationRail } from './NavigationRail';
import { SettingsSidebar, SettingsView, type SettingsSection } from '@/components/settings/SettingsView';
import { ProjectBar } from '@/components/project/ProjectBar';
import { ProjectsView } from '@/components/project/ProjectsView';
import { CloseSessionDialog } from '@/components/session/CloseSessionDialog';
import { SessionPane } from '@/components/session/SessionPane';
import { ProjectMcpSection } from '@/components/settings/ProjectMcpSection';
import { ProjectSkillsSection } from '@/components/settings/ProjectSkillsSection';
import { useUiStore } from '@/stores/useUiStore';
import { NotesView } from '@/components/notes/NotesView';
import { DashboardView } from '@/components/dashboard/DashboardView';

export function AppShell() {
  useZoomEffect();
  const installingUpdate = useRef(false);
  const [restarting, setRestarting] = useState(false);
  const update = useQuery({
    queryKey: ['downloaded-app-update'],
    enabled: import.meta.env.PROD && IS_MAC && isTauri(),
    queryFn: async () => {
      const next = await check({ timeout: 15000 });
      if (!next) return null;
      try {
        await next.download();
        return next;
      } catch (error) {
        await next.close().catch(() => {});
        throw error;
      }
    },
    staleTime: Infinity,
    refetchInterval: ({ state }) => state.data ? false : 60 * 60 * 1000,
  });
  const pullRequests = usePullRequests();
  const mentionsUnread = useIssueMentions(true).data?.filter(({ unread }) => unread).length ?? 0;
  const screen = useUiStore((s) => s.screen);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const projectsVisible = screen === 'projects';
  const pullRequestsVisible = screen === 'pull-requests';
  const skillsVisible = screen === 'skills';
  const mcpVisible = screen === 'mcp';
  /** Skills and MCP share one project picker selection. */
  const projectSettingsVisible = skillsVisible || mcpVisible;
  const projectId = useUiStore((s) => s.projectId);
  const onView = useSessionOnView(projectId);
  const [skillsSelection, setSkillsSelection] = useState<string>();
  const projectQuery = useSavedProjects(projectSettingsVisible);
  const pickerProjects = new Map(projectQuery.data?.map((project) => [project.id, project]));
  const orderedPickerProjects = readProjectOrder([...pickerProjects.keys()]).map((id) => pickerProjects.get(id)!);
  const skillsProjectId = pickerProjects.get(skillsSelection ?? projectId ?? '')?.id ?? orderedPickerProjects[0]?.id;

  const terminalProjectId = pullRequestsVisible ? (pullRequests.projectId === allProjects ? undefined : pullRequests.projectId)
    : projectSettingsVisible ? skillsProjectId
    : projectId;
  const terminalFolder = onView ? sessionFolder(onView) : terminalProjectId ? { projectId: terminalProjectId } : null;

  useEffect(() => {
    if (projectSettingsVisible && projectQuery.isSuccess) setSkillsSelection(skillsProjectId);
  }, [projectSettingsVisible, projectQuery.isSuccess, skillsProjectId]);

  useEffect(() => {
    if (screen !== 'settings') setSettingsSection('appearance');
  }, [screen]);

  function reviewFiles(finish: () => void) {
    if (installingUpdate.current) return;
    const { items, leave } = useFileStore.getState();
    const unsaved = Object.keys(items).find((view) => {
      const item = items[view];
      return isDirty(item) || (item?.kind === 'file' && item.saving);
    });
    if (unsaved === undefined) finish();
    else leave(unsaved, () => reviewFiles(finish));
  }

  async function restartToUpdate() {
    const next = update.data;
    if (!next || installingUpdate.current) return;
    installingUpdate.current = true;
    setRestarting(true);
    try {
      await next.install();
      await invoke('exit_after_file_review', { restart: true });
    } catch (error) {
      installingUpdate.current = false;
      setRestarting(false);
      toast(errMsg(error), 'error');
    }
  }

  useEffect(() => {
    if (!isTauri()) return;
    const quit = () => reviewFiles(() => {
      void invoke('exit_after_file_review').catch((error) => toast(errMsg(error), 'error'));
    });
    const stop = [listen('review-files-before-quit', quit)];
    if (!IS_MAC) {
      stop.push(getCurrentWindow().onCloseRequested((event) => {
        event.preventDefault();
        quit();
      }));
    }
    return () => {
      for (const listener of stop) void listener.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-ground text-foreground"
    >
      <ProjectBar />
      <div className="flex min-h-0 flex-1 pr-2">
        <NavigationRail unread={pullRequests.unread} mentionsUnread={mentionsUnread} />
        <div hidden={!projectsVisible} className={!projectsVisible ? undefined : 'contents'}><Sidebar pullRequestsByProject={pullRequests.worktreePullsByProject} /></div>
        {projectSettingsVisible && (
          <ProjectPickerSidebar
            projects={orderedPickerProjects}
            selectedId={skillsProjectId}
            pending={projectQuery.isPending}
            onRetry={projectQuery.isError ? () => void projectQuery.refetch() : undefined}
            onSelect={setSkillsSelection}
          />
        )}
        {screen === 'settings' && <SettingsSidebar section={settingsSection} onSelect={setSettingsSection} />}
        <main tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Keep the chat laid out (not display:none) so its virtualized list keeps measurements and scroll when switching screens. */}
          <div aria-hidden={!projectsVisible || undefined} {...(!projectsVisible && { inert: '' })}
            className={cn('tile absolute inset-0 flex min-h-0 flex-col', !projectsVisible && 'invisible')}>
            <SessionPane visible={projectsVisible} />
          </div>
          {screen === 'pull-requests' && <PullRequestsView tracker={pullRequests} />}
          {screen === 'issue-mentions' && <IssuesView />}
          {!projectsVisible && !pullRequestsVisible && screen !== 'issue-mentions' && (
            <div className="tile flex min-h-0 flex-1 flex-col">
              {screen === 'project-list' && <ProjectsView />}
              {screen === 'notes' && <NotesView />}
              {screen === 'dashboard' && <DashboardView />}
              {screen === 'hc-terminals' && <HcTerminals />}
              {screen === 'processes' && <ProcessManager />}
              {screen === 'settings' && <SettingsView section={settingsSection} />}
              {skillsVisible && (
                <section aria-labelledby="skills-title" className="flex min-h-0 flex-1 flex-col">
                  <ModuleHeader id="skills-title" title="Skills" />
                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                    {skillsProjectId ? (
                      <ProjectSkillsSection key={skillsProjectId} projectId={skillsProjectId} />
                    ) : !projectQuery.isPending && !projectQuery.isError && (
                      <p className="text-sm text-muted-foreground">Add a project in Projects to manage its skills.</p>
                    )}
                  </div>
                </section>
              )}
              {mcpVisible && (
                <section aria-labelledby="mcp-title" className="flex min-h-0 flex-1 flex-col">
                  <ModuleHeader id="mcp-title" title="MCP" />
                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                    {skillsProjectId ? (
                      <ProjectMcpSection key={skillsProjectId} projectId={skillsProjectId} />
                    ) : !projectQuery.isPending && !projectQuery.isError && (
                      <p className="text-sm text-muted-foreground">Add a project in Projects to manage its MCP servers.</p>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
          </div>
        </main>
        <div hidden={!projectsVisible} className={!projectsVisible ? undefined : 'contents'}>
          <RightPanel pullRequestsByProject={pullRequests.worktreePullsByProject} />
        </div>
        <ZoomIndicator />
      </div>
      <UnsavedEditsDialog />
      <CloseSessionDialog />
      <StatusBar folder={terminalFolder}
        updateVersion={update.data?.version} restarting={restarting}
        onRestartToUpdate={() => reviewFiles(() => void restartToUpdate())} />
    </div>
  );
}

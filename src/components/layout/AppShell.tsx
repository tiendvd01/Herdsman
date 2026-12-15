import { HcTerminals } from './HcTerminals';
import { ProcessManager } from './ProcessManager';
import { ModuleHeader } from './ModuleHeader';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { check } from '@tauri-apps/plugin-updater';
import { useQuery } from '@tanstack/react-query';
import { useFileClose } from '@/components/files/FileCloseDialog';
import { isDirty, useFileStore } from '@/stores/useFileStore';
import { toast } from '@/components/ui/toast';
import { errMsg } from '@/lib/api';
import { useSavedProjects } from '@/lib/queries';
import { Sidebar } from './Sidebar';
import { WorkspaceView } from './WorkspaceView';
import { useEffect, useRef, useState } from 'react';
import { RightPanel } from '@/components/panels/RightPanel';
import lightIconUrl from '@/assets/herdsman_lightmode.png';
import darkIconUrl from '@/assets/herdsman_darkmode.png';
import { IS_MAC, TRAFFIC_LIGHTS_PAD } from '@/lib/platform';
import { useThemeColors } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { useZoomEffect } from '@/lib/zoomShortcuts';
import { ZoomIndicator } from './ZoomIndicator';
import { IssueMentionsView, useIssueMentions } from './IssueMentions';
import { allProjects, PullRequestsView, usePullRequests } from './PullRequests';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { ProjectPickerSidebar } from './ProjectPickerSidebar';
import { StatusBar } from './StatusBar';
import { NavigationRail } from './NavigationRail';
import { SettingsSidebar, SettingsView, type SettingsSection } from '@/components/settings/SettingsView';
import { ProjectMcpSection } from '@/components/settings/ProjectMcpSection';
import { ProjectSkillsSection } from '@/components/settings/ProjectSkillsSection';
import { useUiStore } from '@/stores/useUiStore';
import { SlackThreadsView } from './SlackThreads';
import { NotesView } from '@/components/notes/NotesView';

export function AppShell() {
  useZoomEffect();
  const fileClose = useFileClose();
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
  const { appearance } = useThemeColors();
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
  const workspaceProjectId = useUiStore((s) => s.projectId);
  const workspaceId = useUiStore((s) => s.workspaceId);
  const [skillsSelection, setSkillsSelection] = useState<string>();
  const projectQuery = useSavedProjects(projectSettingsVisible);
  const pickerProjects = new Map(projectQuery.data?.map((project) => [project.id, project]));
  const orderedPickerProjects = readProjectOrder([...pickerProjects.keys()]).map((id) => pickerProjects.get(id)!);
  const skillsProjectId = pickerProjects.get(skillsSelection ?? workspaceProjectId ?? '')?.id ?? orderedPickerProjects[0]?.id;

  const terminalProjectId = workspaceId ? workspaceProjectId
    : pullRequestsVisible ? (pullRequests.projectId === allProjects ? undefined : pullRequests.projectId)
    : projectSettingsVisible ? skillsProjectId
    : workspaceProjectId;

  useEffect(() => {
    if (projectSettingsVisible && projectQuery.isSuccess) setSkillsSelection(skillsProjectId);
  }, [projectSettingsVisible, projectQuery.isSuccess, skillsProjectId]);

  useEffect(() => {
    if (screen !== 'settings') setSettingsSection('appearance');
  }, [screen]);

  function reviewFiles(finish: () => void) {
    if (installingUpdate.current) return;
    const { tabs } = useFileStore.getState();
    if (tabs.some((file) => file.saving)) {
      toast('Wait for the file to finish saving before quitting.', 'error');
      return;
    }
    const dirty = tabs.find(isDirty);
    if (dirty) fileClose.close(dirty, () => reviewFiles(finish));
    else finish();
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
      className="flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      <div className="relative flex min-h-0 flex-1">
        <div className={cn('pointer-events-none absolute left-0 top-0 z-10 flex h-shell-bar items-center', IS_MAC ? TRAFFIC_LIGHTS_PAD : 'pl-2')}>
          <img src={appearance === 'dark' ? darkIconUrl : lightIconUrl} alt="Herdsman" className="size-6 rounded-sm" />
        </div>
        {fileClose.dialog}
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
          <div data-tauri-drag-region className="h-shell-bar shrink-0 border-b border-border bg-surface" />
          <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Keep the chat laid out (not display:none) so its virtualized list keeps measurements and scroll when switching screens. */}
          <div aria-hidden={!projectsVisible || undefined} {...(!projectsVisible && { inert: '' })}
            className={cn('absolute inset-0 flex min-h-0 flex-col', !projectsVisible && 'invisible')}>
            <WorkspaceView visible={projectsVisible} />
          </div>
          {screen === 'pull-requests' && <PullRequestsView tracker={pullRequests} />}
          {screen === 'issue-mentions' && <IssueMentionsView />}
          {screen === 'slack-threads' && <SlackThreadsView />}
          {screen === 'notes' && <NotesView />}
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
        </main>
        <div hidden={!projectsVisible} className={!projectsVisible ? undefined : 'contents'}>
          <RightPanel pullRequestsByProject={pullRequests.worktreePullsByProject} />
        </div>
        <ZoomIndicator />
      </div>
      <StatusBar workspaceId={workspaceId} projectId={terminalProjectId ?? null}
        updateVersion={update.data?.version} restarting={restarting}
        onRestartToUpdate={() => reviewFiles(() => void restartToUpdate())} />
    </div>
  );
}

import { HcTerminals } from './HcTerminals';
import { ProcessManager } from './ProcessManager';
import { ModuleHeader } from './ModuleHeader';
import { isTauri, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { UnsavedEditsDialog } from '@/components/files/UnsavedEditsDialog';
import { reviewFiles } from '@/stores/usePanelStore';
import { canUpdate, checkForUpdate, useUpdateStore } from '@/stores/useUpdateStore';
import { toast } from '@/components/ui/toast';
import { errMsg } from '@/lib/api';
import { useSavedProjects } from '@/lib/queries';
import { sessionFolder, useSessionOnView } from '@/lib/sessions';
import { Sidebar } from './Sidebar';
import { useEffect, useState } from 'react';
import { RightPanel } from '@/components/panels/RightPanel';
import { IS_MAC } from '@/lib/platform';
import { useAppBadge } from '@/lib/useAppBadge';
import { cn } from '@/lib/utils';
import { useZoomEffect } from '@/lib/zoomShortcuts';
import { ZoomIndicator } from './ZoomIndicator';
import { IssuesView, useIssueMentions } from './Issues';
import { allProjects, PullRequestsView, usePullRequests } from './PullRequests';
import { readProjectOrder } from '@/lib/useNavigationOrder';
import { ProjectPickerSidebar } from './ProjectPickerSidebar';
import { StatusBar } from './StatusBar';
import { NavigationRail } from './NavigationRail';
import { SettingsDialog } from '@/components/settings/SettingsView';
import { ProjectBar } from '@/components/project/ProjectBar';
import { ProjectsView } from '@/components/project/ProjectsView';
import { CloseSessionDialog } from '@/components/session/CloseSessionDialog';
import { SessionPane } from '@/components/session/SessionPane';
import { MemorySection } from '@/components/settings/MemorySection';
import { ProjectMcpSection } from '@/components/settings/ProjectMcpSection';
import { ProjectSkillsSection } from '@/components/settings/ProjectSkillsSection';
import { SkillEditor } from '@/components/settings/SkillEditor';
import { useUiStore } from '@/stores/useUiStore';
import { useDueNotes } from '@/components/notes/NoteCard';
import { NotesView } from '@/components/notes/NotesView';
import { DashboardView } from '@/components/dashboard/DashboardView';
import { t } from '@/lib/i18n';

/** The choice on the Memory screen that is no project. */
const GLOBAL = 'global';

export function AppShell() {
  useZoomEffect();
  const pullRequests = usePullRequests();
  const mentionsUnread = useIssueMentions(true).data?.filter(({ unread }) => unread).length ?? 0;
  const notesDue = useDueNotes();
  useAppBadge(pullRequests.unread + mentionsUnread);
  const screen = useUiStore((s) => s.screen);
  const projectsVisible = screen === 'projects';
  const panelMaximized = useUiStore((s) => s.panelMaximized);
  const sessionHidden = !projectsVisible || panelMaximized;
  const pullRequestsVisible = screen === 'pull-requests';
  const skillsVisible = screen === 'skills';
  const mcpVisible = screen === 'mcp';
  const memoryVisible = screen === 'memory';
  /** Skills, MCP and Memory share one project picker selection. */
  const projectSettingsVisible = skillsVisible || mcpVisible || memoryVisible;
  const projectId = useUiStore((s) => s.projectId);
  const onView = useSessionOnView(projectId);
  const [skillsSelection, setSkillsSelection] = useState<string>();
  const [globalMemory, setGlobalMemory] = useState(false);
  const projectQuery = useSavedProjects(projectSettingsVisible);
  const pickerProjects = new Map(projectQuery.data?.map((project) => [project.id, project]));
  const orderedPickerProjects = readProjectOrder([...pickerProjects.keys()]).map((id) => pickerProjects.get(id)!);
  const skillsProjectId = pickerProjects.get(skillsSelection ?? projectId ?? '')?.id ?? orderedPickerProjects[0]?.id;
  const memoryProjectId = globalMemory ? undefined : skillsProjectId;

  const terminalProjectId = pullRequestsVisible ? (pullRequests.projectId === allProjects ? undefined : pullRequests.projectId)
    : projectSettingsVisible ? skillsProjectId
    : projectId;
  const terminalFolder = onView ? sessionFolder(onView) : terminalProjectId ? { projectId: terminalProjectId } : null;

  useEffect(() => {
    if (projectSettingsVisible && projectQuery.isSuccess) setSkillsSelection(skillsProjectId);
  }, [projectSettingsVisible, projectQuery.isSuccess, skillsProjectId]);

  useEffect(() => {
    if (!canUpdate()) return;
    void checkForUpdate();
    const timer = setInterval(() => void checkForUpdate(), 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    const quit = () => {
      // The new version is being installed, and the app quits after it.
      if (useUpdateStore.getState().step === 'restarting') return;
      reviewFiles(() => void invoke('exit_after_file_review').catch((error) => toast(errMsg(error), 'error')));
    };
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
        <NavigationRail unread={pullRequests.unread} mentionsUnread={mentionsUnread} notesDue={notesDue} />
        <div hidden={!projectsVisible} className={!projectsVisible ? undefined : 'contents'}><Sidebar pullRequestsByProject={pullRequests.worktreePullsByProject} /></div>
        {projectSettingsVisible && (
          <ProjectPickerSidebar
            projects={orderedPickerProjects}
            selectedId={memoryVisible ? memoryProjectId ?? GLOBAL : skillsProjectId}
            globalId={memoryVisible ? GLOBAL : undefined}
            pending={projectQuery.isPending}
            onRetry={projectQuery.isError ? () => void projectQuery.refetch() : undefined}
            onSelect={(id) => {
              if (memoryVisible) setGlobalMemory(id === GLOBAL);
              if (id !== GLOBAL) setSkillsSelection(id);
            }}
          />
        )}
        <div className="relative flex min-w-0 flex-1">
        <main tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Keep the chat laid out (not display:none) so its virtualized list keeps measurements and scroll when switching screens. */}
          <div aria-hidden={sessionHidden || undefined} {...(sessionHidden && { inert: '' })}
            className={cn('absolute inset-0 flex min-h-0 flex-col', sessionHidden && 'invisible')}>
            <SessionPane visible={projectsVisible} />
          </div>
          {screen === 'pull-requests' && <PullRequestsView tracker={pullRequests} />}
          {screen === 'issue-mentions' && <IssuesView />}
          {!projectsVisible && !pullRequestsVisible && screen !== 'issue-mentions' && (
            <div className="flex min-h-0 flex-1 flex-col">
              {screen === 'project-list' && <ProjectsView />}
              {screen === 'notes' && <NotesView />}
              {screen === 'dashboard' && <DashboardView />}
              {screen === 'hc-terminals' && <HcTerminals />}
              {screen === 'processes' && <ProcessManager />}
              {skillsVisible && (
                <section aria-labelledby="skills-title" className="flex min-h-0 flex-1 flex-col">
                  <ModuleHeader id="skills-title" title={t('Skills')} />
                  <div className="relative flex min-h-0 flex-1 flex-col">
                    <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
                      {skillsProjectId ? (
                        <ProjectSkillsSection key={skillsProjectId} projectId={skillsProjectId} />
                      ) : !projectQuery.isPending && !projectQuery.isError && (
                        <p className="text-sm text-muted-foreground">{t('Add a project in Projects to manage its skills.')}</p>
                      )}
                    </div>
                    {skillsProjectId && <SkillEditor key={skillsProjectId} projectId={skillsProjectId} />}
                  </div>
                </section>
              )}
              {memoryVisible && (
                <section aria-labelledby="memory-title" className="flex min-h-0 flex-1 flex-col">
                  <ModuleHeader id="memory-title" title={t('Memory')} />
                  {!projectQuery.isPending && <MemorySection key={memoryProjectId ?? GLOBAL} projectId={memoryProjectId} />}
                </section>
              )}
              {mcpVisible && (
                <section aria-labelledby="mcp-title" className="flex min-h-0 flex-1 flex-col">
                  <ModuleHeader id="mcp-title" title="MCP" />
                  <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
                    {skillsProjectId ? (
                      <ProjectMcpSection key={skillsProjectId} projectId={skillsProjectId} />
                    ) : !projectQuery.isPending && !projectQuery.isError && (
                      <p className="text-sm text-muted-foreground">{t('Add a project in Projects to manage its MCP servers.')}</p>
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
        </div>
        <ZoomIndicator />
      </div>
      <SettingsDialog />
      <UnsavedEditsDialog />
      <CloseSessionDialog />
      <StatusBar folder={terminalFolder} />
    </div>
  );
}

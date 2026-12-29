// The centre of the screen of a project: the session on view with its title line.
import { useEffect, useState } from 'react';
import { PanelLeft } from 'lucide-react';
import { SessionView } from '@/components/conversation/SessionView';
import { CoordinatorCrumb } from '@/components/conversation/ActiveWorkers';
import { ProjectActions } from '@/components/project/ProjectActions';
import { Button } from '@/components/ui/button';
import { EarTag } from '@/components/ui/ear-tag';
import { ShortcutHint, Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { withoutImageMarks } from '@/lib/imageMarks';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useProjects, useSessionList, useWorktrees } from '@/lib/queries';
import { sessionPlace, sessionTitle, useNewSessionChats, useSeen, useView } from '@/lib/sessions';
import { toggleSidebar } from '@/lib/sidebarShortcuts';
import type { Session } from '@/lib/types';
import { useDetailsBeside } from '@/lib/useLayoutWidths';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/stores/useSessionStore';
import { useUiStore } from '@/stores/useUiStore';
import { NewSessionChat } from './NewSessionChat';
import { SessionDetails } from './SessionDetails';
import { SessionMenu } from './SessionMenu';
import { t } from '@/lib/i18n';

export function SessionPane({ visible = true }: { visible?: boolean }) {
  const { project, session, folder, view } = useView();
  const { data: worktrees } = useWorktrees(session?.worktree ? session.project_id : null);
  const beside = useDetailsBeside();
  const chat = useNewSessionChats(project?.id ?? '').current;
  /** The first message of a thread that starts, which names it. */
  const first = useSessionStore((s) => session === null ? s.sendingPrompts[chat]?.text : undefined);

  return (
    <>
      {/* The messages scroll below it, and the details reach over its end. */}
      <header className="@container/title z-10 flex h-panel-bar shrink-0 items-center gap-2 px-3">
        <SidebarToggle />
        {session?.coordinator_id && <CoordinatorCrumb key={session.id} sessionId={session.id} />}
        {session !== undefined && (
          <h1 className="min-w-0 text-lg font-bold">
            <TruncatedText className="block truncate">{session ? sessionTitle(session) : withoutImageMarks(first ?? '').trim().slice(0, 80) || t('New thread')}</TruncatedText>
          </h1>
        )}
        {session && <>
          {/* A worker has its folder below the message box, with the branch on hover, and its title needs the room more. */}
          <EarTag className={cn('max-w-[40%] shrink-0 bg-card appear', session.coordinator_id && '@max-[40rem]/title:hidden')}>{sessionPlace(session, worktrees)}</EarTag>
          <SessionMenu key={session.id} session={session} onView />
        </>}
        <span className={cn('flex-1', project && beside && 'min-w-81')} />
        {project && !beside && <ProjectActions key={project.id} projectId={project.id} folder={(session ? session.folder_missing : project.missing) ? null : folder} />}
      </header>
      <div className="flex min-h-0 flex-1 [--above:var(--spacing-panel-bar)]">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {project && <Sessions projectId={project.id} onView={session ?? undefined} visible={visible} />}
          {project && session === null && <NewSessionChat project={project} visible={visible} />}
          {view === '' && (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
              <h2 className="text-2xl font-bold">{t('Open a project')}</h2>
              <p className="text-sm text-muted-foreground">{t('Use + on the bar above. Agents work in the folder of a project.')}</p>
            </div>
          )}
        </div>
        {/* The column keeps its width while another screen shows, or the hidden conversations would move. */}
        {/* It lies over the right part of the conversation, which scrolls and has its scroll bar in the free room beside the card. */}
        {project && beside && (
          <div className="pointer-events-none z-20 -mt-(--above) flex w-81 shrink-0 flex-col items-start">
            {visible && (
              <div className="glass pointer-events-auto flex min-h-0 flex-col rounded-2xl">
                {/* The glass must not scroll itself. */}
                <div className="min-h-0 overflow-y-auto overscroll-contain rounded-[inherit]"><SessionDetails /></div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * Sessions that were on view stay mounted while their project is selected, so that they keep their place in the conversation.
 * Of another open project only the one that the user returns to stays, and the others free their memory.
 * That one is mounted before its first visit too, because a long conversation takes a moment to load.
 */
function Sessions({ projectId, onView, visible }: { projectId: string; onView?: Session; visible: boolean }) {
  const { data: listed = [] } = useSessionList();
  const { data: projects = [] } = useProjects();
  const lastOnView = useUiStore((s) => s.sessionByProject);
  const [visited, setVisited] = useState<string[]>([]);
  const stays = ({ id, project_id, coordinator_id }: Session) =>
    // A worker can come on view in the side panel meanwhile, and a session has one view at a time.
    !coordinator_id && (project_id === projectId || (lastOnView[project_id] === id && projects.some((project) => project.id === project_id)));
  const mounted = visited.flatMap((id) => id === onView?.id ? onView : listed.filter((session) => session.id === id && stays(session)));
  if (onView && !visited.includes(onView.id)) setVisited([...visited, onView.id]);
  else if (mounted.length < visited.length) setVisited(mounted.map(({ id }) => id));
  const next = projects.map(({ id }) => lastOnView[id]).find((id) => id && !visited.includes(id) && listed.some((session) => session.id === id && stays(session)));
  useEffect(() => {
    if (!next) return;
    // One at a time, with a pause for the thread on view and for what the user does.
    const timer = setTimeout(() => setVisited((visited) => visited.includes(next) ? visited : [...visited, next]), 1500);
    return () => clearTimeout(timer);
  }, [next]);
  return mounted.map((session) => <SessionPanel key={session.id} session={session} onView={visible && session === onView} />);
}

function SessionPanel({ session, onView }: { session: Session; onView: boolean }) {
  useSeen(session, onView);
  return (
    // Hidden sessions stay laid out, because display:none would lose the scroll position of the virtualized conversation.
    <div aria-hidden={!onView || undefined} {...(!onView && { inert: '' })}
      className={cn('absolute inset-0 flex min-h-0 min-w-0 flex-col', !onView && 'invisible')}>
      <SessionView session={session} visible={onView} />
    </div>
  );
}

function SidebarToggle() {
  const binding = effectiveShortcut('sidebar', useShortcutBindings());
  const open = useUiStore((s) => s.sidebarOpen);
  return (
    <Tooltip content={<ShortcutHint label={open ? t('Collapse sidebar') : t('Expand sidebar')} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="glass"
        size="icon"
        aria-label={open ? t('Collapse sidebar') : t('Expand sidebar')}
        aria-keyshortcuts={shortcutLabel(binding, true)}
        aria-expanded={open}
        onClick={() => toggleSidebar('left')}>
        <PanelLeft />
      </Button>
    </Tooltip>
  );
}

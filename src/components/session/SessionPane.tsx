// The centre of the screen of a project: the session on view with its title line.
import { useState } from 'react';
import { PanelLeft } from 'lucide-react';
import { SessionView } from '@/components/conversation/SessionView';
import { CoordinatorCrumb } from '@/components/conversation/WorkerStrip';
import { ProjectActions } from '@/components/project/ProjectActions';
import { Button } from '@/components/ui/button';
import { EarTag } from '@/components/ui/ear-tag';
import { ShortcutHint, Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { withoutImageMarks } from '@/lib/imageMarks';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useSessionList, useWorktrees } from '@/lib/queries';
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

export function SessionPane({ visible = true }: { visible?: boolean }) {
  const { project, session, folder, view } = useView();
  const { data: worktrees } = useWorktrees(session?.worktree ? session.project_id : null);
  const beside = useDetailsBeside();
  const chat = useNewSessionChats(project?.id ?? '').current;
  /** The first message of a thread that starts, which names it. */
  const first = useSessionStore((s) => session === null ? s.sendingPrompts[chat]?.text : undefined);

  return (
    <>
      <header className="@container/title flex h-panel-bar shrink-0 items-center gap-2 border-b-[1.5px] border-edge px-3">
        <SidebarToggle />
        {session?.coordinator_id && <CoordinatorCrumb key={session.id} sessionId={session.id} />}
        {session !== undefined && (
          <h1 className="min-w-0 font-display text-[17px] font-extrabold">
            <TruncatedText className="block truncate">{session ? sessionTitle(session) : withoutImageMarks(first ?? '').trim().slice(0, 80) || 'New thread'}</TruncatedText>
          </h1>
        )}
        {session && <>
          {/* A worker has its branch below the message box too, and its title needs the room more. */}
          <EarTag className={cn('max-w-[40%] shrink-0 appear', session.coordinator_id && '@max-[40rem]/title:hidden')}>{sessionPlace(session, worktrees)}</EarTag>
          <SessionMenu key={session.id} session={session} onView />
        </>}
        <span className="flex-1" />
        {project && !beside && <ProjectActions key={project.id} projectId={project.id} folder={(session ? session.folder_missing : project.missing) ? null : folder} />}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {project && <Sessions key={project.id} onView={session ?? undefined} visible={visible} />}
          {project && session === null && <NewSessionChat project={project} visible={visible} />}
          {view === '' && (
            <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
              <h2 className="font-display text-2xl font-extrabold">Open a project</h2>
              <p className="text-sm text-muted-foreground">Use + on the bar above. Agents work in the folder of a project.</p>
            </div>
          )}
        </div>
        {/* The column keeps its width while another screen shows, or the hidden conversations would move. */}
        {/* It lies over the right part of the conversation, which scrolls and has its scroll bar in the free room around the card. */}
        {project && beside && <div className="pointer-events-none relative flex w-81 shrink-0 flex-col py-3 pr-3">{visible && <SessionDetails className="pointer-events-auto" />}</div>}
      </div>
    </>
  );
}

/** Sessions that were on view stay mounted while their project is selected, so that they keep their place in the conversation. */
function Sessions({ onView, visible }: { onView?: Session; visible: boolean }) {
  const { data: listed = [] } = useSessionList();
  const [visited, setVisited] = useState<string[]>([]);
  if (onView && !visited.includes(onView.id)) setVisited([...visited, onView.id]);
  return visited.map((id) => {
    // A worker can come on view in the side panel meanwhile, and a session has one view at a time.
    const session = id === onView?.id ? onView : listed.find((session) => session.id === id && !session.coordinator_id);
    return session && <SessionPanel key={id} session={session} onView={visible && session === onView} />;
  });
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
    <Tooltip content={<ShortcutHint label={open ? 'Collapse sidebar' : 'Expand sidebar'} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="muted"
        size="icon-sm"
        aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}
        aria-keyshortcuts={shortcutLabel(binding, true)}
        aria-expanded={open}
        onClick={() => toggleSidebar('left')}>
        <PanelLeft />
      </Button>
    </Tooltip>
  );
}

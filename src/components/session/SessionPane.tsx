// The centre of the Projects screen: the session on view with its title line, and the drawer over it.
import { useLayoutEffect, useState } from 'react';
import { PanelLeft, PanelRight } from 'lucide-react';
import { SessionView } from '@/components/conversation/SessionView';
import { FileDrawer } from '@/components/files/FileDrawer';
import { Button, Kbd } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { TruncatedText } from '@/components/ui/truncated-text';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useSessionList, useWorktrees } from '@/lib/queries';
import { sessionPlace, sessionTitle, useView } from '@/lib/sessions';
import { toggleSidebar } from '@/lib/sidebarShortcuts';
import type { Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/useUiStore';
import { NewSessionChat } from './NewSessionChat';
import { SessionMenu } from './SessionMenu';

export function SessionPane({ visible = true }: { visible?: boolean }) {
  const { project, session, folder, view } = useView();
  const { data: worktrees } = useWorktrees(session?.worktree ? session.project_id : null);

  return (
    <>
      <header className="flex h-shell-bar shrink-0 items-center gap-2 border-b border-border bg-surface px-4">
        <SidebarToggle />
        {session !== undefined && (
          <h1 className="min-w-0 text-sm font-semibold">
            <TruncatedText className="block truncate">{session ? sessionTitle(session) : 'New session'}</TruncatedText>
          </h1>
        )}
        {session && <>
          <TruncatedText className="min-w-0 max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{sessionPlace(session, worktrees)}</TruncatedText>
          <SessionMenu key={session.id} session={session} onView />
        </>}
        <span className="flex-1" />
        <RightPanelToggle />
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {project && <Sessions key={project.id} onView={session ?? undefined} visible={visible} />}
        {project && session === null && <NewSessionChat project={project} visible={visible} />}
        {view === '' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-8 text-center">
            <h2 className="text-lg font-semibold">Open a project</h2>
            <p className="text-sm text-muted-foreground">Use + on the bar above. Agents work in the folder of a project.</p>
          </div>
        )}
        <FileDrawer view={view} session={session} folder={folder} visible={visible} />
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
    const session = id === onView?.id ? onView : listed.find((session) => session.id === id);
    return session && <SessionPanel key={id} session={session} onView={visible && session === onView} />;
  });
}

function SessionPanel({ session, onView }: { session: Session; onView: boolean }) {
  // The user sees the result of a finished turn when the session is on view and the window has the focus.
  const status = useUiStore((s) => onView ? s.statuses[session.id] : undefined);
  useLayoutEffect(() => {
    if (!onView) return;
    const acknowledge = () => useUiStore.getState().acknowledgeCompletion(session);
    if (document.hasFocus()) acknowledge();
    window.addEventListener('focus', acknowledge);
    return () => window.removeEventListener('focus', acknowledge);
  }, [onView, session, status]);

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
        variant="ghost"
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

function RightPanelToggle() {
  const binding = effectiveShortcut('side-panel', useShortcutBindings());
  const rightOpen = useUiStore((s) => s.rightOpen);
  return (
    <Tooltip content={<ShortcutHint label={rightOpen ? 'Hide side panel' : 'Show side panel'} kbd={shortcutLabel(binding)} />}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={rightOpen ? 'Hide side panel' : 'Show side panel'}
        aria-keyshortcuts={shortcutLabel(binding, true)}
        aria-expanded={rightOpen}
        onClick={() => toggleSidebar('right')}>
        <PanelRight />
      </Button>
    </Tooltip>
  );
}

/** Tooltip text with its keyboard shortcut. */
function ShortcutHint({ label, kbd }: { label: string; kbd: string }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      <Kbd className="border-primary-foreground/25 bg-transparent text-primary-foreground/80">{kbd}</Kbd>
    </span>
  );
}

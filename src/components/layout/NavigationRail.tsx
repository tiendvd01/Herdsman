import { motion } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { useEffect, useRef, useState } from 'react';
import { Activity, AtSign, Folders, GitPullRequest, Layers, NotebookPen, PanelLeftClose, PanelLeftOpen, Plug, Settings, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useUiStore, type Screen } from '@/stores/useUiStore';

export const RAIL_SCREENS = [
  { id: 'projects', name: 'Projects', Icon: Folders },
  { id: 'pull-requests', name: 'Pull Requests', Icon: GitPullRequest },
  { id: 'issue-mentions', name: 'Issue Mentions', Icon: AtSign },
  { id: 'notes', name: 'Notes', Icon: NotebookPen },
  { id: 'skills', name: 'Skills', Icon: Layers },
  { id: 'mcp', name: 'MCP', Icon: Plug },
  { id: 'hc-terminals', name: 'HC Terminals', Icon: Terminal },
  { id: 'processes', name: 'Process Manager', Icon: Activity },
  { id: 'settings', name: 'Settings', Icon: Settings },
] satisfies { id: Screen; name: string; Icon: typeof Folders }[];

export function NavigationRail({ unread, mentionsUnread = 0 }: { unread: number; mentionsUnread?: number }) {
  const screen = useUiStore((s) => s.screen);
  const setScreen = useUiStore((s) => s.setScreen);
  const settingsKey = effectiveShortcut('settings', useShortcutBindings());
  const [expanded, setExpanded] = useState(false);
  const reduced = useReduceInterfaceMotion();
  const projectsButton = useRef<HTMLButtonElement>(null);
  const previousScreen = useRef(screen);
  useEffect(() => {
    // A project tab that was used to leave the other screen keeps the focus.
    if (previousScreen.current !== 'projects' && screen === 'projects' && !document.activeElement?.closest('header')) {
      projectsButton.current?.focus();
    }
    previousScreen.current = screen;
  }, [screen]);

  const unreadCount: Partial<Record<Screen, number>> = { 'pull-requests': unread, 'issue-mentions': mentionsUnread };
  const toggleLabel = expanded ? 'Collapse navigation' : 'Expand navigation';
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  return (
    <motion.div
      className="h-full shrink-0"
      style={{ width: 'calc(var(--spacing) * var(--rail-size, 15))' }}
      initial={false}
      animate={{ '--rail-size': expanded ? 48 : 15 }}
      transition={interfaceTransition(reduced, !expanded)}
    >
      <nav aria-label="Views" className="flex h-full flex-col gap-1 overflow-y-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {RAIL_SCREENS.map(({ id, name, Icon }) => {
          const count = unreadCount[id] ?? 0;
          return (
          <Tooltip key={id} content={count > 0 ? `${name}, unread notifications` : name} side="right">
            <Button ref={id === 'projects' ? projectsButton : undefined}
              variant="ghost" size="sm" className={cn('h-10.5 min-w-0 shrink-0 hover:bg-background/60 active:bg-background [&_svg]:size-4.5',
                expanded ? 'justify-start px-3' : 'px-0', screen === id && 'border-edge bg-background hover:bg-background')}
              aria-label={count > 0 ? `${name}, ${count} unread` : name} aria-current={screen === id ? 'page' : undefined}
              aria-keyshortcuts={id === 'settings' ? shortcutLabel(settingsKey, true) : undefined}
              onClick={() => setScreen(id)}>
              <span className="relative inline-flex shrink-0">
                <Icon aria-hidden="true" />
                {count > 0 && (
                  <span aria-hidden="true" data-slot="unread-dot"
                    className="pointer-events-none absolute -top-1 -right-1.5 size-2.5 rounded-full bg-attention border-[1.5px] border-edge" />
                )}
              </span>
              {expanded && (
                <motion.span aria-hidden="true" className="truncate"
                  initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }}
                  transition={interfaceTransition(reduced)}>
                  {name}
                </motion.span>
              )}
            </Button>
          </Tooltip>
          );
        })}
        <Tooltip content={toggleLabel} side="right">
          <Button variant="ghost" size="icon" aria-label={toggleLabel} aria-expanded={expanded}
            className="mt-auto size-10.5 shrink-0 self-end hover:bg-background/60 [&_svg]:size-4.5" onClick={() => setExpanded((value) => !value)}>
            <ToggleIcon aria-hidden="true" />
          </Button>
        </Tooltip>
      </nav>
    </motion.div>
  );
}

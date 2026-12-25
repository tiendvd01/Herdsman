import { motion } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { useEffect, useRef, useState } from 'react';
import { Activity, CircleDot, Folders, GitPullRequest, Layers, LayoutDashboard, NotebookPen, PanelLeftClose, PanelLeftOpen, Plug, Settings, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { RAIL } from '@/lib/layout';
import { cn } from '@/lib/utils';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useUiStore, type Screen } from '@/stores/useUiStore';
import { ResizeHandle } from './ResizeHandle';

/** Settings has no name: it sits apart at the bottom of the rail. */
const RAIL_GROUPS = [
  { id: 'work', label: 'Work' },
  { id: 'agents', label: 'Agents' },
  { id: 'monitor', label: 'Monitor' },
  { id: 'settings', label: undefined },
] as const;

type RailGroup = (typeof RAIL_GROUPS)[number]['id'];

export const RAIL_SCREENS = [
  { id: 'project-list', name: 'Projects', Icon: Folders, group: 'work' },
  { id: 'pull-requests', name: 'Pull Requests', Icon: GitPullRequest, group: 'work' },
  { id: 'issue-mentions', name: 'Issues', Icon: CircleDot, group: 'work' },
  { id: 'notes', name: 'Notes', Icon: NotebookPen, group: 'work' },
  { id: 'skills', name: 'Skills', Icon: Layers, group: 'agents' },
  { id: 'mcp', name: 'MCP', Icon: Plug, group: 'agents' },
  { id: 'dashboard', name: 'Dashboard', Icon: LayoutDashboard, group: 'monitor' },
  { id: 'hc-terminals', name: 'HC Terminals', Icon: Terminal, group: 'monitor' },
  { id: 'processes', name: 'Resources', Icon: Activity, group: 'monitor' },
  { id: 'settings', name: 'Settings', Icon: Settings, group: 'settings' },
] satisfies { id: Screen; name: string; Icon: typeof Folders; group: RailGroup }[];

export function NavigationRail({ unread, mentionsUnread = 0 }: { unread: number; mentionsUnread?: number }) {
  const screen = useUiStore((s) => s.screen);
  const setScreen = useUiStore((s) => s.setScreen);
  const railWidth = useUiStore((s) => s.railWidth);
  const setRailWidth = useUiStore((s) => s.setRailWidth);
  const settingsKey = effectiveShortcut('settings', useShortcutBindings());
  const [expanded, setExpanded] = useState(true);
  const reduced = useReduceInterfaceMotion();
  const previousScreen = useRef(screen);
  useEffect(() => {
    // The tab of the project takes the focus, unless another one was used to leave the other screen.
    if (previousScreen.current !== 'projects' && screen === 'projects' && !document.activeElement?.closest('header')) {
      document.querySelector<HTMLElement>('[data-project-tabs] [aria-selected="true"]')?.focus();
    }
    previousScreen.current = screen;
  }, [screen]);

  const unreadCount: Partial<Record<Screen, number>> = { 'pull-requests': unread, 'issue-mentions': mentionsUnread };
  const toggleLabel = expanded ? 'Collapse navigation' : 'Expand navigation';
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  return (
    // The rail scrolls, so the focus ring of its first and last button needs room above and below. That room leaves clicks to the title bar.
    <motion.div
      className="pointer-events-none relative -my-1.5 shrink-0"
      // The open fraction is animated, so dragging the handle changes the width at once.
      style={{ width: `calc(var(--spacing) * 14.5 + (${railWidth}px - var(--spacing) * 14.5) * var(--rail-open, 0))` }}
      initial={false}
      animate={{ '--rail-open': expanded ? 1 : 0 }}
      transition={interfaceTransition(reduced, !expanded)}
    >
      <nav aria-label="Views" className="flex h-full flex-col overflow-y-auto px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:pointer-events-auto">
        {RAIL_GROUPS.map(({ id: group, label }, index) => (
          <div key={group} role={label && 'group'} aria-label={label} className={cn('flex flex-col', group === 'settings' && 'mt-auto')}>
            {/* The first group gets its heading only in the open rail; the others keep their height, so the buttons stay in place. */}
            <motion.div aria-hidden="true" className="flex h-5 shrink-0 items-center gap-2 overflow-hidden px-1"
              initial={false} animate={{ height: index === 0 && !expanded ? 0 : 20 }}
              transition={interfaceTransition(reduced, !expanded)}>
              {expanded && label && (
                <motion.span className="truncate text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                  initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }} transition={interfaceTransition(reduced)}>
                  {label}
                </motion.span>
              )}
              {index > 0 && <span data-slot="rail-divider" className="h-[1.5px] flex-1 rounded-full bg-edge" />}
            </motion.div>
            <div className="flex flex-col gap-1">
              {RAIL_SCREENS.filter((entry) => entry.group === group).map(({ id, name, Icon }) => {
                const count = unreadCount[id] ?? 0;
                const current = screen === id || (id === 'project-list' && screen === 'projects');
                return (
                  <Tooltip key={id} content={count > 0 ? `${name}, unread notifications` : name} side="right">
                    <Button variant="ghost" size="sm" className={cn('h-10.5 min-h-7 min-w-0 justify-start gap-0 px-0 hover:bg-background/60 active:bg-background [&_svg]:size-4.5',
                        current && 'border-edge bg-selected hover:bg-selected active:bg-selected')}
                      aria-label={count > 0 ? `${name}, ${count} unread` : name} aria-current={current ? 'page' : undefined}
                      aria-keyshortcuts={id === 'settings' ? shortcutLabel(settingsKey, true) : undefined}
                      onClick={() => setScreen(id)}>
                      {/* As wide as the folded button inside its outline, so the icon stays in place while the rail opens and closes. */}
                      <span className="relative flex w-[calc(--spacing(10.5)-2.5px)] shrink-0 justify-center">
                        <Icon aria-hidden="true" />
                        {count > 0 && (
                          <span aria-hidden="true" data-slot="unread-dot"
                            className="pointer-events-none absolute -top-1 right-1 size-2.5 rounded-full bg-attention border-[1.5px] border-edge" />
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
            </div>
          </div>
        ))}
        <Tooltip content={toggleLabel} side="right">
          <Button variant="ghost" size="icon" aria-label={toggleLabel} aria-expanded={expanded}
            className="mt-1 size-10.5 min-h-7 shrink-0 self-end hover:bg-background/60 [&_svg]:size-4.5" onClick={() => setExpanded((value) => !value)}>
            <ToggleIcon aria-hidden="true" />
          </Button>
        </Tooltip>
      </nav>
      {expanded && (
        <ResizeHandle side="left" label="Resize navigation" className="pointer-events-auto" value={railWidth} min={RAIL.min} max={RAIL.max}
          onChange={setRailWidth} onReset={() => setRailWidth(RAIL.def)} />
      )}
    </motion.div>
  );
}

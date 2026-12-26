import { motion } from 'motion/react';
import { interfaceTransition, useReduceInterfaceMotion } from '@/lib/interfaceMotion';
import { useEffect, useRef, type CSSProperties } from 'react';
import { Activity, CircleDot, Folders, GitPullRequest, Layers, LayoutDashboard, NotebookPen, PanelLeftClose, PanelLeftOpen, Plug, Settings, Terminal } from 'lucide-react';
import lightIconUrl from '@/assets/herdsman_lightmode.png';
import darkIconUrl from '@/assets/herdsman_darkmode.png';
import { Count } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { RAIL } from '@/lib/layout';
import { cn } from '@/lib/utils';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { useThemeColors } from '@/lib/theme';
import { useUiStore, type Screen } from '@/stores/useUiStore';
import { ResizeHandle } from './ResizeHandle';

/** Each group has its own colour, behind the icons of its screens. */
const RAIL_GROUPS = [
  { id: 'work', label: 'Work', color: 'var(--project-6)' },
  { id: 'agents', label: 'Agents', color: 'var(--project-3)' },
  { id: 'monitor', label: 'Monitor', color: 'var(--project-5)' },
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
] satisfies { id: Screen; name: string; Icon: typeof Folders; group: RailGroup }[];

/** No screen but a dialog, so it sits apart at the bottom of the rail. */
const SETTINGS = { id: 'settings', name: 'Settings', Icon: Settings } as const;

/** A button in the padding and the outline of the panel, with the ground on both sides. */
const FOLDED = '(var(--spacing) * 17 + 3px)';

export function NavigationRail({ unread, mentionsUnread = 0, notesDue = 0 }: { unread: number; mentionsUnread?: number; notesDue?: number }) {
  const screen = useUiStore((s) => s.screen);
  const setScreen = useUiStore((s) => s.setScreen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const railWidth = useUiStore((s) => s.railWidth);
  const setRailWidth = useUiStore((s) => s.setRailWidth);
  const settingsKey = effectiveShortcut('settings', useShortcutBindings());
  const expanded = useUiStore((s) => s.railOpen);
  const setExpanded = (railOpen: boolean) => useUiStore.setState({ railOpen });
  const reduced = useReduceInterfaceMotion();
  const { appearance } = useThemeColors();
  const previousScreen = useRef(screen);
  useEffect(() => {
    // The tab of the project takes the focus, unless another one was used to leave the other screen.
    if (previousScreen.current !== 'projects' && screen === 'projects' && !document.activeElement?.closest('header')) {
      document.querySelector<HTMLElement>('[data-project-tabs] [aria-selected="true"]')?.focus();
    }
    previousScreen.current = screen;
  }, [screen]);

  const unreadCount: Partial<Record<Screen, number>> = { 'pull-requests': unread, 'issue-mentions': mentionsUnread, notes: notesDue };
  const toggleLabel = expanded ? 'Collapse navigation' : 'Expand navigation';
  const ToggleIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  const screenButton = ({ id, name, Icon }: (typeof RAIL_SCREENS)[number] | typeof SETTINGS, color?: string) => {
    const count = id === 'settings' ? 0 : unreadCount[id] ?? 0;
    const current = screen === id || (id === 'project-list' && screen === 'projects');
    return (
      <Tooltip key={id} content={count > 0 ? `${name}, ${id === 'notes' ? 'to review' : 'unread notifications'}` : name} side="right">
        <Button variant="ghost" size="sm" className={cn('h-9 min-w-0 shrink-0 justify-start gap-1 px-0',
            current && 'border-edge bg-selected font-semibold hover:bg-selected active:bg-selected')}
          aria-label={count > 0 ? `${name}, ${count} ${id === 'notes' ? 'to review' : 'unread'}` : name} aria-current={current ? 'page' : undefined}
          {...(id === 'settings' && { 'aria-haspopup': 'dialog', 'aria-keyshortcuts': shortcutLabel(settingsKey, true) })}
          onClick={() => id === 'settings' ? setSettingsOpen(true) : setScreen(id)}>
          {/* As wide as the folded button inside its outline, so the icon stays in place while the rail opens and closes. */}
          <span className="flex w-[calc(--spacing(9)-3px)] shrink-0 justify-center">
            <span style={{ '--tint': color } as CSSProperties}
              className={cn('relative grid size-6 place-items-center rounded-sm bg-foreground/10',
                color && 'bg-[color-mix(in_srgb,var(--tint)_45%,var(--sidebar))] dark:bg-[color-mix(in_srgb,var(--tint)_22%,var(--sidebar))] dark:text-(--tint)')}>
              <Icon aria-hidden="true" />
              {count > 0 && !expanded && (
                <span aria-hidden="true" data-slot="unread-dot"
                  className="pointer-events-none absolute -top-1 -right-1 size-2.5 rounded-full bg-attention border-[1.5px] border-edge" />
              )}
            </span>
          </span>
          {expanded && (
            <motion.span aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-1 pr-1.5"
              initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }}
              transition={interfaceTransition(reduced)}>
              <span className="min-w-0 flex-1 truncate text-left">{name}</span>
              {count > 0 && <Count attention>{count}</Count>}
            </motion.span>
          )}
        </Button>
      </Tooltip>
    );
  };
  return (
    <motion.div
      className="relative shrink-0 px-2"
      // The open fraction is animated, so dragging the handle changes the width at once.
      style={{ width: `calc(${FOLDED} + (${railWidth}px - ${FOLDED}) * var(--rail-open, 0))` }}
      initial={false}
      animate={{ '--rail-open': expanded ? 1 : 0 }}
      transition={interfaceTransition(reduced, !expanded)}
    >
      <nav aria-label="Views" className="tile flex h-full flex-col overflow-y-auto bg-sidebar p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {/* As high as the headers of the other panels, so their lines meet. */}
        <div className="-mx-2 -mt-2 mb-2 flex h-panel-bar shrink-0 items-center gap-1.5 border-b-[1.5px] border-edge px-2">
          <span className="flex w-9 shrink-0 justify-center">
            <span className="isolate size-8 overflow-hidden rounded-md border-[1.5px] border-edge bg-background">
              {/* The blend swaps the white or black ground of the art for the one of the theme; the scale trims its empty margin. */}
              <img src={appearance === 'dark' ? darkIconUrl : lightIconUrl} alt="Herdsman"
                className="size-full translate-y-[5%] scale-118 mix-blend-multiply dark:mix-blend-screen" />
            </span>
          </span>
          {expanded && (
            <motion.span aria-hidden="true" className="min-w-0 truncate font-display text-[17px] font-extrabold"
              initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }} transition={interfaceTransition(reduced)}>
              Herdsman
            </motion.span>
          )}
        </div>
        {RAIL_GROUPS.map(({ id: group, label, color }, index) => (
          <div key={group} role="group" aria-label={label} className="flex shrink-0 flex-col gap-0.5">
            {/* The first group gets its heading only in the open rail; the others keep their height, so the buttons stay in place. */}
            <motion.div aria-hidden="true" className="flex shrink-0 items-center overflow-hidden px-1.5"
              initial={false} animate={{ height: index > 0 ? 30 : expanded ? 22 : 0 }}
              transition={interfaceTransition(reduced, !expanded)}>
              {expanded ? (
                <motion.span className="mt-auto truncate pb-0.5 text-xs font-medium text-muted-foreground"
                  initial={{ opacity: reduced ? 1 : 0 }} animate={{ opacity: 1 }} transition={interfaceTransition(reduced)}>
                  {label}
                </motion.span>
              ) : index > 0 && <span data-slot="rail-divider" className="h-px flex-1 bg-edge/30" />}
            </motion.div>
            {RAIL_SCREENS.filter((entry) => entry.group === group).map((entry) => screenButton(entry, color))}
          </div>
        ))}
        <div className="mt-auto shrink-0 pt-2">
          <div className={cn('flex gap-0.5 border-t border-edge/30 pt-2', expanded ? '*:first:flex-1' : 'flex-col')}>
            {screenButton(SETTINGS)}
            <Tooltip content={toggleLabel} side="right">
              <Button variant="muted" size="icon" aria-label={toggleLabel} aria-expanded={expanded}
                className="size-9 shrink-0" onClick={() => setExpanded(!expanded)}>
                <ToggleIcon aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
        </div>
      </nav>
      {expanded && (
        <ResizeHandle side="left" label="Resize navigation" className="right-0" value={railWidth} min={RAIL.min} max={RAIL.max}
          onChange={setRailWidth} onReset={() => setRailWidth(RAIL.def)} />
      )}
    </motion.div>
  );
}

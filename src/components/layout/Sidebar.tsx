// Left sidebar: ⌘K search and the sessions of the selected project.
import { Search } from 'lucide-react';
import { PresenceContext } from 'motion/react';
import { SessionList, type ProjectPulls } from '@/components/session/SessionList';
import { Kbd } from '@/components/ui/button';
import { TruncatedText } from '@/components/ui/truncated-text';
import { effectiveShortcut, shortcutLabel, useShortcutBindings } from '@/lib/keyboardShortcuts';
import { LEFT } from '@/lib/layout';
import { navigateRows } from '@/lib/navigateRows';
import { useProjects } from '@/lib/queries';
import { useLayoutWidths } from '@/lib/useLayoutWidths';
import { useUiStore } from '@/stores/useUiStore';
import { PanelReveal } from './PanelReveal';
import { ResizeHandle } from './ResizeHandle';
import { SidebarLayout } from './SidebarLayout';
import { t } from '@/lib/i18n';

export function Sidebar({ pullRequestsByProject }: { pullRequestsByProject?: Record<string, ProjectPulls> }) {
  const paletteKey = effectiveShortcut('palette', useShortcutBindings());
  const { data: projects } = useProjects();
  const projectId = useUiStore((s) => s.projectId);
  const project = projects?.find(({ id }) => id === projectId);
  const open = useUiStore((s) => s.sidebarOpen);
  const { left: width, leftMax } = useLayoutWidths();
  const ui = useUiStore.getState;

  return (
    <PanelReveal width={open ? width : 0} side="left" splitter={
      <ResizeHandle
        side="left"
        className="right-0"
        label={t('Resize sidebar')}
        value={width}
        min={LEFT.min}
        max={leftMax}
        onChange={(px) => ui().setSidebarWidth(px)}
        onReset={() => ui().setSidebarWidth(LEFT.def)}
      />
    }>
      <SidebarLayout aria-label={t('Sidebar')} className="w-full gap-2 pt-2" onKeyDown={(event) => navigateRows(event, event.currentTarget, '[data-row]')}>
        <button
          type="button"
          onClick={() => ui().setCmdOpen(true)}
          aria-keyshortcuts={shortcutLabel(paletteKey, true)}
          className="flex h-8.5 items-center gap-2 shrink-0 rounded-full bg-surface pr-2 pl-3 text-left text-muted-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="size-4 shrink-0" />
          <TruncatedText className="flex-1 truncate text-xs">{t('Search conversations, commands…')}</TruncatedText>
          <Kbd>{shortcutLabel(paletteKey)}</Kbd>
        </button>
        {/* PanelReveal does not animate what it starts with, which would also hold for each row that comes later. */}
        <PresenceContext.Provider value={null}>
          {project && <SessionList key={project.id} project={project} pulls={pullRequestsByProject?.[project.id]} />}
        </PresenceContext.Provider>
      </SidebarLayout>
    </PanelReveal>
  );
}

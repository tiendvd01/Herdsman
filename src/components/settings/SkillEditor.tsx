// The file of a skill that the user edits, in a drawer over the list of skills.
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { FileEditor } from '@/components/files/FileEditor';
import { fileIcon, fileRow, selectedFileRow } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { useDrawerWidth } from '@/components/layout/useDrawerWidth';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { skillsView, usePanelStore } from '@/stores/usePanelStore';

export function SkillEditor({ projectId }: { projectId: string }) {
  const view = skillsView(projectId);
  const tab = usePanelStore((s) => s.panels[view]?.tabs[0]);
  const file = tab?.kind === 'file' ? tab : undefined;
  const skill = file?.skill;
  const opened = usePanelStore((s) => s.opened);
  const { area, width, covers, resizeHandle, expandButton } = useDrawerWidth('skill editor', !!file);
  const files = useQuery({ queryKey: ['skill-files', projectId, skill], queryFn: () => api.skillFiles(projectId, skill!), enabled: !!skill });
  const others = files.data?.map(({ path }) => path).filter((name) => name !== 'SKILL.md').sort() ?? [];

  // The user opened it to write in it.
  const loaded = !!file?.document;
  useEffect(() => {
    if (!loaded || opened?.view !== view) return;
    usePanelStore.setState({ opened: null });
    area.current!.querySelector<HTMLElement>('.cm-content')?.focus({ preventScroll: true });
  }, [opened, loaded, view]);

  // Its row has the focus again after the file is closed.
  const last = useRef(skill);
  useEffect(() => {
    if (skill) last.current = skill;
    else if (last.current && document.activeElement === document.body) {
      document.querySelector<HTMLElement>(`[data-skill="${CSS.escape(last.current)}"]`)?.focus({ preventScroll: true });
    }
  }, [skill]);

  if (!file || !skill) return null;
  return (
    <div ref={area} className="pointer-events-none absolute inset-0 z-10 overflow-clip">
      <section aria-label="Skill editor" style={{ width }}
        className={cn('pointer-events-auto absolute inset-y-0 right-0 grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] bg-background motion-safe:animate-[github-detail-enter_220ms_ease-out_both]',
          !covers && 'border-l-[1.5px] border-edge')}>
        {/* Over both columns and rows, as in the side panel. */}
        <div className="col-[1/3] row-[1/3] grid min-h-0 min-w-0 grid-cols-subgrid grid-rows-subgrid">
          <FileEditor key={file.id} view={view} file={file} folder={null} controls={<>
            {expandButton}
            <Button variant="muted" size="icon-sm" aria-label="Close skill editor" title="Close"
              onClick={() => usePanelStore.getState().close(view, file.id)}>
              <X aria-hidden="true" />
            </Button>
          </>} />
        </div>
        {others.length > 0 && (
          <nav aria-label="Files of the skill" className="col-start-2 row-start-2 flex w-48 min-w-0 flex-col gap-0.5 overflow-y-auto border-l border-border bg-sidebar p-2">
            {['SKILL.md', ...others].map((name) => {
              const current = file.path === `${skill}/${name}`;
              return (
                <Button key={name} variant="ghost" size="xs" title={name} aria-current={current || undefined}
                  className={cn(fileRow, 'w-full', current && selectedFileRow)}
                  onClick={() => usePanelStore.getState().openSkillFile(projectId, skill, name)}>
                  <img src={materialFileIcon(name.slice(name.lastIndexOf('/') + 1), false)} alt="" className={fileIcon} />
                  <span className="truncate">{name}</span>
                </Button>
              );
            })}
          </nav>
        )}
        {resizeHandle}
      </section>
    </div>
  );
}

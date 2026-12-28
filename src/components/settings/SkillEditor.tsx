// The file of a skill that the user edits, with the other files of the skill beside it.
import { useQuery } from '@tanstack/react-query';
import { fileIcon, fileRow, selectedFileRow } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { skillsView, usePanelStore } from '@/stores/usePanelStore';
import { FileDrawer } from './FileDrawer';
import { t } from '@/lib/i18n';

export function SkillEditor({ projectId }: { projectId: string }) {
  const view = skillsView(projectId);
  const tab = usePanelStore((s) => s.panels[view]?.tabs[0]);
  const file = tab?.kind === 'file' ? tab : undefined;
  const skill = file?.skill;
  const files = useQuery({ queryKey: ['skill-files', projectId, skill], queryFn: () => api.skillFiles(projectId, skill!), enabled: !!skill });
  const others = files.data?.map(({ path }) => path).filter((name) => name !== 'SKILL.md').sort() ?? [];

  return (
    <FileDrawer view={view} name={t('Skill editor')} row={skill && `[data-skill="${CSS.escape(skill)}"]`}>
      {skill && others.length > 0 && (
        <nav aria-label={t('Files of the skill')} className="col-start-2 row-start-2 flex w-48 min-w-0 flex-col gap-0.5 overflow-y-auto border-l border-border p-2">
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
    </FileDrawer>
  );
}

import { usePathLabel } from '@/lib/homePath';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { Pencil, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { api, errMsg, type ProjectSkillChange } from '@/lib/api';
import { cn } from '@/lib/utils';
import { skillsView, usePanelStore } from '@/stores/usePanelStore';
import { t, translated } from '@/lib/i18n';

export function ProjectSkillsSection({ projectId }: { projectId: string }) {
  const pathLabel = usePathLabel();
  const queryClient = useQueryClient();
  const queryKey = ['project-skills', projectId] as const;
  const catalog = useQuery({ queryKey, queryFn: () => api.projectSkillCatalog(projectId) });
  const [search, setSearch] = useState('');
  const [path, setPath] = useState('');
  const [pickerError, setPickerError] = useState('');
  const edited = usePanelStore((s) => {
    const file = s.panels[skillsView(projectId)]?.tabs[0];
    return file?.kind === 'file' ? file.skill : undefined;
  });
  const [remove, setRemove] = useState<{ sourceId: string; path: string; confirmed: string[]; names: string[] }>();
  const change = useMutation({
    mutationFn: (value: ProjectSkillChange) => api.projectSkillChange(projectId, value),
    onSuccess: (_, value) => {
      if (value.kind === 'add') setPath('');
    },
    onSettled: () => {
      // New sessions have other commands now. Their chat asks for them when it opens, or its menu.
      void queryClient.invalidateQueries({ queryKey: ['model-catalog', projectId], refetchType: 'none' });
      return queryClient.invalidateQueries({ queryKey });
    },
  });
  const term = search.trim().toLowerCase();
  const rows = catalog.data?.skills.filter((skill) =>
    skill.name.toLowerCase().includes(term) || skill.description.toLowerCase().includes(term),
  );
  const error = pickerError || (change.isError ? errMsg(change.error) : '');
  const chooseFolder = async () => {
    setPickerError('');
    try {
      const folder = await open({ directory: true, multiple: false });
      if (folder) setPath(folder);
    } catch (error) {
      setPickerError(errMsg(error));
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Input className="min-w-44 flex-1 rounded-full px-4" aria-label={t('Search skills')} placeholder={t('Search skills')} value={search} onChange={(event) => setSearch(event.target.value)} />
        <Button variant="outline" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
          <RefreshCw data-icon="inline-start" /> {t('Refresh')}
        </Button>
      </div>
      {catalog.isPending && <p role="status" className="py-8 text-center text-sm text-muted-foreground">{t('Loading skills…')}</p>}
      {catalog.isError && <Alert variant="destructive"><AlertDescription>{t('Could not load skills. {error}', { error: errMsg(catalog.error) })}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {catalog.data && (
        <>
          <p className="px-4 text-xs text-muted-foreground">{t('Enabled skills apply to new Claude threads in this project.')}</p>
          {rows?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{term ? t('No matching skills.') : t('No skills found. Add a folder containing skill directories.')}</p>}
          <ul className="divide-y divide-border overflow-clip rounded-2xl bg-card">
            {rows?.map((skill) => (
              <li key={JSON.stringify([skill.source_id, skill.directory])}
                className={cn('group relative flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3 hover:bg-accent', skill.path === edited && 'bg-selected hover:bg-selected')}>
                <div className="flex min-w-40 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {/* Its button takes the presses of the whole row. */}
                    <button type="button" data-drawer-trigger data-skill={skill.path} aria-label={t('Edit {name}', { name: skill.name })} aria-current={skill.path === edited || undefined}
                      className="min-w-0 break-words text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                      onClick={() => usePanelStore.getState().openSkillFile(projectId, skill.path)}>
                      {skill.name}
                    </button>
                    <Pencil aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" />
                  </span>
                  {skill.description && <span className="text-xs text-muted-foreground">{skill.description}</span>}
                  <span className="font-mono text-xs break-all text-muted-foreground">{pathLabel(skill.path)}</span>
                  {skill.reason && <span className="text-xs text-muted-foreground">{translated(skill.reason)}</span>}
                </div>
                {skill.native ? <Badge variant="outline">{skill.global ? t('Claude global') : t('Claude project')}</Badge> : (
                  <Switch
                    className="relative"
                    aria-label={t('Enable {name}', { name: skill.name })}
                    checked={skill.enabled}
                    disabled={change.isPending || (!!skill.reason && !skill.enabled)}
                    onCheckedChange={(enabled) => change.mutate({
                      kind: 'set', source_id: skill.source_id, directory: skill.directory, enabled,
                    })}
                  />
                )}
              </li>
            ))}
          </ul>
          <section className="flex flex-col gap-2 pt-3">
            <h3 className="px-4 text-sm font-semibold">{t('Skill sources')}</h3>
            <form className="flex flex-wrap gap-2" onSubmit={(event) => {
              event.preventDefault();
              setPickerError('');
              if (path.trim()) change.mutate({ kind: 'add', path });
            }}>
              <Input className="min-w-44 flex-1" aria-label={t('Skill folder path')} placeholder="/path/to/skills" value={path} onChange={(event) => setPath(event.target.value)} />
              <Button type="button" variant="outline" onClick={() => void chooseFolder()}>{t('Browse')}</Button>
              <Button type="submit" disabled={!path.trim() || change.isPending}>{t('Add folder')}</Button>
            </form>
            <div className="divide-y divide-border rounded-2xl bg-card">
              {catalog.data.sources.map((source) => (
                <div key={source.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 font-mono text-xs break-all text-muted-foreground">
                    {source.id === 'shared' && <span className="mr-2 font-sans font-semibold text-foreground">{t('Shared library')}</span>}
                    {pathLabel(source.path)} {!source.available && <Badge variant="outline">{t('Unavailable')}</Badge>}
                  </div>
                  {source.id !== 'shared' && <Button variant="outline" size="sm" disabled={change.isPending} onClick={() => {
                    const confirmed = catalog.data.enabled.filter((skill) => skill.source_id === source.id).map((skill) => skill.directory);
                    const names = confirmed.map((directory) => catalog.data.skills.find((skill) =>
                      skill.source_id === source.id && skill.directory === directory,
                    )?.name ?? directory);
                    setRemove({ sourceId: source.id, path: source.path, confirmed, names });
                  }}>{t('Remove')}</Button>}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
      <ConfirmDialog
        open={!!remove}
        onOpenChange={(open) => { if (!open) setRemove(undefined); }}
        title={t('Remove skill source?')}
        description={remove?.names.length ? t('This turns off these skills for future threads: {names}.', { names: remove.names.join(', ') }) : pathLabel(remove?.path ?? '')}
        confirmLabel={t('Remove source')}
        destructive
        onConfirm={() => {
          if (!remove) return;
          change.mutate({ kind: 'remove', source_id: remove.sourceId, confirmed: remove.confirmed });
          setRemove(undefined);
        }}
      />
    </div>
  );
}

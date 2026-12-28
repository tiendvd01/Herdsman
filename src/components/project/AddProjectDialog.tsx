import { useEffect, useState } from 'react';
import { homeDir, isAbsolute, sep } from '@tauri-apps/api/path';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Dialog, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import type { Project } from '@/lib/types';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { t } from '@/lib/i18n';

const baseName = (p: string) => {
  const trimmed = p.trim().replace(/[/\\]+$/, '');
  const name = trimmed.split(/[/\\]/).pop() ?? '';
  return trimmed === '~' || name === '.' || name === '..' ? '' : name;
};

async function resolveFolderPath(path: string) {
  if (await isAbsolute(path)) return path;
  const home = await homeDir();
  if (path === '~') return home;
  const separator = sep();
  const relative = path.startsWith('~/') || path.startsWith(`~${separator}`) ? path.slice(2) : path;
  return home + separator + relative;
}

export function AddProjectDialog({ open, onOpenChange, onAdded }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdded: (projectId: string) => void;
}) {
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: qk.removedProjects, queryFn: api.removedProjects, enabled: open });
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPath('');
    setName('');
    setNameTouched(false);
    setErr(null);
  }, [open]);

  function changePath(p: string) {
    setPath(p);
    if (!nameTouched) setName(baseName(p));
  }

  async function choose() {
    const dir = await openDialog({ directory: true, multiple: false, title: t('Choose project folder') });
    if (typeof dir === 'string') changePath(dir);
  }

  async function add(save: () => Promise<Project>) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      // The project must be in the list before it is selected.
      const p = await save().finally(() => qc.invalidateQueries({ queryKey: qk.projects }));
      onAdded(p.id);
      toast(t('Added project {name}', { name: p.name }));
      onOpenChange(false);
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(440px,calc(100%-32px))]">
        <DialogHeader title={t('Projects')} description={t('Reopen a closed project or add a folder from this machine.')} />
        <section aria-labelledby="saved-projects" className="flex flex-col gap-2">
          <h3 id="saved-projects" className="text-sm font-medium">{t('Closed projects')}</h3>
          {saved.isPending && <p role="status" className="text-sm text-muted-foreground">{t('Loading projects…')}</p>}
          {saved.isError && (
            <div className="flex items-center gap-2">
              <p role="alert" className="text-sm">{t('Could not load closed projects.')}</p>
              <Button size="sm" variant="outline" onClick={() => saved.refetch()}>{t('Retry')}</Button>
            </div>
          )}
          {saved.isSuccess && saved.data.length === 0 && <p className="text-sm text-muted-foreground">{t('No closed projects.')}</p>}
          {saved.data && saved.data.length > 0 && (
            <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-xl bg-surface">
              {saved.data.map((project) => (
                <li key={project.id} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={project.name}>{project.name}</p>
                    <p className="truncate text-xs text-muted-foreground" title={project.path}>{project.path}</p>
                    {project.missing && <p className="text-xs text-muted-foreground">{t('Folder missing')}</p>}
                  </div>
                  <Button size="sm" variant="outline" aria-label={t('Reopen {name}', { name: project.name })}
                    disabled={busy} onClick={() => void add(() => api.projectRestore(project.id))}>
                    {t('Reopen')}
                  </Button>
                  <Button size="sm" variant="outline" aria-label={t('Delete {name}', { name: project.name })}
                    disabled={busy} onClick={() => setDeleting(project)}>
                    {t('Delete')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!path.trim()) return;
          void add(async () => {
            const project = await api.projectAdd(await resolveFolderPath(path.trim()));
            const display = name.trim();
            return display && display !== project.name ? api.projectRename(project.id, display) : project;
          });
        }} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-path">{t('Folder path')}</Label>
            <div className="flex gap-2">
              <Input id="project-path" className="font-mono text-xs" value={path} onChange={(e) => changePath(e.target.value)} placeholder="~/work/my-project" autoFocus />
              <Button variant="outline" onClick={choose}>
                {t('Choose…')}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="project-name">{t('Display name')}</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              placeholder={t('Defaults to the folder name')}
            />
          </div>
          {err ? <Alert variant="destructive"><AlertDescription className="wrap-anywhere">{err}</AlertDescription></Alert> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy || !path.trim()}>
              {busy ? t('Adding…') : t('Add project')}
            </Button>
          </DialogFooter>
        </form>
        {deleting && <DeleteProjectDialog project={deleting} open permanent onOpenChange={() => setDeleting(null)} />}
      </DialogContent>
    </Dialog>
  );
}

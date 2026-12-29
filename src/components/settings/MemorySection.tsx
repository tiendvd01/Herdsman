// What the agents remember about a project, or about all of them: the files with instructions, and the notes of Claude.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { field, Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { api, errMsg, type Memory } from '@/lib/api';
import { usePathLabel } from '@/lib/homePath';
import { cn } from '@/lib/utils';
import { memoryView, usePanelStore } from '@/stores/usePanelStore';
import { FileDrawer } from './FileDrawer';
import { t } from '@/lib/i18n';

/** Without a project it shows the memory that all projects share. */
export function MemorySection({ projectId }: { projectId?: string }) {
  const pathLabel = usePathLabel();
  const queryClient = useQueryClient();
  const memories = useQuery({ queryKey: ['memory', projectId ?? null], queryFn: () => api.memoryList(projectId) });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['memory'] });
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Memory>();
  const view = memoryView(projectId);
  const edited = usePanelStore((s) => {
    const file = s.panels[view]?.tabs[0];
    return file?.kind === 'file' ? file.path : undefined;
  });
  const remove = useMutation({
    mutationFn: ({ path }: Memory) => api.memoryDelete(projectId, path),
    onSuccess: (_, { path }) => { if (path === edited) usePanelStore.getState().release(view); },
    onError: (error) => toast(errMsg(error), 'error'),
    onSettled: () => {
      setDeleting(undefined);
      return refresh();
    },
  });
  const term = search.trim().toLowerCase();
  const found = memories.data?.filter(({ name, description }) => `${name}\n${description}`.toLowerCase().includes(term));
  const groups = [
    { title: t('Instructions'), auto: false, about: projectId
      ? t('Read at the start of each thread in this project. Codex reads only AGENTS.md.')
      : t('Read at the start of each thread in every project. Codex reads only its own AGENTS.md.') },
    { title: t('Auto memory'), auto: true, about: t('What Claude noted about this project. It opens a note when it needs it.') },
  ].map((group) => ({ ...group, rows: found?.filter(({ auto }) => auto === group.auto) ?? [] })).filter(({ rows }) => rows.length > 0);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-4">
        <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Input className="min-w-44 flex-1 rounded-full px-4" aria-label={t('Search memory')} placeholder={t('Search memory')} value={search} onChange={(event) => setSearch(event.target.value)} />
            <Button variant="outline" disabled={memories.isFetching} onClick={() => void memories.refetch()}>
              <RefreshCw data-icon="inline-start" /> {t('Refresh')}
            </Button>
            <Button onClick={() => setAdding(true)}><Plus data-icon="inline-start" /> {t('Add memory')}</Button>
          </div>
          {memories.isPending && <p role="status" className="py-8 text-center text-sm text-muted-foreground">{t('Loading memory…')}</p>}
          {memories.isError && <Alert variant="destructive"><AlertDescription>{t('Could not load the memory. {error}', { error: errMsg(memories.error) })}</AlertDescription></Alert>}
          {found?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{term ? t('No matching memory.') : t('Nothing remembered yet.')}</p>}
          {groups.map(({ title, about, rows }) => (
            <section key={title} aria-label={title} className="flex flex-col gap-2">
              <div className="px-4">
                <h2 className="text-sm font-semibold">{title}</h2>
                <p className="text-xs text-muted-foreground">{about}</p>
              </div>
              <ul className="divide-y divide-border overflow-clip rounded-2xl bg-card">
                {rows.map((memory) => (
                  <li key={memory.path}
                    className={cn('group relative flex items-start justify-between gap-4 px-4 py-3 hover:bg-accent', memory.path === edited && 'bg-selected hover:bg-selected')}>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        {/* Its button takes the presses of the whole row. */}
                        <button type="button" data-drawer-trigger data-memory={memory.path} aria-label={t('Edit {name}', { name: memory.name })} aria-current={memory.path === edited || undefined}
                          className="min-w-0 break-words text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                          onClick={() => usePanelStore.getState().openMemory(projectId, memory.path)}>
                          {memory.name}
                        </button>
                        <Pencil aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" />
                      </span>
                      {memory.description && <span className="line-clamp-2 text-xs wrap-anywhere text-muted-foreground">{memory.description}</span>}
                      <span className="font-mono text-xs break-all text-muted-foreground">{pathLabel(memory.path)}</span>
                    </div>
                    <Tooltip content={t('Delete')}>
                      <Button variant="ghost" size="icon-sm" className="relative" aria-label={t('Delete {name}', { name: memory.name })} onClick={() => setDeleting(memory)}>
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <FileDrawer view={view} name={t('Memory editor')} row={edited && `[data-memory="${CSS.escape(edited)}"]`} />
      <Dialog open={adding} onOpenChange={setAdding}>
        {adding && <AddMemory projectId={projectId} onAdded={() => { setAdding(false); void refresh(); }} />}
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => { if (!open) setDeleting(undefined); }}
        title={t('Delete {name}?', { name: deleting?.name ?? '' })}
        description={t('This moves {pathLabel} to the Trash. New threads no longer know what is in it.', { pathLabel: pathLabel(deleting?.path ?? '') })}
        confirmLabel={t('Delete')}
        destructive
        busy={remove.isPending}
        onConfirm={() => { if (deleting) remove.mutate(deleting); }}
      />
    </div>
  );
}

function AddMemory({ projectId, onAdded }: { projectId?: string; onAdded: () => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const add = useMutation({ mutationFn: () => api.memoryAdd(projectId, title, text), onSuccess: onAdded });
  return (
    <DialogContent className="max-w-lg" onInteractOutside={(event) => { if (title.trim() || text.trim()) event.preventDefault(); }}>
      <DialogHeader title={projectId ? t('Add memory') : t('Add global memory')}
        description={projectId ? t('Claude keeps it with its notes about this project, and opens it when the title fits the task.') : t('Claude reads it at the start of each new thread in every project.')} />
      <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); add.mutate(); }}>
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-memory-title">{t('Title')}</Label>
          <Input id="new-memory-title" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('Run only the related tests')} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="new-memory-text">{t('What to remember')}</Label>
          <textarea id="new-memory-text" rows={6} value={text} onChange={(event) => setText(event.target.value)}
            placeholder={t('Name the test files. Run the full suite only when I ask.')} className={cn(field, 'py-2 text-sm')} />
        </div>
        {add.isError && <Alert variant="destructive"><AlertDescription>{errMsg(add.error)}</AlertDescription></Alert>}
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">{t('Cancel')}</Button></DialogClose>
          <Button type="submit" disabled={!title.trim() || !text.trim() || add.isPending}>{add.isPending ? t('Adding…') : t('Add memory')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

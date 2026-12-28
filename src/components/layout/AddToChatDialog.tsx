import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, MessageSquarePlus, Plus, type LucideIcon } from 'lucide-react';
import { appendComposerDraft } from '@/components/composer/Composer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { field, Input, Label } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { openSession, reopenSavedProject, showNewSession } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useGitHubProjects, useSavedProjects, useSessionList } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTitle } from '@/lib/sessions';
import type { Project, Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';
import { t } from '@/lib/i18n';

type Link = () => string | Promise<string>;
/** The search also finds an option by `also`, which shows only as its tooltip. */
type Option = { key: string; label: string; note?: string; also?: string; Icon?: LucideIcon };

/** Opens, in the middle of the screen, the selects of a project and of one of its sessions or a new session to put only the link in. With `label`, an icon button of that name. `quiet` when it is not the main action. */
export function AddToChatDialog({ repository, link, label, quiet }: { repository: string; link: Link; label?: string; quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = (
    <DialogTrigger asChild>
      {label ? (
        <Button variant="muted" size="icon-sm" aria-label={label}><MessageSquarePlus aria-hidden="true" /></Button>
      ) : (
        <Button size={quiet ? 'xs' : 'sm'} variant={quiet ? 'outline' : 'default'}><MessageSquarePlus aria-hidden="true" data-icon="inline-start" />{t('Add to chat')}</Button>
      )}
    </DialogTrigger>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {label ? <Tooltip content={t('Add to chat')}>{trigger}</Tooltip> : trigger}
      <DialogContent>
        <DialogHeader title={t('Add to chat')} description={t('The link goes to the end of the message box of the chat you pick. Nothing is sent.')} />
        <ChatForm repository={repository} link={link} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** A select of every saved project, those of the repository first, and one of the sessions of the chosen project. */
function ChatForm({ repository, link, close }: { repository: string; link: Link; close: () => void }) {
  const qc = useQueryClient();
  const projects = useSavedProjects();
  const repositories = useGitHubProjects().data;
  const sessions = useSessionList().data ?? [];
  const [chosenProject, setChosenProject] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const ofRepository = (projectId: string) => !!repositories?.some((project) => project.id === projectId && project.repository.toLowerCase() === repository.toLowerCase());

  async function add(project: Project, session?: Session) {
    try {
      const text = await link();
      if (session) await openSession(qc, session);
      else {
        if (project.closed) await reopenSavedProject(qc, project.id);
        showNewSession(project.id);
      }
      const chat = session?.id ?? newSessionChats(useUiStore.getState(), project.id).current;
      appendComposerDraft(chat, text);
      requestAnimationFrame(() => document.getElementById(`composer-${chat}`)?.focus());
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  const sorted = [...projects.data ?? []].sort((a, b) =>
    Number(ofRepository(b.id)) - Number(ofRepository(a.id)) || Number(!!a.closed) - Number(!!b.closed));
  const project = sorted.find((item) => item.id === chosenProject) ?? sorted[0];

  if (projects.isPending) return <p role="status" className="text-sm text-muted-foreground">{t('Loading projects…')}</p>;
  if (projects.isError && !project) return <p role="alert" className="text-sm text-destructive">{t('Could not load projects.')}</p>;
  if (!project) return <p className="text-sm text-muted-foreground">{t('Add a project to add this to its chat.')}</p>;

  const ofProject = sessionGroups(sessions.filter(({ project_id }) => project_id === project.id)).map(({ session }) => session);
  return (
    <>
      <div className="flex flex-col gap-2">
        <SearchSelect label={t('Project')} listLabel={t('Projects')} noun={t('project')} chosen={project.id} onPick={setChosenProject}
          options={sorted.map(({ id, name, path, closed }) => ({ key: id, label: name, note: closed ? t('Closed') : undefined, also: path }))} />
        {/* Until the user picks, and after a session of another project: a new session. */}
        <SearchSelect label={t('Chat')} listLabel={t('Chats')} noun={t('thread')} chosen={chosen} onPick={setChosen}
          options={[
            { key: 'new', label: t('New thread'), Icon: Plus },
            ...ofProject.map((session) => ({ key: session.id, label: sessionTitle(session), note: sessionPlace(session) })),
          ]} />
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>{t('Cancel')}</Button>
        <Button onClick={() => { close(); void add(project, ofProject.find(({ id }) => id === chosen)); }}>{t('Add to chat')}</Button>
      </DialogFooter>
    </>
  );
}

/** A select whose list has a search. It shows the first option while none is chosen. */
function SearchSelect({ label, listLabel, noun, options, chosen, onPick }: {
  label: string;
  listLabel: string;
  noun: string;
  options: Option[];
  chosen?: string;
  onPick: (key: string) => void;
}) {
  const id = useId();
  const [listOpen, setListOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const query = search.trim().toLowerCase();
  const shown = options.filter(({ label, note, also }) => [label, note, also].some((text) => text?.toLowerCase().includes(query)));
  const choice = options.find(({ key }) => key === chosen) ?? options[0];
  const optionId = ({ key }: Option) => `${id}-${key}`;
  const activeId = shown[active] && optionId(shown[active]);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function openList(open: boolean) {
    setListOpen(open);
    setSearch('');
    setActive(0);
  }

  function pick({ key }: Option) {
    onPick(key);
    openList(false);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, Math.min(shown.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))));
    } else if (event.key === 'Enter' && shown[active]) {
      event.preventDefault();
      pick(shown[active]);
    }
  }

  return (
    <>
      <Label id={`${id}-label`} htmlFor={`${id}-select`}>{label}</Label>
      <Popover open={listOpen} onOpenChange={openList}>
        <PopoverTrigger asChild>
          <button id={`${id}-select`} type="button" aria-labelledby={`${id}-label ${id}-select`}
            className={cn(field, 'flex h-9 items-center gap-2 text-left text-sm hover:bg-secondary')}>
            {choice.Icon && <choice.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 truncate">{choice.label}</span>
            {choice.note && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{choice.note}</span>}
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-(--popup-anchor-width) flex-col gap-2 p-2">
          <Input role="combobox" aria-label={t('Search {noun}s', { noun })} aria-autocomplete="list" aria-expanded={shown.length > 0}
            aria-controls={shown.length > 0 ? id : undefined} aria-activedescendant={activeId} autoComplete="off" autoFocus
            placeholder={t('Search {noun}s…', { noun })} value={search}
            onChange={(event) => { setSearch(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
          {shown.length > 0 ? (
            <div id={id} role="listbox" aria-label={listLabel} className="flex max-h-80 flex-col overflow-y-auto overscroll-contain">
              {shown.map((item) => (
                <div key={item.key} id={optionId(item)} role="option" aria-selected={item === shown[active]} title={item.also}
                  onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-accent aria-selected:bg-selected">
                  {item.Icon && <item.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.note && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{item.note}</span>}
                </div>
              ))}
            </div>
          ) : <p role="status" className="px-2 py-1 text-sm text-muted-foreground">{t('No {noun} matches.', { noun })}</p>}
        </PopoverContent>
      </Popover>
    </>
  );
}

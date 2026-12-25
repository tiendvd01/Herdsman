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
import { openSession, showNewSession } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useGitHubProjects, useProjects, useSessionList } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { cn } from '@/lib/utils';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';

type Link = () => string | Promise<string>;
type Choice = { key: string; project: string; label: string; note?: string; Icon?: LucideIcon; add: () => Promise<void> };

/** Opens, in the middle of the screen, a select of the sessions and new sessions to put only the link in. With `label`, an icon button of that name. */
export function AddToChatDialog({ repository, link, label }: { repository: string; link: Link; label?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = (
    <DialogTrigger asChild>
      {label ? (
        <Button variant="muted" size="icon-sm" aria-label={label}><MessageSquarePlus aria-hidden="true" /></Button>
      ) : (
        <Button size="sm"><MessageSquarePlus aria-hidden="true" data-icon="inline-start" />Add to chat</Button>
      )}
    </DialogTrigger>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {label ? <Tooltip content="Add to chat">{trigger}</Tooltip> : trigger}
      <DialogContent>
        <DialogHeader title="Add to chat" description="The link goes to the end of the message box of the chat you pick. Nothing is sent." />
        <ChatForm repository={repository} link={link} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

/** A select with a search of the sessions and new sessions of the open projects, those of the repository first. */
function ChatForm({ repository, link, close }: { repository: string; link: Link; close: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const projects = useProjects();
  const repositories = useGitHubProjects().data;
  const sessions = useSessionList().data ?? [];
  const [chosen, setChosen] = useState<string>();
  const [listOpen, setListOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const ofRepository = (projectId: string) => !!repositories?.some((project) => project.id === projectId && project.repository.toLowerCase() === repository.toLowerCase());

  async function add(projectId: string, session?: Session) {
    try {
      const text = await link();
      if (session) await openSession(qc, session);
      else showNewSession(projectId);
      const chat = session?.id ?? newSessionChats(useUiStore.getState(), projectId).current;
      appendComposerDraft(chat, text);
      requestAnimationFrame(() => document.getElementById(`composer-${chat}`)?.focus());
    } catch (error) {
      toast(errMsg(error), 'error');
    }
  }

  const all = [...projects.data ?? []].sort((a, b) => Number(ofRepository(b.id)) - Number(ofRepository(a.id))).map((project) => {
    const choices: Choice[] = [
      { key: `new-${project.id}`, project: project.name, label: 'New session', Icon: Plus, add: () => add(project.id) },
      ...sessionGroups(sessions.filter(({ project_id }) => project_id === project.id)).map(({ session }) => (
        { key: session.id, project: project.name, label: sessionTitle(session), note: sessionPlace(session), add: () => add(project.id, session) })),
    ];
    return { project, choices };
  });
  const query = search.trim().toLowerCase();
  const groups = all.map(({ project, choices }) => ({
    project,
    choices: choices.filter(({ label, note }) => [project.name, label, note].some((text) => text?.toLowerCase().includes(query))),
  })).filter(({ choices }) => choices.length > 0);
  const shown = groups.flatMap(({ choices }) => choices);
  // Until the user picks: a new session, in a project of the repository when one is open.
  const choice = all.flatMap(({ choices }) => choices).find(({ key }) => key === chosen) ?? all[0]?.choices[0];
  const optionId = ({ key }: Choice) => `${id}-${key}`;
  const activeId = shown[active] && optionId(shown[active]);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function openList(open: boolean) {
    setListOpen(open);
    setSearch('');
    setActive(0);
  }

  function pick({ key }: Choice) {
    setChosen(key);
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

  if (projects.isPending) return <p role="status" className="text-sm text-muted-foreground">Loading sessions…</p>;
  if (!choice) return <p className="text-sm text-muted-foreground">Open a project to add this to its chat.</p>;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label id={`${id}-label`} htmlFor={`${id}-chat`}>Chat</Label>
        <Popover open={listOpen} onOpenChange={openList}>
          <PopoverTrigger asChild>
            <button id={`${id}-chat`} type="button" aria-labelledby={`${id}-label ${id}-chat`}
              className={cn(field, 'flex h-9 items-center gap-2 bg-surface text-left text-sm hover:bg-accent')}>
              {choice.Icon && <choice.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{choice.project}</span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="flex w-(--popup-anchor-width) flex-col gap-2 p-2">
            <Input role="combobox" aria-label="Search sessions" aria-autocomplete="list" aria-expanded={shown.length > 0}
              aria-controls={shown.length > 0 ? id : undefined} aria-activedescendant={activeId} autoComplete="off" autoFocus
              placeholder="Search sessions or projects…" value={search}
              onChange={(event) => { setSearch(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
            {shown.length > 0 ? (
              <div id={id} role="listbox" aria-label="Chats" className="flex max-h-80 flex-col gap-2 overflow-y-auto overscroll-contain">
                {groups.map(({ project, choices }) => (
                  <div key={project.id} role="group" aria-label={project.name} className="flex flex-col">
                    <span aria-hidden="true" className="px-2 py-1 text-xs font-semibold text-muted-foreground">{project.name}</span>
                    {choices.map((item) => (
                      <div key={item.key} id={optionId(item)} role="option" aria-selected={item === shown[active]}
                        onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}
                        className="flex cursor-pointer items-center gap-2 rounded-sm border-[1.5px] border-transparent px-2 py-1 text-sm hover:bg-accent aria-selected:border-edge aria-selected:bg-selected">
                        {item.Icon && <item.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.note && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">{item.note}</span>}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : <p role="status" className="px-2 py-1 text-sm text-muted-foreground">No session or project matches.</p>}
          </PopoverContent>
        </Popover>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button onClick={() => { close(); void choice.add(); }}>Add to chat</Button>
      </DialogFooter>
    </>
  );
}

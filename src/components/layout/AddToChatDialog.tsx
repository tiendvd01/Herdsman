import { useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, Plus } from 'lucide-react';
import { appendComposerDraft } from '@/components/composer/Composer';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTrigger } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { openSession, showNewSession } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useGitHubProjects, useProjects, useSessionList } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';

type Link = () => string | Promise<string>;

/** Opens, in the middle of the screen, the sessions and new sessions to put only the link in. With `label`, an icon button of that name. */
export function AddToChatDialog({ repository, link, label }: { repository: string; link: Link; label?: string }) {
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
    <Dialog>
      {label ? <Tooltip content="Add to chat">{trigger}</Tooltip> : trigger}
      <DialogContent>
        <DialogHeader title="Add to chat" description="The link goes to the end of the message box of the chat you pick. Nothing is sent." />
        <ChatChoices repository={repository} link={link} />
      </DialogContent>
    </Dialog>
  );
}

/** The sessions of the open projects, those of the repository first. */
function ChatChoices({ repository, link }: { repository: string; link: Link }) {
  const qc = useQueryClient();
  const projects = useProjects();
  const repositories = useGitHubProjects().data;
  const sessions = useSessionList().data ?? [];
  const ofRepository = (id: string) => !!repositories?.some((project) => project.id === id && project.repository.toLowerCase() === repository.toLowerCase());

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

  if (projects.isPending) return <p role="status" className="text-sm text-muted-foreground">Loading sessions…</p>;
  if (!projects.data?.length) return <p className="text-sm text-muted-foreground">Open a project to add this to its chat.</p>;
  return [...projects.data].sort((a, b) => Number(ofRepository(b.id)) - Number(ofRepository(a.id))).map((project) => (
    <div key={project.id} role="group" aria-label={project.name} className="flex flex-col">
      <span aria-hidden="true" className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{project.name}</span>
      <DialogClose asChild>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => void add(project.id)}>
          <Plus aria-hidden="true" />New session
        </Button>
      </DialogClose>
      {sessionGroups(sessions.filter(({ project_id }) => project_id === project.id)).map(({ session }) => (
        <DialogClose key={session.id} asChild>
          <Button variant="ghost" size="sm" className="justify-start" onClick={() => void add(project.id, session)}>
            <span className="min-w-0 flex-1 truncate text-left">{sessionTitle(session)}</span>
            <span className="max-w-40 shrink-0 truncate font-normal text-muted-foreground">{sessionPlace(session)}</span>
          </Button>
        </DialogClose>
      ))}
    </div>
  ));
}

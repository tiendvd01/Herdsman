import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, MessageSquarePlus, Plus } from 'lucide-react';
import { appendComposerDraft } from '@/components/composer/Composer';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/toast';
import { Tooltip } from '@/components/ui/tooltip';
import { openSession, showNewSession } from '@/lib/actions';
import { errMsg } from '@/lib/api';
import { useGitHubProjects, useProjects, useSessionList } from '@/lib/queries';
import { sessionGroups, sessionPlace, sessionTitle } from '@/lib/sessions';
import type { Session } from '@/lib/types';
import { newSessionChats, useUiStore } from '@/stores/useUiStore';

type Link = () => string | Promise<string>;

/** Puts only the link at the end of the message box of a session or a new session that the user picks. With `label`, an icon button of that name. */
export function AddToChatMenu({ repository, link, label }: { repository: string; link: Link; label?: string }) {
  const trigger = (
    <DropdownMenuTrigger asChild>
      {label ? (
        <Button variant="muted" size="icon-sm" aria-label={label}><MessageSquarePlus aria-hidden="true" /></Button>
      ) : (
        <Button size="sm">
          <MessageSquarePlus aria-hidden="true" data-icon="inline-start" />Add to chat<ChevronDown aria-hidden="true" data-icon="inline-end" />
        </Button>
      )}
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu>
      {label ? <Tooltip content="Add to chat">{trigger}</Tooltip> : trigger}
      <DropdownMenuContent>
        <ChatChoices repository={repository} link={link} />
      </DropdownMenuContent>
    </DropdownMenu>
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

  if (projects.isPending) return <DropdownMenuItem disabled>Loading sessions…</DropdownMenuItem>;
  if (!projects.data?.length) return <DropdownMenuItem disabled>Open a project to add this to its chat.</DropdownMenuItem>;
  return [...projects.data].sort((a, b) => Number(ofRepository(b.id)) - Number(ofRepository(a.id))).map((project) => (
    <DropdownMenuGroup key={project.id} aria-label={project.name}>
      <DropdownMenuLabel>{project.name}</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => void add(project.id)}><Plus aria-hidden="true" />New session</DropdownMenuItem>
      {sessionGroups(sessions.filter(({ project_id }) => project_id === project.id)).map(({ session }) => (
        <DropdownMenuItem key={session.id} onSelect={() => void add(project.id, session)}>
          <span className="min-w-0 flex-1 truncate">{sessionTitle(session)}</span>
          <span className="max-w-40 shrink-0 truncate text-muted-foreground">{sessionPlace(session)}</span>
        </DropdownMenuItem>
      ))}
    </DropdownMenuGroup>
  ));
}

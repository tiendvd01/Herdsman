// The card "Thread details": what belongs to the session on view, or to the project folder while a new session chat is.
import { useNewSessionChats, useView } from '@/lib/sessions';
import { cn } from '@/lib/utils';
import { chatProvider, findProvider, useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';
import { DetailsActions } from './details/DetailsActions';
import { DetailsAgents } from './details/DetailsAgents';
import { DetailsGit } from './details/DetailsGit';
import { DetailsPlan } from './details/DetailsPlan';
import { DetailsTerminals } from './details/DetailsTerminals';
import { DetailsUsage } from './details/DetailsUsage';

export function SessionDetails({ className }: { className?: string }) {
  const { project, session, folder } = useView();
  const { current } = useNewSessionChats(project?.id ?? '');
  const chosen = useUiStore((s) => s.newSessions[current]?.provider ?? '');
  const providers = useProviderStore((s) => s.providers);
  if (!project || !folder) return null;
  const provider = session ? findProvider(providers, session.provider_id, session.engine) : chatProvider(providers, chosen);
  const place = (session ? session.folder_missing : project.missing) ? null : folder;
  return (
    <aside data-slot="session-details" aria-label="Thread details"
      className={cn('w-78 divide-y divide-border overflow-y-auto overscroll-contain rounded-lg border-[1.5px] border-edge bg-sidebar', className)}>
      {/* The first two hardly change their height, so what the user presses there stays in its place. */}
      <DetailsActions key={`actions:${project.id}`} projectId={project.id} folder={place} />
      {place && <DetailsGit key={`git:${place.path}`} folder={place} />}
      {session && <DetailsPlan key={`plan:${session.id}`} sessionId={session.id} />}
      {session && <DetailsAgents key={`agents:${session.id}`} session={session} />}
      {place && <DetailsTerminals key={`terminals:${place.path}`} projectId={project.id} folder={place} />}
      <DetailsUsage provider={provider} />
    </aside>
  );
}

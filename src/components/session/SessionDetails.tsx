// The "Thread details": what belongs to the session on view, or to the project folder while a new session chat is.
import { useNewSessionChats, useView } from '@/lib/sessions';
import { chatProvider, findProvider, useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';
import { DetailsActions } from './details/DetailsActions';
import { DetailsAgents } from './details/DetailsAgents';
import { DetailsGit } from './details/DetailsGit';
import { DetailsPlan } from './details/DetailsPlan';
import { DetailsTerminals } from './details/DetailsTerminals';
import { DetailsUsage } from './details/DetailsUsage';
import { t } from '@/lib/i18n';

/** Its frame is the glass and the scroll box: the column of the pane, or the popover. */
export function SessionDetails() {
  const { project, session, folder } = useView();
  const { current } = useNewSessionChats(project?.id ?? '');
  const chosen = useUiStore((s) => s.newSessions[current]?.provider ?? '');
  const last = useUiStore((s) => s.lastProviders[project?.id ?? '']);
  const providers = useProviderStore((s) => s.providers);
  if (!project || !folder) return null;
  const provider = session ? findProvider(providers, session.provider_id, session.engine) : chatProvider(providers, chosen, last);
  const place = (session ? session.folder_missing : project.missing) ? null : folder;
  return (
    <aside data-slot="session-details" aria-label={t('Thread details')}
      className="w-78 px-1 pt-1 pb-2">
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

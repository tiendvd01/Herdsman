import { usePathLabel } from '@/lib/homePath';
import { useEffect, useMemo, useState } from 'react';
import { useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { History, RefreshCw, Search } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EarTag } from '@/components/ui/ear-tag';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { TruncatedText } from '@/components/ui/truncated-text';
import { toast } from '@/components/ui/toast';
import { openSession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import { sessionPlace, sessionTime } from '@/lib/sessions';
import type { ClaudeHit, CodexHistoryEntry, Engine, Provider, StoredHistoryEntry } from '@/lib/types';
import { cn, timeAgo } from '@/lib/utils';
import { ENGINE_LABEL, findProvider, isOn, useProviderStore } from '@/stores/useProviderStore';
import { useUiStore } from '@/stores/useUiStore';

function codexHistoryTitle(entry: CodexHistoryEntry) {
  return entry.name.trim() || entry.preview.trim() || `Codex session ${entry.id.slice(0, 8)}`;
}

type CodexHit = CodexHistoryEntry & { provider_id: string };
type HistoryRow = { stored?: StoredHistoryEntry; claude?: ClaudeHit; codex?: CodexHit; time: number };
const noStored: StoredHistoryEntry[] = [];
const noClaude: ClaudeHit[] = [];
const ENGINE_NAME: Record<Engine, string> = { claude: 'Claude Code', codex: 'Codex', echo: 'Echo' };

/** A provider from the start is known by its CLI here, unless the user renamed it. */
const historyName = ({ id, engine, name }: Provider) => id === engine && name === ENGINE_LABEL[engine] ? ENGINE_NAME[engine] : name;

/** Outside of the component, so that the rows are only made again for new results. */
const joinCodex = (results: UseQueryResult<CodexHit[]>[]) => ({
  data: results.flatMap(({ data }) => data ?? []),
  errors: results.map(({ error }) => error),
  isPending: results.some(({ isPending }) => isPending),
  isFetching: results.some(({ isFetching }) => isFetching),
});

function rowEngine({ stored, codex }: HistoryRow): Engine {
  return stored?.session.engine ?? (codex ? 'codex' : 'claude');
}

function preferStored(previous: StoredHistoryEntry | undefined, entry: StoredHistoryEntry) {
  if (!previous) return entry;
  if (previous.session.listed !== entry.session.listed) return previous.session.listed ? previous : entry;
  return previous.session.updated_at >= entry.session.updated_at ? previous : entry;
}

// A transcript changes on every write, closing included: keep an unfinished session at its start unless the transcript predates it (a CLI import).
const linkedTime = (stored: StoredHistoryEntry | undefined, transcriptTime: number) =>
  stored?.session.completed_at ?? Math.min(transcriptTime, stored?.session.created_at ?? Infinity);

function historyRows(stored: StoredHistoryEntry[], claude: ClaudeHit[], codex: CodexHit[], matches: StoredHistoryEntry[], query: string) {
  const byId = new Map(stored.map((entry) => [entry.session.id, entry]));
  const byCodexId = new Map<string, StoredHistoryEntry>();
  const rows = new Map<string, HistoryRow>();
  const storedKey = ({ session }: StoredHistoryEntry) =>
    session.engine !== 'echo' && session.engine_session_id ? `${session.engine}:${session.engine_session_id}` : session.id;
  for (const entry of stored) {
    // The conversations of the providers that a session left lead to the same row.
    for (const { engine, engine_session_id: id } of [entry.session, ...entry.session.earlier_threads]) {
      if (engine === 'codex' && id) byCodexId.set(id, preferStored(byCodexId.get(id), entry));
    }
  }
  for (const entry of matches) {
    const key = storedKey(entry);
    const preferred = preferStored(rows.get(key)?.stored, entry);
    // Not updated_at: every status change, closing included, bumps it.
    rows.set(key, { stored: preferred, time: sessionTime(preferred.session) });
  }
  for (const hit of claude) {
    const owner = hit.session_id ? byId.get(hit.session_id) : undefined;
    const key = owner ? storedKey(owner) : `claude:${hit.claude_session_id}`;
    const previous = rows.get(key);
    if (previous?.claude) continue;
    const entry = owner ?? previous?.stored;
    const stored = entry && { ...entry, snippet: previous?.stored?.snippet ?? entry.snippet };
    rows.set(key, { stored, claude: hit, time: linkedTime(stored, hit.updated_at) });
  }
  const search = query.toLowerCase();
  for (const hit of codex) {
    const owner = byCodexId.get(hit.id);
    const key = owner ? storedKey(owner) : `codex:${hit.id}`;
    const previous = rows.get(key);
    if (previous?.codex) continue;
    if (!previous && !hit.name.toLowerCase().includes(search) && !hit.preview.toLowerCase().includes(search)) continue;
    const linked = owner ?? previous?.stored;
    const stored = linked && { ...linked, snippet: previous?.stored?.snippet ?? linked.snippet };
    rows.set(key, { ...previous, stored, codex: hit, time: linkedTime(stored, hit.updated_at) });
  }
  return [...rows.entries()].sort(([idA, a], [idB, b]) => b.time - a.time || idA.localeCompare(idB));
}

export function HistoryPanel({ selectedProjectId, selectedSessionId, active }: {
  selectedProjectId: string | null;
  selectedSessionId?: string;
  active: boolean;
}) {
  const pathLabel = usePathLabel();
  const qc = useQueryClient();
  const statuses = useUiStore((state) => state.statuses);
  const providers = useProviderStore((state) => state.providers);
  const codexProviders = providers.filter((provider) => isOn(provider) && provider.engine === 'codex');
  const claudeProviders = providers.filter((provider) => isOn(provider) && provider.engine === 'claude').map(({ id }) => id);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('project');
  const [engineFilter, setEngineFilter] = useState('all');
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const projectId = scope === 'project' && selectedProjectId ? selectedProjectId : undefined;
  const ready = input.trim() === query;
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), input.trim() ? 150 : 0);
    return () => window.clearTimeout(timer);
  }, [input]);

  const stored = useQuery({
    queryKey: [...qk.historySessions, projectId, 'browse'],
    queryFn: () => api.historyStored('', projectId),
    enabled: active,
  });
  const search = useQuery({
    queryKey: [...qk.historySessions, projectId, 'search', query],
    queryFn: () => api.historyStored(query, projectId),
    enabled: active && ready && !!query,
  });
  const claude = useQuery({
    // The answer covers the providers that are on.
    queryKey: ['history-claude', projectId, query, claudeProviders],
    queryFn: () => api.historyClaude(query, projectId),
    enabled: active && ready,
    retry: false,
  });
  const codex = useQueries({
    queries: codexProviders.map(({ id }) => ({
      queryKey: ['history-codex', projectId, id],
      queryFn: async () => (await api.historyCodex(id, projectId)).map((entry): CodexHit => ({ ...entry, provider_id: id })),
      enabled: active,
      retry: false,
    })),
    combine: joinCodex,
  });
  const claudeRunning = useQuery({
    queryKey: ['history-claude-running'],
    queryFn: api.historyClaudeRunning,
    enabled: active,
    refetchInterval: active ? 5_000 : false,
    retry: false,
  });
  const runningClaudeIds = useMemo(() => new Set(claudeRunning.data), [claudeRunning.data]);
  useEffect(() => {
    if (active && runningClaudeIds.size) {
      void qc.invalidateQueries({ queryKey: ['history-claude'] });
    }
  }, [active, qc, runningClaudeIds]);
  const managed = query ? search : stored;
  const scopedStoredPending = stored.isPending;
  const rows = useMemo(() => historyRows(stored.data ?? noStored, claude.data?.hits ?? noClaude,
    codex.data, managed.data ?? noStored, query), [stored.data, claude.data, codex.data, managed.data, query]);
  const visibleRows = engineFilter === 'all' ? rows : rows.filter(([, row]) => rowEngine(row) === engineFilter);
  const loading = !ready || managed.isPending || claude.isPending || codex.isPending;
  const refreshing = stored.isFetching || managed.isFetching || claude.isFetching || codex.isFetching;
  const managedFailed = managed.isError || stored.isError;
  const failed = managedFailed || claude.isError || claude.data?.partial || codex.errors.some(Boolean);

  function refresh() {
    void stored.refetch();
    if (query) void search.refetch();
    void claude.refetch();
    void qc.refetchQueries({ queryKey: ['history-codex', projectId], type: 'active' });
    void claudeRunning.refetch();
  }

  async function open(row: HistoryRow) {
    if (opening || (row.codex && !row.stored && stored.isPending)) return;
    // Opening a session can select a project, which does not narrow the list.
    if (!projectId) setScope('all');
    setOpenError('');
    setOpening(true);
    try {
      if (row.stored) {
        await openSession(qc, row.stored.session);
      } else if (row.claude) {
        await openSession(qc, await api.claudeOpen(row.claude.claude_session_id, row.claude.provider_id));
        void qc.invalidateQueries({ queryKey: ['history-claude'] });
      } else if (row.codex) {
        const session = await api.codexHistoryOpen(row.codex.id, row.codex.cwd, codexHistoryTitle(row.codex), row.codex.provider_id);
        // Codex continues the conversation at once, so the session view has nothing left to say about the old folder.
        if (session.work_dir !== row.codex.cwd) toast('The folder of this conversation no longer exists. It continues in the project folder.');
        await openSession(qc, session);
      }
    } catch (error) {
      setOpenError(errMsg(error));
    } finally {
      setOpening(false);
    }
  }

  return (
    <section aria-label="Session history" className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b-[1.5px] border-edge px-4 pb-3 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-[15px] font-extrabold">Session History</h2>
          <Button variant="muted" size="icon-sm" aria-label="Refresh session history" title="Refresh session history"
            disabled={!active || !ready || refreshing} aria-busy={refreshing} onClick={refresh}>
            {refreshing ? <Spinner /> : <RefreshCw />}
          </Button>
        </div>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search sessions" placeholder="Search sessions…" value={input}
            className="h-8 pl-8" onChange={(event) => setInput(event.target.value)} />
        </div>
        <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-2">
          <Select value={projectId ? 'project' : 'all'} onValueChange={setScope}>
            <SelectTrigger aria-label="History scope" className="min-w-0 px-2 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="project" disabled={!selectedProjectId}>This project</SelectItem>
                <SelectItem value="all">All projects</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select value={engineFilter} onValueChange={setEngineFilter}>
            <SelectTrigger aria-label="Filter by agent" className="min-w-0 px-2 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">All agents</SelectItem>
                {Object.entries(ENGINE_NAME).map(([engine, name]) => <SelectItem key={engine} value={engine}>{name}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      </div>
      {!loading && (!failed || visibleRows.length > 0) && (
        <div className="shrink-0 px-4 pt-2 text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {visibleRows.length} {query ? (visibleRows.length === 1 ? 'result' : 'results') : (visibleRows.length === 1 ? 'session' : 'sessions')}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-2">
        {loading && <div role="status" className="flex items-center gap-2 p-2 text-xs text-muted-foreground"><Spinner /> Loading sessions…</div>}
        {failed && ready && (
          <Alert variant="destructive" className="mb-2">
            <AlertDescription>
              {managedFailed ? 'Could not load Herdsman history. ' : ''}
              {claude.isError || claude.data?.partial ? 'Some Claude Code CLI history could not be loaded. ' : ''}
              {codexProviders.map((provider, index) => codex.errors[index] && (
                <p key={provider.id}>Could not load {historyName(provider)} CLI history. {errMsg(codex.errors[index])}</p>
              ))}
            </AlertDescription>
          </Alert>
        )}
        {openError && <Alert variant="destructive" className="mb-2"><AlertDescription>{openError}</AlertDescription></Alert>}
        {ready && visibleRows.length > 0 && (
          <ul aria-label="Sessions" className="-mx-2 flex flex-col divide-y divide-border">
            {visibleRows.map(([id, row]) => {
              const { stored, claude, codex, time } = row;
              const provider = findProvider(providers, (stored?.session ?? codex ?? claude)?.provider_id, rowEngine(row));
              const title = stored?.session.title ?? (codex ? codexHistoryTitle(codex) : claude?.title) ?? (claude && !stored
                ? `Claude session ${claude.claude_session_id.slice(0, 8)}` : 'Untitled session');
              // What the user searched for can be in the part of an agent that the session left.
              const cli = codex ? 'codex' : 'claude';
              const cliSource = `${cli === provider.engine ? historyName(provider) : ENGINE_NAME[cli]} CLI`;
              const source = stored && (claude || codex) ? `Herdsman · ${cliSource}`
                : stored ? `${historyName(provider)} · Herdsman` : cliSource;
              const place = stored ? sessionPlace(stored.session) : pathLabel(claude?.cwd ?? codex?.cwd ?? '');
              const projectName = projectId ? null : (stored ?? claude ?? codex)?.project_name;
              const context = [projectName, place].filter(Boolean).join(' › ') || 'Unknown folder';
              const snippet = stored?.snippet?.replace(/\[\[(.*?)\]\]/g, '$1') || claude?.snippet || (codex?.preview !== title ? codex?.preview : '');
              const current = !!stored && stored.session.id === selectedSessionId;
              const session = stored?.session;
              const claudeId = claude?.claude_session_id ?? (session?.engine === 'claude' ? session.engine_session_id : null);
              const running = (session && statuses[session.id]?.state === 'working') ||
                (claudeId && runningClaudeIds.has(claudeId));
              return (
                <li key={id} className="min-w-0 px-2 py-1">
                  <Button type="button" variant="ghost" aria-current={current || undefined}
                    aria-disabled={opening || (!!codex && !stored && scopedStoredPending)} onClick={() => void open(row)}
                    className={cn('h-auto w-full min-w-0 flex-col items-start gap-1 whitespace-normal px-2 py-1.5 text-left', current && 'border-edge bg-selected hover:bg-selected')}>
                    <TruncatedText className="block w-full truncate text-sm font-semibold">{title}</TruncatedText>
                    {snippet && <TruncatedText className="line-clamp-2 w-full break-words text-xs font-normal text-muted-foreground">{snippet}</TruncatedText>}
                    <span className="flex w-full min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
                      <span aria-hidden="true" className="inline-flex"><EngineIcon engine={provider.engine} provider={provider.id} tooltip={false} /></span>
                      <TruncatedText className="min-w-0 flex-1 truncate">{source}</TruncatedText>
                      {time > 0 && <time dateTime={new Date(time).toISOString()} className="shrink-0 tabular-nums">{timeAgo(time)}</time>}
                    </span>
                    {(session?.model || running) && (
                      <span className="flex w-full items-center gap-2">
                        {session?.model && <TruncatedText className="min-w-0 flex-1 truncate font-mono text-xs font-normal text-muted-foreground">{session.model}</TruncatedText>}
                        {running && <Badge variant="info">Running</Badge>}
                      </span>
                    )}
                    <EarTag className="max-w-full">{context}</EarTag>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {!loading && !failed && !visibleRows.length && (
          <Empty>
            <EmptyHeader>
              <EmptyMedia><History /></EmptyMedia>
              <EmptyDescription role="status">{query || engineFilter !== 'all' ? 'No matching sessions' : 'No sessions yet'}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </section>
  );
}

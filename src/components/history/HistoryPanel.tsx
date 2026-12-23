import { usePathLabel } from '@/lib/homePath';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Folder, History, RefreshCw, Search } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { EngineIcon } from '@/components/ui/engine-icon';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { TruncatedText } from '@/components/ui/truncated-text';
import { openHistorySession } from '@/lib/actions';
import { api, errMsg } from '@/lib/api';
import { qk } from '@/lib/queries';
import type { ClaudeHit, CodexHistoryEntry, Engine, Session, StoredHistoryEntry, Workspace } from '@/lib/types';
import { timeAgo } from '@/lib/utils';
import { useFileStore } from '@/stores/useFileStore';
import { useUiStore } from '@/stores/useUiStore';

function codexHistoryTitle(entry: CodexHistoryEntry) {
  return entry.name.trim() || entry.preview.trim() || `Codex session ${entry.id.slice(0, 8)}`;
}

type HistoryRow = { stored?: StoredHistoryEntry; claude?: ClaudeHit; codex?: CodexHistoryEntry; time: number };
const noStored: StoredHistoryEntry[] = [];
const noClaude: ClaudeHit[] = [];
const noCodex: CodexHistoryEntry[] = [];
const ENGINE_NAME: Record<Engine, string> = { claude: 'Claude Code', codex: 'Codex', echo: 'Echo' };

function rowEngine({ stored, codex }: HistoryRow): Engine {
  return stored?.session.engine ?? (codex ? 'codex' : 'claude');
}

function preferStored(previous: StoredHistoryEntry | undefined, entry: StoredHistoryEntry) {
  if (!previous) return entry;
  if (!!previous.workspace.deleted_at !== !!entry.workspace.deleted_at) return previous.workspace.deleted_at ? entry : previous;
  return previous.session.updated_at >= entry.session.updated_at ? previous : entry;
}

// A transcript changes on every write, closing included: keep an unfinished session at its start unless the transcript predates it (a CLI import).
const linkedTime = (stored: StoredHistoryEntry | undefined, transcriptTime: number) =>
  stored?.completed_at ?? Math.min(transcriptTime, stored?.session.created_at ?? Infinity);

function historyRows(stored: StoredHistoryEntry[], claude: ClaudeHit[], codex: CodexHistoryEntry[], matches: StoredHistoryEntry[], query: string) {
  const byId = new Map(stored.map((entry) => [entry.session.id, entry]));
  const byCodexId = new Map<string, StoredHistoryEntry>();
  const rows = new Map<string, HistoryRow>();
  const storedKey = ({ session }: StoredHistoryEntry) =>
    session.engine !== 'echo' && session.engine_session_id ? `${session.engine}:${session.engine_session_id}` : session.id;
  for (const entry of stored) {
    const { engine, engine_session_id: id } = entry.session;
    if (engine === 'codex' && id) byCodexId.set(id, preferStored(byCodexId.get(id), entry));
  }
  for (const entry of matches) {
    const key = storedKey(entry);
    const preferred = preferStored(rows.get(key)?.stored, entry);
    // Not updated_at: every status change, closing included, bumps it.
    rows.set(key, { stored: preferred, time: preferred.completed_at ?? preferred.session.created_at });
  }
  for (const hit of claude) {
    const key = `claude:${hit.claude_session_id}`;
    const previous = rows.get(key);
    if (previous?.claude) continue;
    const entry = (hit.session_id ? byId.get(hit.session_id) : undefined) ?? previous?.stored;
    const stored = entry && { ...entry, snippet: previous?.stored?.snippet ?? entry.snippet };
    rows.set(key, { stored, claude: hit, time: linkedTime(stored, hit.updated_at) });
  }
  const search = query.toLowerCase();
  for (const hit of codex) {
    const key = `codex:${hit.id}`;
    const previous = rows.get(key);
    if (previous?.codex) continue;
    if (!previous && !hit.name.toLowerCase().includes(search) && !hit.preview.toLowerCase().includes(search)) continue;
    const linked = byCodexId.get(hit.id) ?? previous?.stored;
    const stored = linked && { ...linked, snippet: previous?.stored?.snippet ?? linked.snippet };
    rows.set(key, { stored, codex: hit, time: linkedTime(stored, hit.updated_at) });
  }
  return [...rows.entries()].sort(([idA, a], [idB, b]) => b.time - a.time || idA.localeCompare(idB));
}

export function HistoryPanel({ projectId, workspaceId, selectedSessionId, active }: {
  projectId: string | null;
  workspaceId: string | null;
  selectedSessionId?: string;
  active: boolean;
}) {
  const pathLabel = usePathLabel();
  const qc = useQueryClient();
  const statuses = useUiStore((state) => state.statuses);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState(() => workspaceId ? 'workspace' : 'all');
  const [engineFilter, setEngineFilter] = useState('all');
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const scopedId = scope === 'workspace' ? workspaceId ?? undefined : undefined;
  const scopedProjectId = scope === 'project' ? projectId ?? undefined : undefined;
  const ready = input.trim() === query;
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), input.trim() ? 150 : 0);
    return () => window.clearTimeout(timer);
  }, [input]);

  const stored = useQuery({
    queryKey: [...qk.historySessions, scopedId, scopedProjectId, 'browse'],
    queryFn: () => api.historyStored('', scopedId, scopedProjectId),
    enabled: active,
  });
  const search = useQuery({
    queryKey: [...qk.historySessions, scopedId, scopedProjectId, 'search', query],
    queryFn: () => api.historyStored(query, scopedId, scopedProjectId),
    enabled: active && ready && !!query,
  });
  const claude = useQuery({
    queryKey: ['history-claude', scopedId, scopedProjectId, query],
    queryFn: () => api.historyClaude(query, scopedId, scopedProjectId),
    enabled: active && ready,
    retry: false,
  });
  const codex = useQuery({
    queryKey: ['history-codex', scopedId, scopedProjectId],
    queryFn: () => api.historyCodex(scopedId, scopedProjectId),
    enabled: active,
    retry: false,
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
    codex.data ?? noCodex, managed.data ?? noStored, query), [stored.data, claude.data, codex.data, managed.data, query]);
  const visibleRows = engineFilter === 'all' ? rows : rows.filter(([, row]) => rowEngine(row) === engineFilter);
  const loading = !ready || managed.isPending || claude.isPending || codex.isPending;
  const refreshing = stored.isFetching || managed.isFetching || claude.isFetching || codex.isFetching;
  const managedFailed = managed.isError || stored.isError;
  const failed = managedFailed || claude.isError || claude.data?.partial || codex.isError;

  function refresh() {
    void stored.refetch();
    if (query) void search.refetch();
    void claude.refetch();
    void codex.refetch();
    void claudeRunning.refetch();
  }

  async function open(row: HistoryRow) {
    if (opening || (row.codex && !row.stored && stored.isPending)) return;
    if (!scopedId && !scopedProjectId) setScope('all');
    setOpenError('');
    setOpening(true);
    const targetWorkspaceId = scopedId ? null : workspaceId;
    async function show(entry: { workspace: Workspace; session: Session }) {
      if (targetWorkspaceId && targetWorkspaceId !== entry.workspace.id) {
        const ui = useUiStore.getState();
        ui.openHistoryTab(targetWorkspaceId, entry);
        if (ui.workspaceId === targetWorkspaceId && ui.projectId) useFileStore.getState().activate(targetWorkspaceId);
      } else {
        await openHistorySession(qc, entry);
      }
    }
    try {
      if (row.stored) {
        const { workspace, session } = row.stored;
        if (workspace.deleted_at != null) {
          // A deleted workspace opens read-only; rehome so the session can resume.
          await show(await api.sessionRehome(session.id));
        } else {
          const status = useUiStore.getState().statuses[session.id]?.state ?? session.status;
          await show({ workspace, session: { ...session, status } });
        }
      } else if (row.claude) {
        await show(await api.claudeOpen(row.claude.claude_session_id, row.claude.workspace_id ?? undefined));
        void qc.invalidateQueries({ queryKey: ['history-claude'] });
      } else if (row.codex) {
        await show(await api.codexHistoryOpen(row.codex.id, row.codex.cwd, codexHistoryTitle(row.codex), scopedId));
        void qc.invalidateQueries({ queryKey: qk.historySessions });
      }
    } catch (error) {
      setOpenError(errMsg(error));
    } finally {
      setOpening(false);
    }
  }

  return (
    <section aria-label="Session history" className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3 pb-3 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Session History</h2>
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
          <Select value={scopedId ? 'workspace' : scopedProjectId ? 'project' : 'all'} onValueChange={setScope}>
            <SelectTrigger aria-label="History scope" className="min-w-0 px-2 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="workspace" disabled={!workspaceId}>Workspace</SelectItem>
                <SelectItem value="project" disabled={!projectId}>This project</SelectItem>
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
        <div className="shrink-0 border-b border-border bg-muted/40 px-3 py-1.5 text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {visibleRows.length} {query ? (visibleRows.length === 1 ? 'result' : 'results') : (visibleRows.length === 1 ? 'session' : 'sessions')}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && <div role="status" className="flex items-center gap-2 p-2 text-xs text-muted-foreground"><Spinner /> Loading sessions…</div>}
        {failed && ready && (
          <Alert variant="destructive" className="mb-2">
            <AlertDescription>
              {managedFailed ? 'Could not load Herdsman history. ' : ''}
              {claude.isError || claude.data?.partial ? 'Some Claude Code CLI history could not be loaded. ' : ''}
              {codex.isError ? `Could not load Codex CLI history. ${errMsg(codex.error)}` : ''}
            </AlertDescription>
          </Alert>
        )}
        {openError && <Alert variant="destructive" className="mb-2"><AlertDescription>{openError}</AlertDescription></Alert>}
        {ready && visibleRows.length > 0 && (
          <ul aria-label="Sessions" className="flex flex-col divide-y divide-border/60">
            {visibleRows.map(([id, row]) => {
              const { stored, claude, codex, time } = row;
              const engine = rowEngine(row);
              const title = stored?.session.title ?? (codex ? codexHistoryTitle(codex) : claude?.title) ?? (claude && !stored
                ? `Claude session ${claude.claude_session_id.slice(0, 8)}` : 'Untitled session');
              const cliSource = codex ? 'Codex CLI' : 'Claude Code CLI';
              const source = stored && (claude || codex) ? `Herdsman · ${cliSource}`
                : stored ? `${ENGINE_NAME[engine]} · Herdsman` : cliSource;
              const context = !scopedId && (stored
                ? [stored.project_name, stored.workspace.name ?? 'Untitled workspace'].join(' › ')
                : [claude?.project_name, claude?.workspace_name ?? pathLabel(claude?.cwd ?? codex?.cwd ?? '')].filter(Boolean).join(' › ') || 'Unknown folder');
              const snippet = stored?.snippet?.replace(/\[\[(.*?)\]\]/g, '$1') || claude?.snippet || (codex?.preview !== title ? codex?.preview : '');
              const current = !!stored && stored.session.id === selectedSessionId;
              const session = stored?.session;
              const claudeId = claude?.claude_session_id ?? (session?.engine === 'claude' ? session.engine_session_id : null);
              const running = (session && statuses[session.id]?.state === 'working') ||
                (claudeId && runningClaudeIds.has(claudeId));
              return (
                <li key={id} className="min-w-0 py-1">
                  <Button type="button" variant={current ? 'secondary' : 'ghost'} aria-current={current || undefined}
                    aria-disabled={opening || (!!codex && !stored && scopedStoredPending)} onClick={() => void open(row)}
                    className="h-auto w-full min-w-0 flex-col items-start gap-1 whitespace-normal px-2 py-2 text-left">
                    <TruncatedText className="block w-full truncate text-sm font-medium">{title}</TruncatedText>
                    {snippet && <TruncatedText className="line-clamp-2 w-full break-words text-xs font-normal text-muted-foreground">{snippet}</TruncatedText>}
                    <span className="flex w-full min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
                      <span aria-hidden="true" className="inline-flex"><EngineIcon engine={engine} tooltip={false} /></span>
                      <TruncatedText className="min-w-0 flex-1 truncate">{source}</TruncatedText>
                      {time > 0 && <time dateTime={new Date(time).toISOString()} className="shrink-0 tabular-nums">{timeAgo(time)}</time>}
                    </span>
                    {(session?.model || running) && (
                      <span className="flex w-full items-center gap-2">
                        {session?.model && <TruncatedText className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">{session.model}</TruncatedText>}
                        {running && <Badge variant="info">Running</Badge>}
                      </span>
                    )}
                    {context && (
                      <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        <Folder aria-hidden="true" />
                        <TruncatedText className="min-w-0 truncate">{context}</TruncatedText>
                      </span>
                    )}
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

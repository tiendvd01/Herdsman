import { PanelReveal } from '@/components/layout/PanelReveal';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { Empty as EmptyState, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { FileTree } from '@/components/files/FileTree';
import { TruncatedText } from '@/components/ui/truncated-text';
import { Tooltip } from '@/components/ui/tooltip';
import { HistoryPanel } from '@/components/history/HistoryPanel';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronUp, FolderTree, GitBranch, GitCompare, History, Maximize2, Minimize2, RefreshCw, X } from 'lucide-react';
import { api, errMsg, type GitIndexArea } from '@/lib/api';
import { qk, useWorktrees } from '@/lib/queries';
import { sessionPlace, sessionTitle, useView } from '@/lib/sessions';
import type { AgentNode, ChangedFile, Folder, Session, SessionStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useUiStore, type RightTab } from '@/stores/useUiStore';
import { RIGHT } from '@/lib/layout';
import { useLayoutWidths } from '@/lib/useLayoutWidths';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { Button } from '@/components/ui/button';
import { StatusDot } from '@/components/ui/status-dot';
import { filePanelHeader, fileRow, gitStatusMarker, gitStatusPresentation, selectedFileRow } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { useFileStore } from '@/stores/useFileStore';
import { useSessionStore } from '@/stores/useSessionStore';
import { SubagentDetail } from './SubagentDetail';
import { activityStatusLabel } from '@/components/conversation/ActivityTrace';
import { hcSubagentStatus, SubagentTrace } from './SubagentTrace';
import { TerminalPanel } from '@/components/terminal/TerminalPanel';
import { HcOutputPanel } from './HcOutputPanel';
import { ChangedDirectoryRows, changedFileRow, groupChangedFiles, navigateChangedFiles } from './ChangedDirectoryRows';
import { gitIndexAreaLabel } from '@/components/files/gitPatch';
import { GitReview } from '@/components/files/GitReview';

const TABS: { id: RightTab; label: string; Icon: typeof Bot }[] = [
  { id: 'project-files', label: 'Files', Icon: FolderTree },
  { id: 'agents', label: 'Agents', Icon: Bot },
  { id: 'files', label: 'Git', Icon: GitBranch },
  { id: 'history', label: 'History', Icon: History },
];

import { BranchFiles, GitHistoryRows, type CompareTarget } from './GitHistoryRows';
import { GitRemoteControls, useGitRemoteStatus, type WorktreePullsByProject } from './GitRemoteControls';

const rightPanelHeader = cn(filePanelHeader, 'box-content h-9');

export function RightPanel({ pullRequestsByProject }: { pullRequestsByProject?: WorktreePullsByProject }) {
  const [graphRatio, setGraphRatio] = useState(0.5);
  const [graphOpen, setGraphOpen] = useState(true);
  const tab = useUiStore((s) => s.rightTab);
  const open = useUiStore((s) => s.rightOpen);
  const visible = useUiStore((s) => s.screen === 'projects');
  const selectedProjectId = useUiStore((s) => s.projectId);
  const rightWidth = useUiStore((s) => s.rightWidth);
  const wide = rightWidth > RIGHT.def;
  const { right: width, rightMax } = useLayoutWidths();
  const { project, session, folder, view } = useView();
  const { data: worktrees } = useWorktrees(project?.id ?? null);
  const filesPanel = (
    <section aria-label="Files" className="flex min-h-0 flex-1 flex-col">
      {project ? (
        <>
          <div className={rightPanelHeader}>
            <FolderTree className="size-4 shrink-0 text-muted-foreground" />
            <h2 className="flex min-w-0 text-xs font-medium" title={folder?.path}>
              <TruncatedText className="min-w-0 truncate">{project.name}</TruncatedText>
              {session?.worktree && <>
                <span className="shrink-0 whitespace-pre text-muted-foreground"> · </span>
                <TruncatedText className="min-w-0 truncate">{sessionPlace(session, worktrees)}</TruncatedText>
              </>}
            </h2>
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-2 py-2">
            {folder && view !== undefined
              ? <FileTree key={folder.path} folder={folder} view={view} />
              : <p role="status" className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                  <Spinner label="Loading" />Loading files…
                </p>}
          </div>
        </>
      ) : (
        <EmptyState className="m-3">
          <EmptyHeader>
            <EmptyMedia><FolderTree /></EmptyMedia>
            <EmptyDescription>Select a project to browse files.</EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      )}
    </section>
  );

  return (
    <PanelReveal width={open ? width : 0} side="right" splitter={
      <ResizeHandle
        side="right"
        label="Resize side panel"
        value={width}
        min={RIGHT.min}
        max={rightMax}
        onChange={(px) => useUiStore.getState().setRightWidth(px)}
        onReset={() => useUiStore.getState().setRightWidth(RIGHT.def)}
      />
    }>
      <aside style={{ width }} className="flex h-full shrink-0 flex-col border-l border-border bg-surface" aria-label="Side panel">
        <Tabs value={tab} onValueChange={(value) => useUiStore.getState().setRightTab(value as RightTab)}
          activationMode="manual" className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-shell-bar shrink-0 items-center justify-between gap-2 border-b border-border px-3">
            <TabsList aria-label="Side panel content" className="h-auto gap-1 bg-transparent p-0">
              {TABS.map(({ id, label, Icon }) => (
                <Tooltip key={id} content={label}>
                  <TabsTrigger
                    value={id}
                    aria-label={label}
                    className={cn(
                      'size-8 shrink-0 justify-center border-0 p-0 transition-colors motion-reduce:transition-none',
                      'hover:bg-accent active:bg-accent aria-selected:bg-secondary aria-selected:text-secondary-foreground',
                      'aria-selected:hover:bg-accent aria-selected:hover:text-accent-foreground',
                    )}
                  >
                    <Icon aria-hidden="true" />
                  </TabsTrigger>
                </Tooltip>
              ))}
            </TabsList>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => useUiStore.getState().setRightWidth(wide ? RIGHT.def : RIGHT.wide)}
              aria-label={wide ? 'Narrow side panel' : 'Widen side panel'}
              title={wide ? 'Narrow side panel' : 'Widen side panel'}
            >
              {wide ? <Minimize2 className="size-[15px]" /> : <Maximize2 className="size-[15px]" />}
            </Button>
          </div>
          <TabsContent value="agents" className="min-h-0 flex-1 overflow-y-auto">{tab === 'agents' && <AgentsPanel key={session?.id} session={session} />}</TabsContent>
          <TabsContent value="files" className="flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden">
            {tab === 'files' && <GitPanel view={view} folder={folder} session={session}
              pullRequestsByProject={pullRequestsByProject}
              graphRatio={graphRatio} setGraphRatio={setGraphRatio} graphOpen={graphOpen} setGraphOpen={setGraphOpen} />}
          </TabsContent>
          <TabsContent value="project-files" className="flex min-h-0 flex-1 flex-col overflow-y-auto data-[state=inactive]:hidden">
            {tab === 'project-files' && filesPanel}
          </TabsContent>
          <TabsContent value="history" forceMount className="flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden">
            <HistoryPanel selectedProjectId={selectedProjectId} selectedSessionId={session?.id} active={tab === 'history'} />
          </TabsContent>
        </Tabs>
        {folder && !session?.folder_missing && <TerminalPanel folder={folder} visible={open && visible} />}
      </aside>
    </PanelReveal>
  );
}

function SectionHead({ title, desc }: { title: string; desc: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground">{desc}</span>
      </div>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <EmptyState><EmptyHeader><EmptyDescription>{children}</EmptyDescription></EmptyHeader></EmptyState>
);

function Loading() {
  return <div role="status" className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Spinner />Loading…</div>;
}

function LoadError({ error }: { error: unknown }) {
  return <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>;
}

// ── Agents ──
function AgentsPanel({ session }: { session?: Session | null }) {
  const sessionId = session?.id;
  const { data, isLoading, error } = useQuery({
    queryKey: qk.agentTree(sessionId ?? ''),
    queryFn: () => api.agentTree(sessionId!),
    enabled: !!sessionId,
    refetchInterval: 5000,
  });
  const items = useSessionStore((s) => sessionId ? s.sessions[sessionId]?.items : undefined);
  const [selected, setSelected] = useState<string>();
  const subagents = items?.filter((item) => item.kind === 'activity_status').filter((item) => item.agentId).reverse();

  const toggle = (id: string) => setSelected((value) => value === id ? undefined : id);

  return (
    <section aria-label="Agents" className="flex min-w-0 flex-col gap-3 p-4">
      <SectionHead title="Agents" desc="Main session and the sub-agents it delegates to" />
      {sessionId && subagents?.map((agent) => (
        <SubagentTrace key={agent.key} sessionId={sessionId} agent={agent}
          disclosure={{ open: selected === agent.key, onOpenChange: () => toggle(agent.key) }} />
      ))}
      {!sessionId ? (
        <Empty>Pick a session to see its agent tree.</Empty>
      ) : isLoading ? (
        <Loading />
      ) : error && data === undefined ? (
        <LoadError error={error} />
      ) : !data ? (
        subagents?.length ? null : <Empty>No subagents yet.</Empty>
      ) : (
        <>
          <div className="flex items-center gap-2 text-xs">
            <StatusDot status={agentStatus(data)} />
            <TruncatedText className="min-w-0 flex-1 truncate font-medium">{sessionTitle(session!)}</TruncatedText>
            <span className="font-mono text-xs text-muted-foreground">{data.terminal}</span>
          </div>
          {data.children.length ? (
            <div className="ml-0.5 flex flex-col gap-3 border-l border-border pl-3">
              {data.children.map((c) => (
                <AgentRow key={c.terminal} node={c} sessionId={sessionId} selected={selected} toggle={toggle} />
              ))}
            </div>
          ) : !subagents?.length && !error ? (
            <Empty>No subagents yet.</Empty>
          ) : null}
          {error && <LoadError error={error} />}
        </>
      )}
      {sessionId && <HcOutputPanel key={sessionId} sessionId={sessionId} />}
    </section>
  );
}

function agentStatus(n: AgentNode): SessionStatus {
  if (n.state !== 'live') {
    if (n.exit_code != null) return n.exit_code === 0 ? 'done' : 'error';
    return 'idle';
  }
  return (['working', 'blocked', 'error', 'done'].includes(n.status ?? '') ? n.status : 'idle') as SessionStatus;
}

function AgentRow({ node, sessionId, selected, toggle }: {
  node: AgentNode;
  sessionId: string;
  selected?: string;
  toggle: (id: string) => void;
}) {
  const st = agentStatus(node);
  const label = activityStatusLabel[hcSubagentStatus(node)];
  const pct = node.progress ?? (st === 'done' ? 100 : null);
  return (
    <div className="flex flex-col gap-1.5">
      <Button size="sm" variant="ghost" className="justify-start gap-2"
        aria-expanded={selected === node.terminal} onClick={() => toggle(node.terminal)}>
        <StatusDot status={st} />
        <TruncatedText className="min-w-0 flex-1 truncate font-mono">{node.title}</TruncatedText>
        <span className="shrink-0 text-xs text-muted-foreground">{node.progress != null && st !== 'done' ? `${node.progress}%` : label}</span>
      </Button>
      {selected === node.terminal && (
        <SubagentDetail sessionId={sessionId} target={node.terminal} terminal running={node.state === 'live'} />
      )}
      {pct != null ? (
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      <span className="font-mono text-xs text-muted-foreground">{node.terminal}</span>
      {node.children.length ? (
        <div className="ml-0.5 mt-1 flex flex-col gap-3 border-l border-border pl-3">
          {node.children.map((c) => (
            <AgentRow key={c.terminal} node={c} sessionId={sessionId} selected={selected} toggle={toggle} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ── Git ──
function GitPanel({ view, folder, session, graphRatio, setGraphRatio, graphOpen, setGraphOpen, pullRequestsByProject }: {
  view: string | undefined;
  folder: Folder | null;
  session?: Session | null;
  pullRequestsByProject?: WorktreePullsByProject;
  graphRatio: number;
  setGraphRatio: (ratio: number) => void;
  graphOpen: boolean;
  setGraphOpen: (open: boolean) => void;
}) {
  const { data: remoteStatus } = useGitRemoteStatus(folder);
  const panel = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = panel.current!;
    const measure = () => setHeight(element.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const min = Math.min(84, Math.floor(height / 2));
  const max = height - min;
  const graphHeight = Math.max(min, Math.min(max, Math.round(height * graphRatio)));

  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col">
      <ChangesPanel key={`changes:${folder?.path}`} view={view} folder={folder} session={session} />
      {folder && remoteStatus &&
        <GitRemoteControls key={`remote:${folder.path}`} folder={folder}
          status={remoteStatus} pullRequestsByProject={pullRequestsByProject} />}
      <div className="relative min-h-0 shrink-0 border-t border-border"
        style={{ height: graphOpen ? (height ? graphHeight : '50%') : undefined }}>
        {graphOpen && (
          <ResizeHandle side="right" orientation="horizontal" label="Resize Git Graph"
            value={graphHeight} min={min} max={max}
            onChange={(px) => { if (height) setGraphRatio(px / height); }}
            onReset={() => setGraphRatio(0.5)}
          />
        )}
        <GitHistoryPanel key={folder?.path} view={view} folder={folder}
          open={graphOpen} setOpen={setGraphOpen} repository={remoteStatus?.github_repository} />
      </div>
    </div>
  );
}

function GitHistoryPanel({ view, folder, open, setOpen, repository }: {
  view: string | undefined;
  folder: Folder | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  repository?: string | null;
}) {
  const id = useId();
  const Chevron = open ? ChevronDown : ChevronUp;
  const [compare, setCompare] = useState<CompareTarget | null>(null);
  const compareTreeView = useUiStore((state) => state.gitCompareTreeView);
  const toggleCompareTreeView = useUiStore((state) => state.toggleGitCompareTreeView);
  const { data, isPending, error } = useQuery({
    queryKey: qk.gitHistory(folder?.path ?? ''),
    queryFn: () => api.gitHistory(folder!),
    enabled: !!folder && open && !compare,
    refetchInterval: 5000,
  });
  return (
    <section aria-label="Git Graph" className="flex h-full min-h-0 flex-col">
      <div className={rightPanelHeader}>
        <GitBranch className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 text-xs font-medium">Git Graph</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Git Graph" aria-expanded={open} aria-controls={id}
          title={open ? 'Collapse Git Graph' : 'Expand Git Graph'} onClick={() => setOpen(!open)}>
          <Chevron aria-hidden="true" />
        </Button>
      </div>
      <div id={id} hidden={!open} className="min-h-0 flex-1 overflow-auto px-2 py-2">
        {!folder || view === undefined ? <Empty>Open a project to view its Git history.</Empty>
          : compare ? <>
            <div className="flex h-7 items-center gap-2 px-2 text-xs text-muted-foreground">
              <GitCompare className="size-3.5 shrink-0" aria-hidden="true" />
              <TruncatedText className="min-w-0 flex-1 truncate" title={compare.ref}>Changes since {compare.label}</TruncatedText>
              <Button variant={compareTreeView ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Compare tree view"
                aria-pressed={compareTreeView} title={compareTreeView ? 'Show as list' : 'Show as tree'}
                onClick={toggleCompareTreeView}>
                <FolderTree aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Back to history" title="Back to history" onClick={() => setCompare(null)}>
                <X aria-hidden="true" />
              </Button>
            </div>
            <BranchFiles key={compare.ref} treeView={compareTreeView} base={compare} view={view} folder={folder} />
          </>
          : isPending ? <Loading />
          : error ? <LoadError error={error} />
          : data === null ? <Empty>This folder is not in a Git repository.</Empty>
          : !data?.commits.length ? <Empty>No commits yet.</Empty>
          : <>
            <GitHistoryRows commits={data.commits} view={view} folder={folder}
              onCompare={setCompare} repository={repository} />
            {data.truncated && (
              <p className="px-2 py-2 text-xs text-muted-foreground">Showing the latest {data.commits.length} commits.</p>
            )}
          </>}
      </div>
    </section>
  );
}

const changeAreas = ['conflicts', 'staged', 'unstaged'] as const;

function ChangesPanel({ view, folder, session }: { view: string | undefined; folder: Folder | null; session?: Session | null }) {
  const { data: status, refetch, isFetching, isPending, error } = useQuery({
    queryKey: qk.gitIndex(folder?.path ?? ''),
    queryFn: () => api.gitIndexStatus(folder!),
    enabled: !!folder,
    refetchInterval: 5000,
  });
  const qc = useQueryClient();
  const treeView = useUiStore((state) => state.gitTreeView);
  const toggleTreeView = useUiStore((state) => state.toggleGitTreeView);
  const shown = useFileStore((state) => view === undefined ? undefined : state.items[view]);
  const count = status && new Set(changeAreas.flatMap((area) => status[area].map(({ path }) => path))).size;

  function refreshRelated() {
    if (!folder) return;
    return Promise.all([
      qk.gitHistory(folder.path), ['git-remote-status', folder.path], qk.gitIndexDiffs(folder.path),
      ['branch-changes', folder.path], ['branch-diff', folder.path], qk.filesChanged(folder.path),
    ].map((queryKey) => qc.invalidateQueries({ queryKey })));
  }

  function renderFile(area: GitIndexArea, { path, status }: ChangedFile) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const change = gitStatusPresentation(status);
    const selected = shown?.kind === 'changes' && shown.path === path && shown.area === area;
    return (
      <li key={'file:' + path} className="h-[32px]">
        <Button variant="ghost" size="xs" title={path} aria-label={`Changes for ${path}, Git status ${status}: ${change.label}`}
          aria-current={selected || undefined}
          onClick={() => { if (folder && view !== undefined) useFileStore.getState().openChanges(view, folder, path, { area }); }}
          className={cn(changedFileRow, fileRow, selected && selectedFileRow)}>
          <img src={materialFileIcon(name, false)} alt="" data-icon="inline-start" className="size-4 shrink-0" />
          <TruncatedText className={cn('min-w-0 flex-1 truncate text-left', change.className)}>{treeView ? name : path}</TruncatedText>
          <span aria-hidden="true" className={cn(gitStatusMarker, change.className)}>{change.marker}</span>
        </Button>
      </li>
    );
  }

  return (
    <section aria-label="Git changes" className="flex min-h-0 flex-1 flex-col">
      <div className={rightPanelHeader}>
        <GitBranch className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 text-xs font-medium">Changes{count != null ? ` (${count})` : ''}</h2>
        {folder && view !== undefined && status && <GitReview view={view} folder={folder} session={session} status={status} />}
        <Button variant={treeView ? 'secondary' : 'ghost'} size="icon-sm" aria-label="Tree view"
          aria-pressed={treeView} title={treeView ? 'Show as list' : 'Show as tree'} onClick={toggleTreeView}>
          <FolderTree data-icon="inline-start" />
        </Button>
        {folder ? (
          <Button variant="ghost" size="icon-sm" aria-label="Refresh Git changes" disabled={isFetching}
            onClick={() => { void refetch(); void refreshRelated(); }}>
            <RefreshCw className={cn(isFetching && 'animate-spin')} />
          </Button>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 py-2">
        {!folder ? <Empty>Open a project to view its changes.</Empty>
          : isPending ? <Loading />
          : error ? <LoadError error={error} />
          : status === null ? <Empty>This folder is not in a Git repository.</Empty>
          : count === 0 ? <Empty>No changes yet.</Empty> : null}
        {!error && status && changeAreas.map((area) => {
          const files = status[area];
          if (!files.length) return null;
          return (
            <section key={area} aria-label={gitIndexAreaLabel[area]} className="pb-2">
              <h3 className="flex min-h-7 items-center px-2 text-xs font-medium text-muted-foreground">
                {gitIndexAreaLabel[area]} ({files.length})
              </h3>
              <ul aria-label={`${gitIndexAreaLabel[area]} files`} onKeyDown={navigateChangedFiles} className="rounded-md">
                {treeView
                  ? <ChangedDirectoryRows directory={groupChangedFiles(files)} renderFile={(file) => renderFile(area, file)} />
                  : files.map((file) => renderFile(area, file))}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}

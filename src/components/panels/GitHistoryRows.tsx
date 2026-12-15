import { useId, useRef, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Cloud, ExternalLink, GitBranch, GitCompare, Tag } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { fileRow, gitStatusMarker, gitStatusPresentation } from '@/components/files/fileRows';
import { materialFileIcon } from '@/components/files/materialFileIcons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TruncatedText } from '@/components/ui/truncated-text';
import { toast } from '@/components/ui/toast';
import { api, errMsg } from '@/lib/api';
import type { ChangedFile, GitCommit } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useFileStore, type DiffTarget } from '@/stores/useFileStore';
import { ChangedDirectoryRows, groupChangedFiles, navigateChangedFiles } from './ChangedDirectoryRows';

const COLUMN = 12;
const ROW = 28;
const x = (lane: number) => lane * COLUMN + COLUMN / 2;
const COLORS = [
  'var(--git-graph-blue)',
  'var(--git-graph-orange)',
  'var(--git-graph-green)',
  'var(--git-graph-purple)',
  'var(--git-graph-red)',
];

type Lane = { id: string; color: string };

function availableColor(lanes: readonly (Lane | null)[], lane: number) {
  return COLORS.find((color) => lanes.every((active) => active?.color !== color))
    ?? COLORS[lane % COLORS.length];
}

function CommitFiles({ commit, projectId, workspaceId }: { commit: GitCommit; projectId: string | null; workspaceId: string }) {
  const query = useQuery({
    queryKey: ['commit-changes', workspaceId, commit.id],
    queryFn: () => api.commitChanges(workspaceId, commit.id),
    staleTime: Infinity,
  });
  return (
    <ChangeList query={query} label={`Files changed in ${commit.short_id}`} loading="Loading commit changes…"
      projectId={projectId} workspaceId={workspaceId}
      target={(original) => ({ commit: { id: commit.id, shortId: commit.short_id, original } })} />
  );
}

export type CompareTarget = { ref: string; label: string };

/** Files that changed on HEAD since it forked from `base`, like a pull request. */
export function BranchFiles({ base, projectId, workspaceId, treeView }: {
  base: CompareTarget; projectId: string | null; workspaceId: string; treeView?: boolean;
}) {
  const query = useQuery({
    queryKey: ['branch-changes', workspaceId, base.ref],
    queryFn: () => api.branchChanges(workspaceId, base.ref),
    refetchInterval: 5000,
  });
  return (
    <ChangeList query={query} label={`Files changed since ${base.label}`} loading="Loading branch changes…"
      projectId={projectId} workspaceId={workspaceId}
      treeView={treeView} target={(original) => ({ base: { ...base, original } })} />
  );
}

type HistoryChange = ChangedFile & { original: string | null };

function ChangeList({ query: { data, isPending, isError, error }, label, loading, projectId, workspaceId, treeView, target }: {
  query: UseQueryResult<HistoryChange[]>;
  label: string;
  loading: string;
  projectId: string | null;
  workspaceId: string;
  treeView?: boolean;
  target: (original: string | undefined) => DiffTarget;
}) {
  if (isPending) return <p role="status" className="px-2 py-1 text-muted-foreground">{loading}</p>;
  if (isError) return <p role="alert" className="px-2 py-1 break-words text-destructive">{errMsg(error)}</p>;
  if (!data.length) return <p className="px-2 py-1 text-muted-foreground">No files changed.</p>;
  function renderFile({ path, status, original }: HistoryChange) {
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1);
    const directory = path.slice(0, slash + 1);
    const change = gitStatusPresentation(status);
    const title = original ? `${original} → ${path}` : path;
    return (
      <li key={'file:' + path}>
        <Button variant="ghost" size="xs" className={cn(fileRow, 'w-full min-w-0')}
          title={title} aria-label={`Changes for ${title}, Git status ${status}: ${change.label}`}
          disabled={!projectId}
          onClick={() => {
            if (!projectId) return;
            useFileStore.getState().openDiff(projectId, workspaceId, path, target(original ?? undefined));
          }}>
          <img src={materialFileIcon(name, false)} alt="" className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{name}</span>
          {!treeView && directory && <span className="min-w-0 truncate text-muted-foreground">{directory}</span>}
          <span aria-hidden="true" className={cn(gitStatusMarker, 'ml-auto', change.className)}>{change.marker}</span>
        </Button>
      </li>
    );
  }

  return (
    <ul aria-label={label} onKeyDown={treeView ? navigateChangedFiles : undefined}>
      {treeView
        ? <ChangedDirectoryRows directory={groupChangedFiles(data)} renderFile={renderFile} />
        : data.map(renderFile)}
    </ul>
  );
}

export function GitHistoryRows({ commits, projectId, workspaceId, onCompare, repository }: {
  commits: GitCommit[]; projectId: string | null; workspaceId: string; onCompare?: (target: CompareTarget) => void;
  repository?: string | null;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [menu, setMenu] = useState<CompareTarget & { x: number; y: number; commitId: string }>();
  const menuRow = useRef<HTMLButtonElement | null>(null);
  function openMenu(commit: GitCommit, element: HTMLButtonElement, x: number, y: number) {
    const branch = commit.branches?.find(({ remote }) => !remote)?.name;
    menuRow.current = element;
    setMenu({ ref: branch ?? commit.id, label: branch ?? commit.short_id, x, y, commitId: commit.id });
  }
  const detailsId = useId();
  const visible = new Set(commits.map((commit) => commit.id));
  const lanes: (Lane | null)[] = [];
  const rows = commits.map((commit) => {
    const incoming = lanes.findIndex((active) => active?.id === commit.id);
    const lane = incoming === -1 ? lanes.length : incoming;
    const color = lanes[lane]?.color ?? availableColor(lanes, lane);
    const through = lanes.flatMap((active, index) =>
      active && index !== lane ? [{ lane: index, color: active.color }] : []);
    lanes[lane] = null;
    const parents = [...new Set(commit.parents)].filter((id) => visible.has(id)).map((id) => {
      const existing = lanes.findIndex((active) => active?.id === id);
      const activeParent = lanes[existing];
      if (activeParent) return { lane: existing, color: activeParent.color };
      const free = lanes[lane] === null ? lane : lanes.indexOf(null);
      const next = free === -1 ? lanes.length : free;
      const parentColor = id === commit.parents[0] ? color : availableColor(lanes, next);
      lanes[next] = { id, color: parentColor };
      return { lane: next, color: parentColor };
    });
    const width = Math.max(lane + 1, lanes.length) * COLUMN;
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    return { commit, incoming, lane, color, parents, through, width };
  });
  const width = Math.max(COLUMN, ...rows.map((row) => row.width));

  return (
    <ul aria-label="Commit history" className="rounded-md">
      {rows.map(({ commit, incoming, lane, color, parents, through }) => (
        <li key={commit.id} className="px-2 text-xs">
          <div className="group -mx-1 flex h-7 items-center gap-2 rounded-md px-1 hover:bg-accent has-[button:active]:bg-accent">
            <Button variant="ghost" size="xs"
              className="min-w-0 flex-1 justify-start gap-2 px-0 font-normal hover:bg-transparent active:bg-transparent group-hover:text-accent-foreground"
              aria-expanded={expanded === commit.id} aria-controls={expanded === commit.id ? detailsId : undefined}
              onClick={() => setExpanded(expanded === commit.id ? null : commit.id)}
              onContextMenu={onCompare && ((event) => {
                event.preventDefault();
                openMenu(commit, event.currentTarget, event.clientX, event.clientY);
              })}
              onKeyDown={onCompare && ((event) => {
                if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                event.preventDefault();
                const { left, bottom } = event.currentTarget.getBoundingClientRect();
                openMenu(commit, event.currentTarget, left, bottom);
              })}>
              <svg aria-hidden="true" width={width} height={ROW} style={{ width, height: ROW }} className="shrink-0 overflow-visible">
                {through.map((path) => (
                  <path key={path.lane} d={`M ${x(path.lane)} 0 V ${ROW}`} stroke={path.color} />
                ))}
                {incoming !== -1 && <path d={`M ${x(lane)} 0 V ${ROW / 2}`} stroke={color} />}
                {parents.map((parent) => (
                  <path key={parent.lane} d={`M ${x(lane)} ${ROW / 2} L ${x(parent.lane)} ${ROW}`} stroke={parent.color} />
                ))}
                <circle cx={x(lane)} cy={ROW / 2} r={3} fill={color} />
              </svg>
              <code className="shrink-0 text-muted-foreground" title={commit.id}>{commit.short_id}</code>
              <TruncatedText className="min-w-0 flex-1 truncate text-left">{commit.subject || '(No subject)'}</TruncatedText>
            </Button>
            {((commit.branches?.length ?? 0) + (commit.tags?.length ?? 0) > 0) && (
              <span role="group" aria-label={commit.tags?.length ? 'Branches and tags' : 'Branch tips'}
                tabIndex={(commit.branches?.length ?? 0) + (commit.tags?.length ?? 0) > 1 ? 0 : undefined}
                className="flex max-w-[55%] min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {commit.branches?.map(({ name, remote }) => (
                  <Badge key={`${remote}:${name}`} variant="outline"
                    className="max-w-full rounded-full font-medium" title={name}
                    style={{
                      color,
                      borderColor: `color-mix(in srgb, ${color} ${remote ? 35 : 60}%, transparent)`,
                      backgroundColor: `color-mix(in srgb, ${color} ${remote ? 8 : 18}%, transparent)`,
                    }}>
                    {remote ? <Cloud aria-hidden="true" /> : <GitBranch aria-hidden="true" />}
                    <span className="truncate">{name}</span>
                  </Badge>
                ))}
                {commit.tags?.map((name) => (
                  <Badge key={`tag:${name}`} variant="outline" className="max-w-full rounded-full font-medium" title={name}>
                    <Tag aria-hidden="true" />
                    <span className="truncate">{name}</span>
                  </Badge>
                ))}
              </span>
            )}
          </div>
          {expanded === commit.id && (
            <div id={detailsId} className="relative min-w-0" style={{ paddingLeft: width }}>
              <svg aria-hidden="true" width={width} className="pointer-events-none absolute inset-y-0 left-0 h-full">
                {[...new Map([...through, ...parents].map((edge) => [edge.lane, edge.color]))].map(([index, stroke]) => (
                  <line key={index} x1={x(index)} x2={x(index)} y1="0" y2="100%" stroke={stroke} />
                ))}
              </svg>
              <CommitFiles commit={commit} projectId={projectId} workspaceId={workspaceId} />
            </div>
          )}
        </li>
      ))}
      <DropdownMenu open={!!menu} onOpenChange={(open) => { if (!open) setMenu(undefined); }}>
        <DropdownMenuTrigger aria-hidden="true" tabIndex={-1} className="pointer-events-none fixed size-0"
          style={{ left: menu?.x, top: menu?.y }} />
        <DropdownMenuContent sideOffset={0} onCloseAutoFocus={(event) => {
          event.preventDefault();
          menuRow.current?.focus();
        }}>
          <DropdownMenuItem onSelect={() => { if (menu) onCompare?.({ ref: menu.ref, label: menu.label }); }}>
            <GitCompare aria-hidden="true" />
            Compare with {menu?.label}
          </DropdownMenuItem>
          {repository && menu && <DropdownMenuItem onSelect={() => {
            const url = `https://github.com/${repository}/commit/${menu.commitId}`;
            void api.openWebUrl(url).catch((error) => toast(errMsg(error), 'error'));
          }}>
            <ExternalLink aria-hidden="true" />
            Open commit on GitHub
          </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </ul>
  );
}

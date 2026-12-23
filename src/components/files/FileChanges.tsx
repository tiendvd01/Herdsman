import { usePathLabel } from '@/lib/homePath';
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDiff } from 'lucide-react';
import { Diff, DiffStat, diffStats } from '@/components/conversation/Diff';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { TruncatedText } from '@/components/ui/truncated-text';
import { filePanelHeader } from './fileRows';
import { api, errMsg } from '@/lib/api';
import { cn } from '@/lib/utils';
import { qk } from '@/lib/queries';
import type { ChangesItem } from '@/stores/useFileStore';
import { gitIndexAreaLabel, parsePatch } from './gitPatch';

export function FileChanges({ item, controls }: { item: ChangesItem; controls: ReactNode }) {
  const pathLabel = usePathLabel();
  const { data, isPending, isError, error } = useQuery({
    queryKey: item.commit ? ['commit-diff', item.folder.path, item.commit.id, item.path]
      : item.base ? ['branch-diff', item.folder.path, item.base.ref, item.path]
      : [...qk.gitIndexDiffs(item.folder.path), item.area, item.path],
    queryFn: () => item.commit
      ? api.commitFileDiff(item.folder, item.commit.id, item.path, item.commit.original)
      : item.base ? api.branchFileDiff(item.folder, item.base.ref, item.path, item.base.original)
      : api.gitIndexDiff(item.folder, item.path, item.area),
  });
  const lines = useMemo(() => parsePatch(data ?? ''), [data]);
  const directory = item.path.slice(0, item.path.lastIndexOf('/') + 1);
  return (
    <section aria-label="File changes" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className={cn(filePanelHeader, 'bg-surface')} title={pathLabel(item.path)}>
        <FileDiff className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 text-xs font-medium"><TruncatedText className="block truncate">{item.name}</TruncatedText></h2>
        {directory ? <TruncatedText className="min-w-0 truncate text-xs text-muted-foreground">{pathLabel(directory)}</TruncatedText> : null}
        {item.commit && <code className="shrink-0 text-xs text-muted-foreground" title={item.commit.id}>{item.commit.shortId}</code>}
        {item.base && <code className="shrink-0 text-xs text-muted-foreground" title={`Compared with ${item.base.ref}`}>vs {item.base.label}</code>}
        {item.area && <span className="shrink-0 text-xs text-muted-foreground">{gitIndexAreaLabel[item.area]}</span>}
        <span className="flex-1" />
        {lines.length > 0 && !isError ? <DiffStat {...diffStats(lines)} /> : null}
        {controls}
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {isPending ? <p role="status" className="flex items-center gap-2 p-3 text-xs text-muted-foreground"><Spinner />Loading changes…</p>
          : isError ? <Alert variant="destructive"><AlertDescription>{errMsg(error)}</AlertDescription></Alert>
          : lines.length === 0 ? <Empty><EmptyHeader><EmptyDescription>No changes to display.</EmptyDescription></EmptyHeader></Empty>
          : <Diff file={item.path} original={item.commit?.original ?? item.base?.original} lines={lines} maxHeight={100000} bare />}
      </div>
    </section>
  );
}

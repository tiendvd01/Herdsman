import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Diff, DiffStat } from '@/components/conversation/Diff';
import { gitStatusMarker, gitStatusPresentation } from '@/components/files/fileRows';
import { parsePatch } from '@/components/files/gitPatch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api, errMsg, type PullRequestFile } from '@/lib/api';
import { cn } from '@/lib/utils';
import { GitHubDetailLink } from './GitHubDetailMarkdown';

const statusCodes: Record<string, string> = { added: 'A', removed: 'D', renamed: 'R', copied: 'C' };

function ChangedFile({ file, startsOpen }: { file: PullRequestFile; startsOpen: boolean }) {
  const { filename, previous_filename: original, status, additions, deletions, patch } = file;
  const [open, setOpen] = useState(startsOpen);
  const lines = useMemo(() => parsePatch(patch ?? ''), [patch]);
  const { marker, label, className } = gitStatusPresentation(statusCodes[status] ?? 'M');
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="overflow-hidden rounded-lg border border-border bg-surface">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 [[open]>summary>&]:rotate-90" />
        <span role="img" aria-label={label} title={label} className={cn(gitStatusMarker, className)}>{marker}</span>
        <span className="min-w-0 flex-1 font-mono wrap-anywhere">{original && `${original} → `}{filename}</span>
        <DiffStat add={additions} del={deletions} />
      </summary>
      {open && (
        <div className="border-t border-border">
          {patch ? (
            <Diff file={filename} original={original ?? undefined} lines={lines} maxHeight={100000} bare lineControl={(index) => (
              <span aria-hidden="true" className="mr-2 inline-block w-[5ch] text-right text-muted-foreground select-none">{lines[index].newLine ?? lines[index].oldLine}</span>
            )} />
          ) : <p className="px-3 py-2 text-xs text-muted-foreground">GitHub has no text diff for this file.</p>}
        </div>
      )}
    </details>
  );
}

/** The changes of a pull request, read once for each commit. */
export function PullRequestCode({ account, repository, number, head, total }: {
  account: string;
  repository: string;
  number: number;
  head?: string;
  total?: number;
}) {
  const { data: files, error, refetch } = useQuery({
    queryKey: ['pull-request-files', account, repository, number, head],
    queryFn: () => api.pullRequestFiles(account, repository, number),
    enabled: !!head,
    staleTime: Infinity,
    retry: false,
    placeholderData: keepPreviousData,
  });
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center gap-2">
          {errMsg(error)}<Button variant="outline" size="xs" onClick={() => void refetch()}>Try again</Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!files) return <p role="status" className="text-sm text-muted-foreground">Loading changes…</p>;
  return (
    <section aria-label="Changes" className="flex min-w-0 flex-col gap-2">
      {files.length === 0 && <p className="text-sm text-muted-foreground">This pull request changes no files.</p>}
      {/* A long diff, or many of them, would hold up the window. */}
      {files.map((file, index) => <ChangedFile key={file.filename} file={file} startsOpen={index < 20 && file.additions + file.deletions <= 400} />)}
      {total !== undefined && total > files.length && (
        <p className="text-xs text-muted-foreground">
          Showing {files.length} of {total} files. <GitHubDetailLink url={`https://github.com/${repository}/pull/${number}/files`}>See all on GitHub</GitHubDetailLink>
        </p>
      )}
    </section>
  );
}

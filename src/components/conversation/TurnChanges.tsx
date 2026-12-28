import { useMemo, useState } from 'react';
import { ChevronDown, Files } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { usePathLabel } from '@/lib/homePath';
import { useSessionStore, type Item } from '@/stores/useSessionStore';
import { Kept } from '@/components/ui/kept';
import { TruncatedText } from '@/components/ui/truncated-text';
import { stepStatus, type Disclosure } from './ActivityTrace';
import { Diff, DiffStat, diffStats } from './Diff';
import { toolDiff, type DiffLine } from './lineDiff';
import type { ConversationTranscript } from './MessageList';
import { t } from '@/lib/i18n';

type EditTool = Extract<Item, { kind: 'tool' }>;
const editTools = new Set(['Edit', 'Write', 'MultiEdit', 'Turn diff']);

function isCompletedEdit(item: Item): item is EditTool {
  return item.kind === 'tool' && editTools.has(item.tool) && stepStatus(item, false, true) === 'completed';
}

function summarize(tools: readonly EditTool[], workDir?: string) {
  const root = workDir?.replace(/\/+$/, '');
  const net = [...tools].reverse().find((item) => item.tool === 'Turn diff');
  const files = new Map<string, { patches: DiffLine[][]; add: number; del: number }>();
  let add = 0;
  let del = 0;

  for (const item of net ? [net] : tools) {
    const diff = toolDiff(item.tool, item.input);
    if (!diff) continue;

    const byPath = new Map(diff.targets?.map(({ path }) => [path, [] as DiffLine[]]));
    if (byPath.size) {
      for (const line of diff.lines) {
        if (line.path) byPath.get(line.path)?.push(line);
      }
    } else if (diff.file && item.tool === 'Write') {
      const lines = diff.lines[diff.lines.length - 1]?.text === '' ? diff.lines.slice(0, -1) : diff.lines;
      byPath.set(diff.file, lines);
    } else if (diff.file && diff.lines.some((line) => line.kind !== 'ctx')) {
      byPath.set(diff.file, diff.lines);
    }

    for (const [path, lines] of byPath) {
      const relative = root && path.startsWith(root + '/') ? path.slice(root.length + 1) : path;
      const key = relative.replace(/^(\.\/)+/, '');
      const file = files.get(key) ?? { patches: [], add: 0, del: 0 };
      const stats = diffStats(lines);
      if (lines.length) file.patches.push(lines);
      file.add += stats.add;
      file.del += stats.del;
      files.set(key, file);
      add += stats.add;
      del += stats.del;
    }
  }
  return { files, add, del };
}

export function TurnChanges({ sessionId, transcript, workDir, start, end, disclosure, onFileOpen }: {
  sessionId: string;
  transcript?: ConversationTranscript;
  workDir?: string;
  start: number;
  end: number;
  disclosure: Disclosure;
  onFileOpen: () => void;
}) {
  const tools = useSessionStore(useShallow((state) => {
    const items = transcript?.items ?? state.sessions[sessionId]?.items;
    return items?.slice(start, end).filter(isCompletedEdit);
  }));
  const summary = useMemo(() => summarize(tools ?? [], workDir), [tools, workDir]);
  const pathLabel = usePathLabel();
  const [openedFiles, setOpenedFiles] = useState<Set<string>>(() => new Set());
  const { files, add, del } = summary;
  if (!files.size) return null;
  const open = disclosure.open ?? true;

  function toggleFile(path: string) {
    setOpenedFiles((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  return (
    <details className="group/turn-changes hs-opens mt-3 overflow-hidden rounded-2xl bg-card text-sm"
      open={open}>
      <summary
        className="flex h-9.5 cursor-pointer list-none items-center gap-2 px-3 hover:bg-accent/50"
        onClick={(event) => {
          event.preventDefault();
          disclosure.onOpenChange(!open);
        }}>
        <Files aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1 font-semibold">{files.size === 1 ? t('1 file changed') : t('{count} files changed', { count: files.size })}</span>
        <DiffStat add={add} del={del} />
        <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground group-open/turn-changes:rotate-180" />
      </summary>
      <Kept open={open}>
        <ul aria-label={t('Files changed in this turn')} className="divide-y divide-border border-t border-border">
          {Array.from(files, ([path, file]) => (
            <li key={path}>
              {file.patches.length ? (
                <details className="group/turn-file hs-opens" open={openedFiles.has(path)}>
                  <summary
                    className="flex h-9.5 cursor-pointer list-none items-center gap-2 px-3 hover:bg-accent/50"
                    onClick={(event) => {
                      event.preventDefault();
                      if (!openedFiles.has(path)) onFileOpen();
                      toggleFile(path);
                    }}>
                    <TruncatedText className="min-w-0 flex-1 truncate font-mono text-xs">{pathLabel(path)}</TruncatedText>
                    <DiffStat add={file.add} del={file.del} />
                    <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-open/turn-file:rotate-180" />
                  </summary>
                  <Kept open={openedFiles.has(path)}>
                    <div className="mx-2 mb-2 divide-y divide-border overflow-hidden rounded-lg">
                      {file.patches.map((lines, index) => <Diff key={index} file={path} lines={lines} bare />)}
                    </div>
                  </Kept>
                </details>
              ) : (
                <div className="flex h-9.5 items-center gap-2 pr-8 pl-3">
                  <TruncatedText className="min-w-0 flex-1 truncate font-mono text-xs">{pathLabel(path)}</TruncatedText>
                  <DiffStat add={file.add} del={file.del} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </Kept>
    </details>
  );
}

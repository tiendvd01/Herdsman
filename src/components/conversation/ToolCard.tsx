import { Kept } from '@/components/ui/kept';
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import { FileLink, FileLinkButton, ToolOutputLinks, useFileLinkTarget, type OpenFile } from './fileLinks';
import { usePathLabel } from '@/lib/homePath';
import { TruncatedText } from '@/components/ui/truncated-text';
// A tool call as a collapsible card; Edit/Write show their diff.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bot, Check, ChevronDown, Clock, FileText, Globe, GraduationCap, Pencil, Plug, Search, SquareTerminal, Wrench, X } from 'lucide-react';
import type { Item } from '@/stores/useSessionStore';
import { cn } from '@/lib/utils';
import { HighlightedCode } from './CodeTokens';
import { Diff, DiffStat, diffStats } from './Diff';
import { toolDiff } from './lineDiff';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { WebLink } from './WebLink';
import type { Disclosure } from './ActivityTrace';
import { ToolResultContent, ToolText } from './ToolResultContent';
import { readTool, ToolFields } from './ToolFields';
import { plainText } from '@/lib/ansi';
import { formatElapsed } from '@/lib/elapsed';
import { t, translated } from '@/lib/i18n';

type ToolItem = Extract<Item, { kind: 'tool' }>;

const ICON: Record<string, typeof Wrench> = {
  Bash: SquareTerminal,
  Edit: Pencil,
  'Turn diff': Pencil,
  MultiEdit: Pencil,
  Write: Pencil,
  Read: FileText,
  Grep: Search,
  Glob: Search,
  WebFetch: Globe,
  WebSearch: Globe,
  Task: Bot,
  Agent: Bot,
  Skill: GraduationCap,
  ToolSearch: Search,
  Wait: Clock,
};

const MONO = new Set(['Bash', 'Read', 'Edit', 'MultiEdit', 'Write', 'Grep', 'Glob', 'WebFetch']);

export function toolSummary(tool: string, input: Record<string, unknown>, pathLabel = (path: string) => path): string {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  switch (tool) {
    case 'Bash':
      return s('command');
    case 'Turn diff':
      return '';
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      return pathLabel(s('file_path'));
    case 'Grep':
    case 'Glob':
      return s('pattern');
    case 'WebFetch':
      return s('url');
    case 'WebSearch':
      return s('query');
    case 'Task':
    case 'Agent':
      return s('description') || s('prompt');
    case 'ExitPlanMode':
      return t('Plan review');
    case 'Wait':
      return typeof input.duration_ms === 'number' ? formatElapsed(Math.round(input.duration_ms / 1000)) : '';
    default:
      return (Object.values(input).find((v) => typeof v === 'string') as string) ?? '';
  }
}

/** Many commands start by going to a folder and setting variables, which says nothing about them. */
const PREPARATION = /^(?:\s*(?:cd\s+[^\s;&]+|\w+=[^\s;&]*)\s*(?:;|&&|\n)\s*)+/;
export const commandTitle = (command: string) => command.replace(PREPARATION, '') || command;

const SHELL_LABELS = {
  running: 'Running',
  success: 'Succeeded',
  failed: 'Failed',
  declined: 'Denied',
  interrupted: 'Interrupted',
  unknown: 'Status unknown',
};

function searchSources(result: ToolItem['result']) {
  const values = result?.parts?.flatMap((part) => {
    if (part.kind !== 'json' || !part.value || typeof part.value !== 'object') return [];
    const value = part.value;
    if (Array.isArray(value)) return value;
    if ('results' in value && Array.isArray(value.results)) return value.results;
    if ('sources' in value && Array.isArray(value.sources)) return value.sources;
    return [];
  }) ?? [];
  const linkList = result?.content.match(/^Links: (\[.*\])$/m)?.[1];
  if (linkList) {
    try {
      const links: unknown = JSON.parse(linkList);
      if (Array.isArray(links)) values.push(...links);
    } catch {
      // The original tool output remains available below.
    }
  }
  const urls = new Map<string, URL>();
  for (const value of values) {
    if (!value || typeof value !== 'object' || typeof value.url !== 'string') continue;
    const url = URL.canParse(value.url) ? new URL(value.url) : null;
    if (url && (url.protocol === 'https:' || url.protocol === 'http:')) urls.set(url.href, url);
  }
  return [...urls.values()];
}

export function ToolCard({ item, disconnected = false, openFile, sessionId, ownOutput, disclosure, status, liveDetails = false }: {
  item: ToolItem;
  disconnected?: boolean;
  openFile?: OpenFile;
  sessionId?: string;
  /** Shows in place of the output that the conversation holds. */
  ownOutput?: ReactNode;
  disclosure?: Disclosure;
  status?: string;
  liveDetails?: boolean;
}) {
  const pathLabel = usePathLabel();
  const diff = useMemo(() => toolDiff(item.tool, item.input), [item.tool, item.input]);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const call = readTool(item.tool, item.input);
  const Icon = ICON[item.tool] ?? (call.mcp ? Plug : Wrench);
  const shell = item.shell;
  const shellStatus = disconnected && shell?.status === 'running' ? 'unknown' : shell?.status;
  const permission = shell?.permission;
  const endedStatus = shellStatus && shellStatus !== 'running' && shellStatus !== 'unknown';
  const label = endedStatus
    ? (shellStatus === 'failed' && shell?.exit_code != null ? t('Exited ({exitcode})', { exitcode: shell.exit_code }) : SHELL_LABELS[shellStatus])
    : permission === 'waiting' ? 'Awaiting approval'
    : permission === 'denied' ? 'Denied'
    : permission === 'cancelled' ? 'Cancelled'
    : shellStatus ? SHELL_LABELS[shellStatus]
    : item.result ? (item.result.status ?? (item.result.is_error ? 'Failed' : 'Succeeded'))
    : disconnected ? 'Status unknown' : 'Pending';
  const pending = shell ? shellStatus === 'running' && !permission : !item.result && !disconnected;
  const open = liveDetails || (disclosure ? disclosure.open ?? false : expanded ?? (pending && !!diff && item.tool !== 'Turn diff'));
  const error = shellStatus ? shellStatus === 'failed' : item.result?.is_error;
  const result = item.result;
  const sources = useMemo(() => item.tool === 'WebSearch' ? searchSources(result) : [], [item.tool, result]);
  const typedResult = !!(result?.parts?.length || result?.content_ref);
  const shellOutput = plainText(shell?.output ?? '');
  const finalOutput = shell && !shell.background && shellStatus !== 'running'
    ? (plainText(item.result?.content ?? '') || (item.previewOutput ? shellOutput : undefined)) : undefined;
  const liveOutput = item.previewOutput && finalOutput ? undefined
    : shellOutput && !finalOutput?.includes(shellOutput.trimEnd()) ? shellOutput : undefined;
  const ended = !!finalOutput || (!pending && !!item.result) ||
    shellStatus === 'success' || shellStatus === 'failed' || shellStatus === 'interrupted';
  const emptyOutput = label === 'Denied' || label === 'Cancelled' ? t('Command did not run.')
    : ended ? t('(no output)')
    : shellStatus === 'unknown' ? t('No output recorded.') : t('Waiting for output…');
  const summary = toolSummary(item.tool, call.input, pathLabel);
  const command = item.tool === 'Bash' ? summary : '';
  const description = command && typeof item.input.description === 'string' ? item.input.description.trim() : '';
  const log = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (liveDetails && log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [liveDetails, liveOutput, finalOutput]);
  const hasDetails = !liveDetails && (!disclosure || !!(Object.keys(item.input).length || result || shell));
  const Trigger = hasDetails ? 'button' : 'span';
  const agentName = (item.tool === 'Task' || item.tool === 'Agent') && typeof item.input.subagent_type === 'string' ? item.input.subagent_type : null;
  const path = item.input.file_path ?? diff?.file;
  const linkPath = openFile && (item.tool === 'Read' || item.tool === 'Write' || item.tool === 'Edit' || item.tool === 'MultiEdit') && !diff?.targets?.length &&
    typeof path === 'string' && path.trim() ? path : '';
  const target = useFileLinkTarget(linkPath);
  const output = item.result?.content ?? '';
  const preview = !open && item.previewOutput
    ? (finalOutput ?? shellOutput).split('\n', 3).join('\n').trimEnd() : '';
  const showFullShellOutput = (!!disclosure || liveDetails) && item.tool === 'Bash';
  const resultText = output.length > 8000 && !showFullShellOutput
    ? output.slice(0, 8000) + (item.tool === 'Bash' ? `\n${t('… (output truncated)')}` : '\n…')
    : output || t('(no output)');
  const linkedOutput = (text: string) => sessionId && openFile
    ? <ToolOutputLinks text={text} tool={item.tool} sessionId={sessionId} open={openFile} />
    : text;
  const renderText = item.tool === 'Grep' || item.tool === 'Glob' || (item.tool === 'Bash' && error)
    ? linkedOutput
    : (text: string) => text;
  const inBackground = shell?.background && shellStatus === 'running' && !permission;
  const shown = inBackground ? 'In background' : status ?? label;
  const waits = shown === 'Waiting for input' || shown === 'Awaiting approval';
  const bad = !waits && (error || shown === 'Denied');
  const runs = inBackground || shown === 'Running' || shown === 'In progress';
  const toolLabel = (
    <>
      <TraceIcon><Icon /></TraceIcon>
      <TraceTitle className="shrink-0 text-sm font-semibold text-foreground">
        {call.name}
        {agentName ? ` · ${agentName}` : ''}
      </TraceTitle>
    </>
  );
  return (
    <Trace className="gap-0">
      <div className={cn('@container/row flex items-center transition-colors motion-reduce:transition-none', hasDetails && 'hover:bg-accent/50')}>
        {linkPath && openFile ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 pl-3 text-muted-foreground">
            {toolLabel}
            <FileLinkButton sessionId={sessionId} path={target} open={openFile}
              className="min-w-0 cursor-pointer rounded-sm text-left font-mono text-xs underline underline-offset-2 hover:text-foreground focus-visible:outline-offset-1">
              <TruncatedText className="block truncate">{summary}</TruncatedText>
            </FileLinkButton>
          </div>
        ) : null}
        <Trigger
          type={hasDetails ? 'button' : undefined}
          className={cn('flex min-h-9.5 min-w-0 items-center gap-2 px-3 py-1.5 text-left', linkPath ? 'shrink-0' : 'flex-1')}
          onClick={hasDetails ? () => (disclosure?.onOpenChange ?? setExpanded)(!open) : undefined}
          aria-expanded={hasDetails ? open : undefined}
          aria-label={linkPath ? open ? t('Collapse {name} details', { name: item.tool }) : t('Expand {name} details', { name: item.tool }) : undefined}
        >
          <TraceLine className="w-full" status={pending ? 'running' : undefined}>
            {linkPath ? null : (
              <>
                {toolLabel}
                {item.tool === 'Bash' ? (
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs @2xl/row:flex-row @2xl/row:items-baseline @2xl/row:gap-3">
                    {description && <span className="truncate text-foreground @2xl/row:max-w-2/3 @2xl/row:shrink-0">{description}</span>}
                    {/* One line shows no more than this, and a script of many lines would fill the closed row with tokens. */}
                    <span className="truncate font-mono text-muted-foreground"><HighlightedCode code={commandTitle(command).slice(0, 500)} lang="bash" /></span>
                  </span>
                ) : (
                  <TruncatedText className={cn('min-w-0 flex-1 truncate text-xs text-muted-foreground', MONO.has(item.tool) && 'font-mono')}>{summary}</TruncatedText>
                )}
              </>
            )}
            {diff ? <DiffStat {...diffStats(diff.lines)} /> : null}
            {item.steps ? <span className="shrink-0 font-mono text-xs text-muted-foreground">{t('{steps} steps', { steps: item.steps })}</span> : null}
            <Badge variant={waits ? 'warn' : bad ? 'danger' : shown === 'Succeeded' ? 'success' : runs ? 'info' : 'outline'}>
              {waits ? <Clock aria-hidden="true" /> : bad ? <X aria-hidden="true" /> : shown === 'Succeeded' ? <Check aria-hidden="true" />
                : runs ? <span aria-hidden="true"><Spinner className="text-current" /></span> : null}
              {translated(shown)}
            </Badge>
            {hasDetails && <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-150', open && 'rotate-180')} />}
          </TraceLine>
        </Trigger>
      </div>
      {preview ? (
        <pre className="m-0 line-clamp-3 whitespace-pre-wrap break-all px-3 pb-2 font-mono text-xs text-muted-foreground">{preview}</pre>
      ) : null}
      {item.progress && (!item.result || open) ? <p className="break-words px-3 pb-2 text-xs text-muted-foreground">{item.progress}</p> : null}
      <div className="hs-opens" data-open={open || undefined}><Kept open={open}>
        <div className="mx-2 mb-2 overflow-hidden rounded-lg bg-code">
          {sources.length > 0 && (
            <ul aria-label={t('Search sources')} className="flex flex-wrap gap-2 px-3 py-2">
              {sources.map((url) => (
                <li key={url.href}><WebLink href={url.href}><Badge variant="muted">{url.hostname}</Badge></WebLink></li>
              ))}
            </ul>
          )}
          {diff ? (
            <>
              {sessionId && openFile && diff.targets?.length ? (
                <ul className="px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all">
                  {diff.targets.map(({ path, deleted }) => (
                    <li key={JSON.stringify([path, deleted])}>
                      {deleted ? pathLabel(path) : <FileLink sessionId={sessionId} path={path} open={openFile}>{path}</FileLink>}
                    </li>
                  ))}
                </ul>
              ) : null}
              <Diff file={diff.file} lines={diff.lines} bare />
            </>
          ) : command ? (
            <pre tabIndex={0} aria-label={t('Shell command')}
              className="m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-content-code text-foreground">
              <HighlightedCode code={command} lang="bash" />
            </pre>
          ) : <ToolFields values={call.input} />}
          {item.previewOutput && (typeof item.input.cwd === 'string' || shell?.duration_ms != null || shell?.exit_code != null) ? (
            <div className="flex flex-wrap gap-x-3 break-all px-3 py-2 font-mono text-xs text-muted-foreground">
              {typeof item.input.cwd === 'string' ? <span>{pathLabel(item.input.cwd)}</span> : null}
              {shell?.exit_code != null ? <span>{t('Exit code {exitcode}', { exitcode: shell.exit_code })}</span> : null}
              {shell?.duration_ms != null ? <span>{t('{durationms} ms', { durationms: shell.duration_ms })}</span> : null}
            </div>
          ) : null}
          {ownOutput}
          {ownOutput ? null : shell ? (
            <div className="border-t border-border">
              {shell.unavailable && !finalOutput ? <p className="px-3 pt-2 text-xs text-muted-foreground">{t('Live output unavailable.')}</p> : null}
              {shell.truncated && (liveOutput || (item.previewOutput && finalOutput)) ? (
                <p className="px-3 pt-2 text-xs text-muted-foreground">{item.previewOutput ? t('Additional output omitted.') : t('Earlier output omitted.')}</p>
              ) : null}
              {liveOutput ? <pre ref={liveDetails ? log : undefined} onScroll={liveDetails ? (event) => {
                const el = event.currentTarget;
                follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              } : undefined} tabIndex={0} aria-label={t('Live shell output')} className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-content-code">{liveOutput}</pre> : null}
              {!typedResult && (finalOutput || !liveOutput) ? (
                <pre
                  tabIndex={0}
                  aria-label={t('Shell output')}
                  className={cn('m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-content-code', error && 'bg-danger-bg')}
                >
                  {error && finalOutput ? linkedOutput(finalOutput) : finalOutput || emptyOutput}
                </pre>
              ) : null}
            </div>
          ) : !typedResult && result && (!diff || result.content) ? (
            <div className={cn('border-t border-border', error && 'bg-danger-bg')}>
              <ToolText tool={item.tool} text={resultText} whole={output} error={error} renderText={renderText} sessionId={sessionId} openFile={openFile} />
            </div>
          ) : null}
          {!ownOutput && typedResult && result ? (
            <ToolResultContent key={result.content_ref?.id ?? item.key} tool={item.tool} result={result} sessionId={sessionId} openFile={openFile} renderText={renderText} />
          ) : null}
        </div>
      </Kept></div>
    </Trace>
  );
}

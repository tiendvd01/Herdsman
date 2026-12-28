import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { splitWebLinks, WebLink } from './WebLink';
import { t } from '@/lib/i18n';

type Values = Record<string, unknown>;

/** Objects deeper than this stay JSON, or no width is left for their values. */
const MAX_DEPTH = 2;

const isObject = (value: unknown): value is Values => !!value && typeof value === 'object' && !Array.isArray(value);
const words = (name: string) => name.replaceAll('_', ' ');

/** The name of a tool for people, and the input that the name does not say yet. */
export function readTool(tool: string, input: Values): { name: string; mcp?: boolean; input: Values } {
  if (tool === 'Skill' && typeof input.skill === 'string') {
    const { skill, ...rest } = input;
    return { name: t('Skill · {skill}', { skill }), input: rest };
  }
  // Claude and Codex name the tools of an MCP server in their own way.
  const codex = tool === 'MCP' && typeof input.name === 'string';
  const [, server, call] = (codex ? /^([^/]+)\/(.+)$/.exec(input.name as string) : /^mcp__(.+?)__(.+)$/.exec(tool)) ?? [];
  if (!server) return { name: tool, input };
  const { arguments: values } = input;
  return {
    name: `${words(server)} · ${words(call.startsWith(`${server}_`) ? call.slice(server.length + 1) : call)}`,
    mcp: true,
    input: !codex ? input : isObject(values) ? values : values == null ? {} : { arguments: values },
  };
}

function Value({ value, depth }: { value: unknown; depth: number }): ReactNode {
  if (depth < MAX_DEPTH) {
    if (isObject(value) && Object.keys(value).length) return <Fields values={value} depth={depth + 1} />;
    if (Array.isArray(value) && value.some(isObject)) return (
      <ul className="flex flex-col divide-y divide-border">
        {value.map((entry, index) => <li key={index} className="py-1 first:pt-0 last:pb-0"><Value value={entry} depth={depth} /></li>)}
      </ul>
    );
  }
  return splitWebLinks(typeof value === 'string' ? value : JSON.stringify(value) ?? '').map((part, index) => index % 2
    ? <WebLink key={index} href={part} className="text-primary underline underline-offset-2">{part}</WebLink> : part);
}

function Fields({ values, depth, className }: { values: Values; depth: number; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1', className)}>
      {Object.entries(values).map(([name, value]) => (
        <Fragment key={name}>
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="whitespace-pre-wrap wrap-anywhere text-foreground"><Value value={value} depth={depth} /></dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** What a tool was asked or answered: each field on its own line, without the JSON around them. */
export function ToolFields({ values }: { values: Values }) {
  if (!Object.keys(values).length) return null;
  return <Fields values={values} depth={0} className="max-h-64 overflow-auto px-3 py-2 font-mono text-content-code" />;
}

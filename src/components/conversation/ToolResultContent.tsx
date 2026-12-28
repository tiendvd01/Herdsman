import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { plainText } from '@/lib/ansi';
import { api } from '@/lib/api';
import type { ToolContentRef, ToolResult, ToolResultPart } from '@/lib/types';
import { cn } from '@/lib/utils';
import { RunCommand } from './CodeBlock';
import type { OpenFile } from './fileLinks';
import { Markdown } from './Markdown';
import { ToolFields } from './ToolFields';
import { t } from '@/lib/i18n';

export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const CHUNK_BYTES = 128 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;

type Reading = { tool: string; sessionId?: string; openFile?: OpenFile; renderText: (text: string) => ReactNode };

/** Their output is the text of files and commands, whatever it looks like. */
const RAW = new Set(['Bash', 'Read', 'Grep', 'Glob']);
/** A longer answer stays plain text, which is quick to draw. */
const MAX_FORMATTED = 100_000;

/** The object that a JSON text holds. None when a number is too long for JavaScript, which would show another one. */
function readObject(text: string): Record<string, unknown> | undefined {
  if (!text.trimStart().startsWith('{') || /[[:,]\s*-?\d{16,}/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isMarkdown = (tool: string, text: string) => tool === 'WebFetch' || tool === 'Agent' || tool === 'Task'
  || (/^(?:mcp__|MCP$)/.test(tool) && /^(?:#{1,4} |```|\*\*|\|.*\|$)/m.test(text));

/** The answer of a tool in the form that it has: fields, Markdown or plain text. `whole`: the text before it was cut. */
export function ToolText({ tool, text, whole = text, error, renderText, sessionId, openFile }: Reading & { text: string; whole?: string; error?: boolean }) {
  const formatted = !RAW.has(tool) && whole.trim() !== '' && whole.length <= MAX_FORMATTED;
  const values = formatted ? readObject(whole) : undefined;
  if (values && Object.keys(values).length) return <ToolFields values={values} />;
  if (formatted && !error && isMarkdown(tool, whole)) return (
    // The text can come from the web, so its commands get no button that runs them.
    <RunCommand.Provider value={null}>
      <div className="max-h-96 overflow-auto px-3 py-2"><Markdown text={whole} sessionId={sessionId} openFile={openFile} /></div>
    </RunCommand.Provider>
  );
  return (
    <pre className={cn('m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-content-code', !error && 'text-muted-foreground')}>
      {renderText(plainText(text))}
    </pre>
  );
}

function Parts({ parts, ...reading }: Reading & { parts: ToolResultPart[] }) {
  return parts.map((part, index) => {
    if (part?.kind === 'image' && IMAGE_TYPES.has(part.media_type) && typeof part.data_b64 === 'string') {
      return <img key={index} src={`data:${part.media_type};base64,${part.data_b64}`} alt={t('Tool result image')} decoding="async" className="m-3 max-h-96 max-w-[calc(100%_-_1.5rem)] rounded-md object-contain" />;
    }
    if ((part?.kind === 'text' && typeof part.text === 'string') || part?.kind === 'json') {
      return <ToolText key={index} {...reading} text={part.kind === 'text' ? part.text : JSON.stringify(part.value, null, 2)} />;
    }
    return <p key={index} className="px-3 py-2 text-xs text-muted-foreground">
      {t('Unsupported tool result')}{part?.kind === 'unsupported' && typeof part.format === 'string' && part.format ? ` (${part.format})` : ''}.
    </p>;
  });
}

/** The whole result of a tool, which is stored beside the events when it is long. */
export async function readParts(sessionId: string, reference: ToolContentRef): Promise<ToolResultPart[]> {
  const { id, bytes } = reference;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_BYTES) throw new Error(t('Invalid tool result'));
  const buffer = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += CHUNK_BYTES) {
    const chunk = await api.sessionToolContent(sessionId, id, bytes, offset);
    if (chunk.byteLength !== Math.min(CHUNK_BYTES, bytes - offset)) throw new Error(t('Incomplete tool result'));
    buffer.set(new Uint8Array(chunk), offset);
  }
  const parts = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  if (!Array.isArray(parts) || !parts.length) throw new Error(t('Invalid tool result'));
  return parts;
}

export function ToolResultContent({ result, ...reading }: Reading & { result: ToolResult }) {
  const { sessionId } = reading;
  const [loaded, setLoaded] = useState<ToolResultPart[]>();
  const [status, setStatus] = useState<'loading' | 'unavailable'>();
  const parts = loaded ?? result.parts;
  if (parts?.length) return <div className="border-t border-border"><Parts parts={parts} {...reading} /></div>;
  const reference = result.content_ref;
  if (!reference) return null;

  async function load() {
    if (!sessionId || !reference || status === 'loading') return;
    setStatus('loading');
    try {
      setLoaded(await readParts(sessionId, reference));
      setStatus(undefined);
    } catch {
      setStatus('unavailable');
    }
  }

  return <div className="border-t border-border">
    {result.content ? <Parts parts={[{ kind: 'text', text: result.content }]} {...reading} /> : null}
    <div className="flex items-center gap-2 px-3 py-2">
      {sessionId ? <Button type="button" variant="outline" size="xs" aria-busy={status === 'loading'} disabled={status === 'loading'} onClick={() => void load()}>
        {status === 'loading' ? t('Loading result…') : t('Load full result')}
      </Button> : null}
      {!sessionId || status === 'unavailable' ? <p role="status" className="text-xs text-muted-foreground">{t('Tool result unavailable.')}</p> : null}
    </div>
  </div>;
}

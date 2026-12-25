import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import type { ToolContentRef, ToolResult, ToolResultPart } from '@/lib/types';

export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const CHUNK_BYTES = 128 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;

function Parts({ parts, renderText }: { parts: ToolResultPart[]; renderText: (text: string) => ReactNode }) {
  return parts.map((part, index) => {
    if (part?.kind === 'image' && IMAGE_TYPES.has(part.media_type) && typeof part.data_b64 === 'string') {
      return <img key={index} src={`data:${part.media_type};base64,${part.data_b64}`} alt="Tool result image" decoding="async" className="m-3 max-h-96 max-w-[calc(100%_-_1.5rem)] rounded-md object-contain" />;
    }
    if ((part?.kind === 'text' && typeof part.text === 'string') || part?.kind === 'json') {
      return <pre key={index} className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-content-code">
        {part.kind === 'text' ? renderText(part.text) : JSON.stringify(part.value, null, 2)}
      </pre>;
    }
    return <p key={index} className="px-3 py-2 text-xs text-muted-foreground">
      Unsupported tool result{part?.kind === 'unsupported' && typeof part.format === 'string' && part.format ? ` (${part.format})` : ''}.
    </p>;
  });
}

/** The whole result of a tool, which is stored beside the events when it is long. */
export async function readParts(sessionId: string, reference: ToolContentRef): Promise<ToolResultPart[]> {
  const { id, bytes } = reference;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_BYTES) throw new Error('Invalid tool result');
  const buffer = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += CHUNK_BYTES) {
    const chunk = await api.sessionToolContent(sessionId, id, bytes, offset);
    if (chunk.byteLength !== Math.min(CHUNK_BYTES, bytes - offset)) throw new Error('Incomplete tool result');
    buffer.set(new Uint8Array(chunk), offset);
  }
  const parts = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  if (!Array.isArray(parts) || !parts.length) throw new Error('Invalid tool result');
  return parts;
}

export function ToolResultContent({ result, sessionId, renderText }: {
  result: ToolResult;
  sessionId?: string;
  renderText: (text: string) => ReactNode;
}) {
  const [loaded, setLoaded] = useState<ToolResultPart[]>();
  const [status, setStatus] = useState<'loading' | 'unavailable'>();
  const parts = loaded ?? result.parts;
  if (parts?.length) return <div className="border-t border-border"><Parts parts={parts} renderText={renderText} /></div>;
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
    {result.content ? <Parts parts={[{ kind: 'text', text: result.content }]} renderText={renderText} /> : null}
    <div className="flex items-center gap-2 px-3 py-2">
      {sessionId ? <Button type="button" variant="outline" size="xs" aria-busy={status === 'loading'} disabled={status === 'loading'} onClick={() => void load()}>
        {status === 'loading' ? 'Loading result…' : 'Load full result'}
      </Button> : null}
      {!sessionId || status === 'unavailable' ? <p role="status" className="text-xs text-muted-foreground">Tool result unavailable.</p> : null}
    </div>
  </div>;
}

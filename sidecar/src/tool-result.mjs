import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const INLINE_BYTES = 32 * 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const PREVIEW_LENGTH = 2048;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function imagePart(media_type, data_b64) {
  return IMAGE_TYPES.has(media_type) && typeof data_b64 === 'string'
    ? { kind: 'image', media_type, data_b64 }
    : { kind: 'unsupported', format: 'image' };
}

function contentPart(block) {
  switch (block?.type) {
    case 'text':
    case 'inputText':
      if (typeof block.text === 'string') return { kind: 'text', text: block.text };
      break;
    case 'image':
      return imagePart(block.source?.media_type ?? block.mimeType, block.source?.data ?? block.data);
    case 'inputImage': {
      const url = block.imageUrl;
      const marker = typeof url === 'string' && url.startsWith('data:') ? url.indexOf(';base64,') : -1;
      return marker < 0 ? { kind: 'unsupported', format: 'image' }
        : imagePart(url.slice(5, marker), url.slice(marker + 8));
    }
  }
  return { kind: 'unsupported', format: typeof block?.type === 'string' ? block.type.slice(0, 80) : 'unknown' };
}

const isToolReference = (block) => block?.type === 'tool_reference' && typeof block.tool_name === 'string';

export function toolResult(content, structured) {
  // ToolSearch of Claude answers with the tools that it found.
  if (Array.isArray(content) && content.length && content.every(isToolReference)) {
    return { content: content.map(({ tool_name }) => tool_name).join('\n') };
  }
  const parts = Array.isArray(content) ? content.map(contentPart) : [];
  if (typeof content === 'string') parts.push({ kind: 'text', text: content });
  else if (content != null && !Array.isArray(content)) parts.push({ kind: 'json', value: content });
  if (structured !== undefined) parts.push({ kind: 'json', value: structured });
  if (!parts.length || (parts.length === 1 && parts[0].kind === 'text')) {
    return { content: parts[0]?.text ?? '' };
  }
  const contentPreview = parts.map((part) => {
    if (part.kind === 'text') return part.text;
    if (part.kind === 'json') return JSON.stringify(part.value, null, 2);
    return part.kind === 'image' ? '[image]' : `[Unsupported content: ${part.format}]`;
  }).join('\n');
  return { content: contentPreview.slice(0, PREVIEW_LENGTH), parts };
}

export function prepareToolResult(sessionDir, fields) {
  const { parts, content, ...other } = fields;
  const serialized = JSON.stringify(parts ?? [{ kind: 'text', text: content }]);
  const bytes = Buffer.byteLength(serialized);
  if (bytes <= INLINE_BYTES && Buffer.byteLength(content) <= INLINE_BYTES) return fields;

  const preview = content.slice(0, PREVIEW_LENGTH);
  if (bytes > MAX_BYTES) return {
    ...other, content: preview, parts: [
      { kind: 'text', text: preview }, { kind: 'unsupported', format: 'result exceeds the 8 MiB limit' },
    ],
  };
  const id = randomUUID().replaceAll('-', '');
  let file;
  let fd;
  try {
    const dir = path.join(fs.realpathSync(sessionDir), 'tool-results');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (fs.realpathSync(dir) !== dir) throw new Error('Invalid tool results directory');
    file = path.join(dir, id);
    fd = fs.openSync(file, 'wx', 0o600);
    fs.writeFileSync(fd, serialized);
    return { ...other, content: preview, content_ref: { id, bytes } };
  } catch {
    if (fd !== undefined) {
      try { fs.unlinkSync(file); } catch {}
    }
    return {
      ...other, content: preview, parts: [
        { kind: 'text', text: preview }, { kind: 'unsupported', format: 'result could not be saved' },
      ],
    };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

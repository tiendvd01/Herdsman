// Event log append-only NDJSON: {seq, ts, type, ...}. seq tăng dần và không reset khi resume.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { recordDiagnostic } from './diagnostics.mjs';

const CHUNK_BYTES = 64 * 1024;
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function logError(code, message) {
  return Object.assign(new Error(message), { code: `eventlog_${code}` });
}

function parseRecord(bytes, offset, terminated) {
  const corrupt = () => logError('corrupt', `Session history contains a damaged record at byte ${offset}. History may be incomplete.`);
  let text;
  try {
    text = utf8.decode(bytes);
  } catch {
    if (terminated) throw corrupt();
    // Decode the complete UTF-8 prefix to check whether the JSON was interrupted.
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: true });
    } catch {
      throw corrupt();
    }
    if (!text.trim()) throw corrupt();
  }
  if (!text.trim()) return { offset, terminated };
  let event;
  try {
    event = JSON.parse(text);
  } catch (error) {
    if (!terminated && (error.message === 'Unexpected end of JSON input' ||
        Number(error.message.match(/ at position (\d+) \(/)?.[1]) === text.length)) {
      return { offset, truncated: true };
    }
    throw corrupt();
  }
  if (Buffer.byteLength(text) !== bytes.length || !Number.isSafeInteger(event?.seq) ||
      event.seq <= 0 || typeof event.type !== 'string') throw corrupt();
  return { event, offset, terminated };
}

export class EventLog {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'events.ndjson');
    this.seq = 0;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let last;
    for (const record of this.#records()) {
      if (record.event) this.seq = record.event.seq;
      last = record;
    }
    try {
      if (last?.truncated) {
        fs.truncateSync(this.file, last.offset);
        recordDiagnostic(this.dir, 'runtime_history_repaired', this.seq);
      }
      else if (last && !last.terminated) fs.appendFileSync(this.file, '\n', { mode: 0o600 });
    } catch {
      throw logError('write', 'Could not repair the end of session history. Check storage access and try Resume again.');
    }
  }

  /** Ghi một event, trả về event đã gán seq. */
  append(type, fields = {}) {
    if (this.writeFailed) throw logError('write', 'Session history needs recovery before writing. Try Resume again.');
    const seq = this.seq + 1;
    const event = { seq, ts: Date.now(), type, ...fields };
    event.seq = seq;
    const bytes = Buffer.from(JSON.stringify(event) + '\n');
    if (bytes.length > MAX_RECORD_BYTES + 1) {
      throw logError('record_too_large', `Session history record ${seq} exceeds the supported size.`);
    }
    let fd;
    let offset;
    try {
      fd = fs.openSync(this.file, 'a', 0o600);
      offset = fs.fstatSync(fd).size;
      fs.writeFileSync(fd, bytes);
    } catch {
      if (offset !== undefined) {
        try { fs.ftruncateSync(fd, offset); } catch { this.writeFailed = true; }
      }
      recordDiagnostic(this.dir, 'runtime_event_write_failed', seq);
      throw logError('write', 'Could not save the session event. Check free space and storage access.');
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    this.seq = seq;
    return event;
  }

  /** Các event có seq > fromSeq, đọc từng record để không giữ toàn bộ lịch sử. */
  *readFrom(fromSeq = 0) {
    for (const { event } of this.#records()) {
      if (event && event.seq > fromSeq) yield event;
    }
  }

  *#records() {
    let fd;
    try {
      try { fd = fs.openSync(this.file, 'r'); } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }
      let offset = 0;
      let lastSeq = 0;
      let fragments = [];
      let size = 0;
      while (true) {
        const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
        const count = fs.readSync(fd, chunk, 0, chunk.length, null);
        if (!count) {
          if (size) {
            const record = parseRecord(Buffer.concat(fragments, size), offset, false);
            if (record.event && record.event.seq <= lastSeq) {
              throw logError('corrupt', `Session history contains an out-of-order record at byte ${offset}.`);
            }
            yield record;
          }
          return;
        }
        const bytes = chunk.subarray(0, count);
        let start = 0;
        while (start < count) {
          const newline = bytes.indexOf(10, start);
          const fragment = bytes.subarray(start, newline === -1 ? count : newline);
          size += fragment.length;
          if (size > MAX_RECORD_BYTES) {
            throw logError('record_too_large', `Session history record at byte ${offset} exceeds the supported size.`);
          }
          if (newline === -1) {
            fragments.push(fragment);
            break;
          }
          const recordBytes = fragments.length ? Buffer.concat([...fragments, fragment], size) : fragment;
          const record = parseRecord(recordBytes, offset, true);
          if (record.event) {
            if (record.event.seq <= lastSeq) {
              throw logError('corrupt', `Session history contains an out-of-order record at byte ${offset}.`);
            }
            lastSeq = record.event.seq;
          }
          offset += size + 1;
          fragments = [];
          size = 0;
          start = newline + 1;
          yield record;
        }
      }
    } catch (error) {
      if (error.code?.startsWith('eventlog_')) throw error;
      throw logError('read', 'Could not read session history. Check storage access and try again.');
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}

export function metadataError(code, message) {
  return Object.assign(new Error(message), { code });
}

export function readMeta(dir) {
  let text;
  try {
    text = fs.readFileSync(path.join(dir, 'meta.json'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw metadataError('metadata_read', 'Could not read session metadata. Check storage access and try Resume again.');
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text));
    const string = (key) => !Object.hasOwn(value, key) || (typeof value[key] === 'string' && !!value[key].trim());
    if (value && typeof value === 'object' && !Array.isArray(value)
        && ['engine_session_id', 'engine', 'provider_id', 'cwd', 'permission_mode'].every(string)
        && (value.model === null || string('model'))
        && (!Object.hasOwn(value, 'inherited_model') || typeof value.inherited_model === 'boolean')) return value;
  } catch {
    // Malformed JSON follows the same recovery path as invalid fields.
  }
  throw metadataError('metadata_corrupt', 'Session metadata is damaged. Resume to check recovery options.');
}

export function writeMeta(dir, meta) {
  const target = path.join(dir, 'meta.json');
  const staged = path.join(dir, `.meta-${randomUUID()}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(staged, JSON.stringify(meta, null, 2), { flag: 'wx', mode: 0o600 });
    fs.renameSync(staged, target);
  } catch {
    try { fs.unlinkSync(staged); } catch {}
    throw metadataError('metadata_write', 'Could not save session metadata. Check free space and storage permissions, then try Resume again.');
  }
}

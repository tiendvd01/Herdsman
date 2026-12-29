import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/index.mjs');

export const CLAUDE_SMOKE_MODEL = 'claude-haiku-4-5-20251001';

export function tmpDataDir() {
  // đường dẫn ngắn: giới hạn độ dài Unix socket trên macOS (104 byte)
  return fs.mkdtempSync(path.join('/tmp', 'hsa-'));
}

/** Puts a copy of a stand-in for a CLI into a folder, as a program without an extension, like the real one. */
export function fakeCli(dir, name) {
  const binary = path.join(dir, name);
  fs.writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" "${binary}.mjs" "$@"\n`, { mode: 0o700 });
  fs.copyFileSync(fileURLToPath(new URL(`./fixtures/fake-${name}.mjs`, import.meta.url)), `${binary}.mjs`);
  return binary;
}

/** The launch file of a provider, as the app writes it for one start. */
export function launchFile(dir, launch, mode = 0o600) {
  const file = path.join(dir, 'provider-launch.json');
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, typeof launch === 'string' ? launch : JSON.stringify({ args: [], env: {}, unset: [], ...launch }));
  fs.chmodSync(file, mode);
  return file;
}

export async function startSidecar({ dataDir, sid = 's1', mode = 'ask', engine = 'echo', inheritedModel, binary, providerId, providerFile, cwd = os.tmpdir(), projectSkillsPlugin, projectSkillsWarning, mcpServersFile, mcpDeniedFile, herdsmanMcp, conductor, sideChat, compactAhead, model, pathEnv, env, stdin = 'ignore' } = {}) {
  fs.rmSync(path.join(dataDir, 'sock', `${sid}.sock`), { force: true }); // socket cũ của tiến trình đã chết
  const args = [ENTRY, '--session', sid, '--cwd', cwd, '--engine', engine, '--permission-mode', mode, '--data-dir', dataDir];
  if (projectSkillsPlugin) args.push('--project-skills-plugin', projectSkillsPlugin);
  if (projectSkillsWarning) args.push('--project-skills-warning', projectSkillsWarning);
  if (mcpServersFile) args.push('--mcp-servers-file', mcpServersFile);
  if (mcpDeniedFile) args.push('--mcp-denied-file', mcpDeniedFile);
  if (herdsmanMcp || conductor) args.push('--herdsman-mcp');
  if (conductor) args.push('--conductor');
  if (sideChat) args.push('--side-chat');
  if (compactAhead) args.push('--compact-ahead');
  if (binary) args.push('--binary', binary);
  if (providerId) args.push('--provider-id', providerId);
  if (providerFile) args.push('--provider-file', providerFile);
  if (inheritedModel) args.push('--model', inheritedModel, '--inherited-model');
  else if (model) args.push('--model', model);
  if (pathEnv) args.push('--path', pathEnv);
  const child = spawn(process.execPath, args, {
    env: env ?? process.env,
    stdio: [stdin, 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const sock = path.join(dataDir, 'sock', `${sid}.sock`);
  let ready = false;
  for (let i = 0; i < 100 && child.exitCode === null && child.signalCode === null; i++) {
    if (fs.existsSync(sock)) {
      ready = await new Promise((resolve) => {
        const probe = net.createConnection(sock);
        probe.once('connect', () => {
          probe.destroy();
          resolve(true);
        });
        probe.once('error', () => resolve(false));
      });
      if (ready) break;
    }
    await new Promise((r) => setTimeout(r, 30));
  }
  if (!ready) {
    child.kill('SIGKILL');
    throw new Error('sidecar không mở socket: ' + stderr);
  }
  return {
    child,
    sock,
    stop: () =>
      new Promise((r) => {
        if (child.exitCode !== null || child.signalCode !== null) return r();
        child.once('exit', r);
        child.kill('SIGKILL');
      }),
  };
}

export class Client {
  static connect(sockPath) {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(sockPath, () => resolve(new Client(sock)));
      sock.once('error', reject);
    });
  }
  constructor(sock) {
    this.sock = sock;
    this.events = [];
    this.waiters = [];
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        this.events.push(JSON.parse(line));
        this.#check();
      }
    });
    this.closed = new Promise((r) => sock.on('close', r));
  }
  send(obj) {
    this.sock.write(JSON.stringify(obj) + '\n');
  }
  #check() {
    for (const w of [...this.waiters]) {
      const ev = this.events.find(w.pred);
      if (ev) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(ev);
      }
    }
  }
  waitFor(pred, ms = 5000) {
    const found = this.events.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout chờ event')), ms);
      this.waiters.push({ pred, resolve: (e) => (clearTimeout(t), resolve(e)) });
    });
  }
  async hello() {
    this.send({ cmd: 'hello', proto: 1 });
    return this.waitFor((e) => e.type === 'hello');
  }
  async subscribe(fromSeq = 0) {
    this.send({ cmd: 'subscribe', from_seq: fromSeq });
    return this.waitFor((e) => e.type === 'live');
  }
  close() {
    this.sock.end();
  }
}

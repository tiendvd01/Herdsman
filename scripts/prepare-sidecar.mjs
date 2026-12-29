import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

if (!['darwin', 'linux'].includes(process.platform)) process.exit(0);

const root = fileURLToPath(new URL('../', import.meta.url));
const target = path.join(root, 'src-tauri/target');
const arch = process.env.TAURI_ENV_ARCH ?? process.arch;
const nodeArch = { aarch64: 'arm64', arm64: 'arm64', x86_64: 'x64', x64: 'x64' }[arch];
if (!nodeArch) throw new Error(`Unsupported installer architecture: ${arch}`);

mkdirSync(target, { recursive: true });
const staging = mkdtempSync(path.join(target, 'installer-'));
try {
  const deployed = path.join(staging, 'sidecar');
  execFileSync('pnpm', ['--filter', 'herdsman-agent', '--config.node-linker=hoisted',
    '--config.cpu=' + nodeArch, 'deploy', '--legacy', '--prod', '--no-optional', '--frozen-lockfile', deployed],
  { cwd: root, stdio: 'inherit' });
  const destination = path.join(target, 'installer-sidecar');
  rmSync(destination, { recursive: true, force: true });
  renameSync(deployed, destination);
  // The fake engine is for `pnpm tauri dev` and tests: the app that is built has no such agent.
  rmSync(path.join(destination, 'src/providers/echo'), { recursive: true, force: true });
} finally {
  rmSync(staging, { recursive: true, force: true });
}

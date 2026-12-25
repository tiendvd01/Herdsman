// What the app hands over for one start: files with secrets, and the program and the environment of a provider.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

/** Reads a private file that is meant for one start. It is deleted first, so that no failure can leave it behind. */
export function readPrivateFile(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    fs.unlinkSync(file);
    if (!stat.isFile() || stat.mode & 0o077 || Date.now() - stat.mtimeMs > 15 * 60_000) {
      throw new Error('Invalid launch file');
    }
    const value = JSON.parse(fs.readFileSync(fd, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid launch file');
    return value;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Gives this process the environment of a provider. `unset` comes first, so it cannot take away what the provider sets.
 * In it, a name that ends in * stands for all names that begin like it.
 */
export function applyLaunch({ args, env, unset }) {
  const texts = (values) => Array.isArray(values) && values.every((value) => typeof value === 'string');
  if (!texts(args) || !texts(unset) || !env || typeof env !== 'object' || !texts(Object.values(env))) {
    throw new Error('Invalid launch');
  }
  for (const name of Object.keys(process.env)) {
    if (unset.some((entry) => entry.endsWith('*') ? name.startsWith(entry.slice(0, -1)) : name === entry)) delete process.env[name];
  }
  Object.assign(process.env, env);
}

/** What a program has written for a terminal, without control sequences. */
export const plainText = (output) => stripVTControlCharacters(output).replace(/\r+\n?/g, '\n').trim();

export const startError = (binary) => new Error(`Could not start ${binary}. Check that the program is there and can be run.`);

/** Runs a CLI to its end. There is no time limit on purpose: a CLI that is stopped while it renews its sign-in can lose it. */
export function run(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; output += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    child.once('error', () => reject(startError(binary)));
    child.once('close', (code) => resolve({ code, stdout, output: plainText(output) }));
  });
}

#!/usr/bin/env node
// One question to a provider outside of a session. Usage: node src/probe.mjs <engine> <action> [argument]
// The launch { path, binary, args, env, unset } comes on stdin, or for `login` in the private file that the argument names.
// stdout gets the answer as one JSON value. When it fails, the last line on stderr is the reason and the exit code is 1.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { applyLaunch, readPrivateFile, run, startError } from './launch.mjs';
import { loadProvider } from './providers/index.mjs';

const [engine, action, argument] = process.argv.slice(2);
const reason = (error) => String(error?.message || error).replace(/\s+/g, ' ').trim();

async function readLaunch() {
  try {
    const launch = action === 'login' ? readPrivateFile(argument) : JSON.parse(await text(process.stdin));
    if (launch.path) process.env.PATH = launch.path;
    applyLaunch(launch);
    // `chosen` stays empty when the app names no program, so that an agent can look for its own as in a session.
    return { binary: launch.binary ?? engine, chosen: launch.binary, args: launch.args, cwd: process.cwd() };
  } catch {
    // What a parser says can quote the text, which holds secrets.
    throw new Error('Could not read the settings of the provider. Try again.');
  }
}

async function readVersion(binary) {
  const { stdout, output } = await run(binary, ['--version']);
  const version = /\d+\.\d+\.\d+[\w.+-]*/.exec(stdout)?.[0];
  if (!version) throw new Error(`Could not read the version of ${binary}. ${output.split('\n').at(-1)}`);
  return version;
}

async function newestVersion(release) {
  const response = await fetch(`https://registry.npmjs.org/${release}`, { signal: AbortSignal.timeout(5000) });
  const { version } = await response.json();
  return typeof version === 'string' ? version : null;
}

/** Asks for everything at once. A part that fails does not take the others with it. `newest` waits for the network. */
async function status(launch, probes, newest) {
  const [version, account, latest] = await Promise.allSettled([
    readVersion(launch.binary), probes.account(launch), newest ? newestVersion(probes.release) : null,
  ]);
  const { plan, ...found } = account.value ?? { signed_in: null, account: null, method: null, home: null };
  const failed = [version, account].find((part) => part.status === 'rejected');
  return {
    version: version.value ?? null, newest: latest.value ?? null, ...found,
    plan: plan ? plan[0].toUpperCase() + plan.slice(1).replaceAll('_', ' ') : null,
    problem: failed ? reason(failed.reason) : null,
  };
}

async function update({ binary }) {
  const { code, output } = await run(binary, ['update']);
  return { ok: code === 0, output: output.slice(-4000) };
}

/** Gives the terminal to the CLI, which may open a browser or ask for a code. */
async function login({ binary }, probes) {
  const child = spawn(binary, probes.login, { stdio: 'inherit' });
  // Ctrl+C reaches both, and the CLI decides what it means. When the terminal closes, both have to end.
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
  const [code] = await once(child, 'exit').catch(() => { throw startError(binary); });
  process.exitCode = code ?? 1;
}

try {
  const launch = await readLaunch();
  const { probes } = await loadProvider(engine);
  const actions = {
    ...probes, update,
    // The check before a start only needs the account.
    status: (_, argument) => status(launch, probes, argument !== 'quick'),
    login: () => login(launch, probes),
  };
  if (!probes || typeof actions[action] !== 'function') throw new Error(`The agent "${engine}" does not answer "${action}".`);
  const answer = await actions[action](launch, argument);
  if (answer !== undefined) console.log(JSON.stringify(answer));
} catch (error) {
  console.error(reason(error));
  process.exitCode = 1;
}

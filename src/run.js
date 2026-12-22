import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

const WINDOWS_EXTENSIONS = ['.com', '.exe', '.bat', '.cmd'];

/** Runs a command on this terminal and resolves to its exit code. */
export async function run(command, args, env) {
  // Ctrl+C reaches the child too; let it decide how to stop, then report its exit code.
  const ignore = () => {};
  process.on('SIGINT', ignore);
  try {
    const { code } = await start(command, args, env, 'inherit');
    return code;
  } finally {
    process.off('SIGINT', ignore);
  }
}

/** Runs a command without a terminal and resolves to `{ code, stdout, stderr }`. */
export function capture(command, args, env, timeout = 60_000) {
  return start(command, args, env, ['ignore', 'pipe', 'pipe'], timeout);
}

async function start(command, args, env, stdio, timeout) {
  const target = resolveCommand(command, args, env);
  const child = spawn(target.file, target.args, {
    env, stdio, timeout, windowsVerbatimArguments: target.verbatim ?? false,
  });
  const output = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) {
    child[name]?.setEncoding('utf8').on('data', (chunk) => { output[name] += chunk; });
  }
  let code, signal;
  try {
    [code, signal] = await once(child, 'close');
  } catch (error) {
    throw new UserError(`could not run ${command}: ${error.message}`);
  }
  return { code: code ?? 128 + (os.constants.signals[signal] ?? 0), ...output };
}

/** Works out what to start, because Node can't start Windows .cmd files directly. */
export function resolveCommand(command, args, env, platform = process.platform) {
  if (platform !== 'win32') return { file: command, args };

  const file = findOnWindows(command, env);
  if (!file) throw new UserError(`command not found: ${command}`);
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args };

  // Commands installed by npm are .cmd files that only start a script with Node.
  // Starting the script ourselves passes every argument through unchanged.
  const script = fs.readFileSync(file, 'utf8').match(/"%_prog%"\s+"%dp0%\\([^"]+\.[cm]?js)"\s+%\*/)?.[1];
  if (script) {
    return { file: process.execPath, args: [path.join(path.dirname(file), script), ...args] };
  }

  // Any other batch file goes through cmd.exe, where quotes protect everything except these.
  const unsafe = args.find((arg) => /["%\r\n]/.test(arg));
  if (unsafe !== undefined) {
    throw new UserError(`${path.basename(file)} is a batch file, so it can't safely receive the argument ${JSON.stringify(unsafe)}`);
  }
  const quoted = [file, ...args].map((arg) => `"${arg.replace(/\\+$/, '$&$&')}"`).join(' ');
  return { file: env.ComSpec || 'cmd.exe', args: ['/d', '/v:off', '/s', '/c', `"${quoted}"`], verbatim: true };
}

function findOnWindows(command, env) {
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
  const dirs = /[\\/]/.test(command) ? ['.'] : (env[pathKey] ?? '').split(';').filter(Boolean);
  const hasExtension = WINDOWS_EXTENSIONS.includes(path.extname(command).toLowerCase());
  const names = hasExtension ? [command] : WINDOWS_EXTENSIONS.map((ext) => command + ext);
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.resolve(dir.replace(/^"|"$/g, ''), name);
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
  }
  return undefined;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UserError } from './errors.js';

export const BINDING_FILE = '.alterego.json';

/** Where accounts live. Holds names and login folders; alterego itself never reads a token. */
export function homeDir(env = process.env) {
  return env.ALTEREGO_HOME || path.join(os.homedir(), '.alterego');
}

export function accountDir(home, provider, name) {
  return path.join(home, 'accounts', provider, name);
}

export function loadState(home) {
  const state = readJson(path.join(home, 'profiles.json'));
  return { version: 1, accounts: {}, profiles: {}, ...state };
}

/** Written to a temporary file first, so a crash can't leave a half-written one. */
export function saveState(home, state) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, 'profiles.json');
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
}

/** The nearest binding at or above `cwd`: `{ profile, file }`, or undefined. */
export function findBinding(cwd) {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    const file = path.join(dir, BINDING_FILE);
    const binding = readJson(file);
    if (binding) {
      if (typeof binding.profile !== 'string') {
        throw new UserError(`${file} must contain {"profile": "<name>"}`);
      }
      return { profile: binding.profile, file };
    }
    if (dir === path.dirname(dir)) return undefined;
  }
}

export function writeBinding(cwd, profile) {
  const file = path.join(cwd, BINDING_FILE);
  fs.writeFileSync(file, `${JSON.stringify({ profile }, null, 2)}\n`);
  return file;
}

function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Reported below, together with valid JSON of the wrong shape.
  }
  throw new UserError(`${file} is not a valid JSON object; fix or remove it`);
}

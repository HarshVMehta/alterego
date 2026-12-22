import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { UserError } from './errors.js';
import { PROVIDERS, profileEnv, providerForCommand } from './providers.js';
import { capture, run } from './run.js';
import { accountDir, findBinding, homeDir, loadState, saveState, writeBinding } from './store.js';

const HELP = `alterego - run any command as the right account, without logging out

  alterego exec <profile> [--] <command...>   Run one command as a profile
  alterego whoami <profile>                   Ask each service who is really logged in
  alterego list [--json]                      Show accounts and profiles
  alterego bind <profile>                     Only allow this profile in this folder

  alterego add <provider> <name>              Log in to an account once (opens a browser)
       [--git-name <name>] [--git-email <email>]   Commit identity, for github
  alterego profile <name> [--vercel <account>] [--render <account>] [--github <account>]
                                              Choose which accounts a profile uses
  alterego remove <provider> <name> --yes     Delete a saved login

Providers: ${Object.keys(PROVIDERS).join(', ')}
Use "." as the profile to mean the one this folder is bound to.
exec refuses a profile that doesn't match the folder; "exec --force" overrides that.
`;

const COMMANDS = { exec, whoami, list, bind, add, profile, remove };

/** Runs one alterego command and resolves to its exit code. */
export async function main(argv) {
  const [name, ...args] = argv;
  try {
    if (!name || ['help', '--help', '-h'].includes(name)) {
      process.stdout.write(HELP);
      return 0;
    }
    if (['version', '--version', '-v'].includes(name)) {
      const manifest = fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8');
      console.log(JSON.parse(manifest).version);
      return 0;
    }
    if (!Object.hasOwn(COMMANDS, name)) throw new UserError(`unknown command "${name}"; run: alterego help`);
    const home = homeDir();
    return (await COMMANDS[name](args, { home, state: loadState(home) })) ?? 0;
  } catch (error) {
    if (!(error instanceof UserError) && !error.code?.startsWith('ERR_PARSE_ARGS')) throw error;
    log(error.message);
    return 1;
  }
}

async function exec(args, { home, state }) {
  const rest = [...args];
  const force = rest[0] === '--force' && Boolean(rest.shift());
  const requested = rest.shift();
  // PowerShell removes the first "--" before alterego sees it, so it is optional.
  if (rest[0] === '--') rest.shift();
  const [command, ...commandArgs] = rest;
  if (!requested || !command) throw new UserError('usage: alterego exec [--force] <profile> -- <command...>');

  const name = resolveProfile(state, requested);
  const binding = findBinding(process.cwd());
  if (binding && binding.profile !== name && !force) {
    throw new UserError(`this folder is bound to "${binding.profile}" (${binding.file}), not "${name}"; nothing was run`);
  }

  const provider = providerForCommand(command);
  if (provider && !state.profiles[name][provider]) {
    throw new UserError(`profile "${name}" has no ${provider} account; run: alterego add ${provider} ${name}`);
  }
  log(`running as ${name} (${describe(state, name)})`);
  return run(command, commandArgs, profileEnv(process.env, profileAccounts(home, state, name)));
}

async function whoami(args, { home, state }) {
  const [requested] = positionals(args, 1, 'whoami <profile>');
  const name = resolveProfile(state, requested);
  const accounts = profileAccounts(home, state, name);
  const env = profileEnv(process.env, accounts);

  const results = await Promise.all(Object.entries(accounts).map(async ([provider, { account }]) => {
    try {
      const { user } = await askWho(provider, env);
      if (user === account.user) return { ok: true, line: `${provider}: ${user}` };
      return { ok: false, line: `${provider}: WRONG ACCOUNT, logged in as ${user}, expected ${account.user}` };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      const signIn = `to sign in again, run: alterego add ${provider} ${state.profiles[name][provider]}`;
      return { ok: false, line: `${provider}: ${error.message}\n  ${signIn}` };
    }
  }));
  for (const { line } of results) console.log(line);
  return results.every(({ ok }) => ok) ? 0 : 1;
}

function list(args, { state }) {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const bound = findBinding(process.cwd())?.profile ?? null;
  if (values.json) {
    console.log(JSON.stringify({ bound, profiles: state.profiles, accounts: state.accounts }, null, 2));
    return;
  }
  const names = Object.keys(state.profiles);
  if (names.length === 0) console.log('No accounts yet. Start with: alterego add vercel personal');
  for (const name of names) {
    console.log(`${name}${name === bound ? ' (bound to this folder)' : ''}: ${describe(state, name)}`);
  }
}

function bind(args, { state }) {
  const [requested] = positionals(args, 1, 'bind <profile>');
  requireProfile(state, requested);
  console.log(`Bound to "${requested}" in ${writeBinding(process.cwd(), requested)}`);
}

async function add(args, { home, state }) {
  const { values, positionals: names } = parseArgs({
    args,
    allowPositionals: true,
    options: { 'git-name': { type: 'string' }, 'git-email': { type: 'string' } },
  });
  const [id, name] = positionals(names, 2, 'add <provider> <name>');
  const provider = requireProvider(id);
  requireValidName(name);

  const dir = accountDir(home, id, name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The commit identity isn't known until the login has finished.
  const accounts = { [id]: { dir, account: { gitName: '', gitEmail: '' } } };
  const env = profileEnv(process.env, accounts);
  log(`sign in as the "${name}" ${id} account when the browser opens`);
  const code = await run(provider.cli, provider.login, { ...env, ...provider.loginEnv?.(dir) });
  if (code !== 0) throw new UserError(`${id} login did not finish (exit code ${code}); nothing was saved`);

  const account = await askWho(id, env);
  if (values['git-name']) account.gitName = values['git-name'];
  if (values['git-email']) account.gitEmail = values['git-email'];

  // The browser may still be signed in to another account, which is easy to miss.
  const existing = Object.entries(state.accounts[id] ?? {});
  const twin = existing.find(([other, { user }]) => other !== name && user === account.user);
  if (twin) log(`WARNING: "${twin[0]}" is also ${account.user}. If that's wrong, switch account in the browser and add again.`);

  state.accounts[id] = { ...state.accounts[id], [name]: account };
  // An account belongs to the profile of the same name unless that profile already chose another.
  state.profiles[name] = { [id]: name, ...state.profiles[name] };
  saveState(home, state);
  console.log(`Saved ${id} account "${name}": ${account.user}`);
  if (account.gitEmail) console.log(`Commits will use: ${account.gitName} <${account.gitEmail}>`);
}

function profile(args, { home, state }) {
  const options = Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, { type: 'string' }]));
  const { values, positionals: names } = parseArgs({ args, allowPositionals: true, options });
  const [name] = positionals(names, 1, 'profile <name> [--vercel <account>] ...');
  requireValidName(name);
  if (Object.keys(values).length === 0) throw new UserError('name at least one account, e.g. --github work');
  for (const [id, account] of Object.entries(values)) requireAccount(state, id, account);

  state.profiles[name] = { ...state.profiles[name], ...values };
  saveState(home, state);
  console.log(`${name}: ${describe(state, name)}`);
}

function remove(args, { home, state }) {
  const { values, positionals: names } = parseArgs({
    args, allowPositionals: true, options: { yes: { type: 'boolean' } },
  });
  const [id, name] = positionals(names, 2, 'remove <provider> <name> --yes');
  requireProvider(id);
  requireAccount(state, id, name);
  if (!values.yes) throw new UserError(`this deletes the saved ${id} login "${name}"; add --yes to confirm`);

  delete state.accounts[id][name];
  for (const [profileName, accounts] of Object.entries(state.profiles)) {
    if (accounts[id] === name) delete accounts[id];
    if (Object.keys(accounts).length === 0) delete state.profiles[profileName];
  }
  saveState(home, state);
  fs.rmSync(accountDir(home, id, name), { recursive: true, force: true });
  console.log(`Removed ${id} account "${name}"`);
  // Not logged out for the user: the keyring entry is shared with their normal gh login.
  if (id === 'github') console.log('gh may still keep its token in the system keyring.');
}

/** Asks the service itself which account a login belongs to. */
async function askWho(id, env) {
  const provider = PROVIDERS[id];
  const { code, stdout } = await capture(provider.cli, provider.whoami, env);
  if (code !== 0) {
    throw new UserError(`could not confirm the ${id} login; it may have expired (${provider.cli} exit code ${code})`);
  }
  let account;
  try {
    account = provider.parseUser(stdout);
  } catch {
    // Handled below: unreadable output means the account is unknown.
  }
  if (!account?.user) throw new UserError(`could not read the ${id} account name from "${provider.cli}"`);
  return account;
}

function profileAccounts(home, state, name) {
  return Object.fromEntries(Object.entries(state.profiles[name]).map(([id, accountName]) => {
    requireProvider(id);
    requireAccount(state, id, accountName);
    return [id, { dir: accountDir(home, id, accountName), account: state.accounts[id][accountName] }];
  }));
}

function resolveProfile(state, requested) {
  let name = requested;
  if (requested === '.') {
    name = findBinding(process.cwd())?.profile;
    if (!name) throw new UserError('this folder is not bound to a profile; run: alterego bind <profile>');
  }
  requireProfile(state, name);
  return name;
}

function describe(state, name) {
  return Object.entries(state.profiles[name])
    .map(([id, account]) => `${id}=${state.accounts[id]?.[account]?.user ?? 'missing'}`)
    .join(', ');
}

function requireProfile(state, name) {
  if (Object.hasOwn(state.profiles, name)) return;
  const known = Object.keys(state.profiles).join(', ') || 'none yet';
  throw new UserError(`no profile "${name}"; profiles: ${known}`);
}

function requireProvider(id) {
  if (Object.hasOwn(PROVIDERS, id)) return PROVIDERS[id];
  throw new UserError(`unknown provider "${id}"; choose from: ${Object.keys(PROVIDERS).join(', ')}`);
}

function requireAccount(state, id, name) {
  if (Object.hasOwn(state.accounts[id] ?? {}, name)) return;
  throw new UserError(`no ${id} account "${name}"; run: alterego add ${id} ${name}`);
}

// Names become folder names, so they must also be safe on Windows.
function requireValidName(name) {
  if (/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(name)) return;
  throw new UserError(`"${name}" is not a valid name; use lowercase letters, digits, "-" and "_"`);
}

function positionals(args, count, usage) {
  if (args.length !== count || args.some((arg) => arg.startsWith('-'))) {
    throw new UserError(`usage: alterego ${usage}`);
  }
  return args;
}

function log(message) {
  console.error(`alterego: ${message}`);
}

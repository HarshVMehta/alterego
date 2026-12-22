import path from 'node:path';

// Sent in place of a real token when a profile has no account for a provider.
// The provider rejects it, so the command fails instead of silently using
// whichever account this machine is normally logged in to.
const NO_ACCOUNT = 'alterego_no_account';

const HTTPS_GITHUB = 'https://github.com';

/**
 * Each provider describes how one CLI is pointed at one account:
 *   commands  executables that need an account from this provider
 *   clear     inherited variables that would override the chosen account
 *   env       variables that select the login stored in `dir`
 *   blocked   variables that make the CLI fail when the profile has no account
 *   login     arguments for the CLI's own login
 *   whoami    arguments that ask the service who is logged in
 *   parseUser reads the account details from that output
 */
export const PROVIDERS = {
  vercel: {
    cli: 'vercel',
    commands: ['vercel', 'vc'],
    clear: ['VERCEL_TOKEN', 'VERCEL_AUTH_TOKEN'],
    // Unlike `vercel -Q <dir>`, this also reaches a vercel started by `npm run deploy`.
    env: (dir) => ({ XDG_DATA_HOME: dir }),
    blocked: () => ({ VERCEL_TOKEN: NO_ACCOUNT }),
    login: ['login'],
    whoami: ['whoami'],
    parseUser: (output) => ({ user: output.trim() }),
  },

  render: {
    cli: 'render',
    commands: ['render'],
    clear: ['RENDER_API_KEY', 'RENDER_CLI_CONFIG_PATH', 'RENDER_WORKSPACE'],
    env: (dir) => ({ RENDER_CLI_CONFIG_DIR: dir }),
    blocked: () => ({ RENDER_API_KEY: NO_ACCOUNT }),
    login: ['login'],
    whoami: ['whoami', '-o', 'text'],
    parseUser: (output) => ({ user: output.match(/^Email:\s*(\S+)/m)?.[1] }),
  },

  github: {
    cli: 'gh',
    commands: ['gh', 'git'],
    clear: [
      'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST',
      'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL',
    ],
    env: (dir, account) => ({
      GH_CONFIG_DIR: dir,
      ...gitEnv([
        [`credential.${HTTPS_GITHUB}.helper`, '!gh auth git-credential'],
        ['user.name', account.gitName],
        ['user.email', account.gitEmail],
      ]),
    }),
    blocked: () => ({ GH_TOKEN: NO_ACCOUNT, ...gitEnv([]) }),
    login: ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'],
    // `gh auth login` can add itself to the global git config; keep that inside the account.
    loginEnv: (dir) => ({ GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig') }),
    whoami: ['api', 'user'],
    parseUser: (output) => {
      const { login, id, name } = JSON.parse(output);
      return {
        user: login,
        gitName: name || login,
        gitEmail: `${id}+${login}@users.noreply.github.com`,
      };
    },
  },
};

/**
 * Git settings passed through the environment, which outrank every config file.
 * Always drops the saved GitHub credentials and sends SSH remotes over HTTPS, so
 * neither the credential manager nor an SSH key can push as another account.
 */
function gitEnv(settings) {
  const all = [
    [`credential.${HTTPS_GITHUB}.helper`, ''],
    [`url.${HTTPS_GITHUB}/.insteadOf`, 'git@github.com:'],
    [`url.${HTTPS_GITHUB}/.insteadOf`, 'ssh://git@github.com/'],
    ...settings,
  ];
  const env = { GIT_CONFIG_COUNT: String(all.length), GIT_TERMINAL_PROMPT: '0' };
  all.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

/** The provider name that `command` (a name or a path) belongs to, if any. */
export function providerForCommand(command) {
  const name = path.win32.basename(command).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  return Object.keys(PROVIDERS).find((id) => PROVIDERS[id].commands.includes(name));
}

/**
 * The environment for running a command as a profile.
 * `accounts` maps a provider name to `{ dir, account }`.
 */
export function profileEnv(base, accounts) {
  const env = { ...base };
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    unset(env, provider.clear);
    const chosen = accounts[id];
    const added = chosen ? provider.env(chosen.dir, chosen.account) : provider.blocked();
    unset(env, Object.keys(added));
    Object.assign(env, added);
  }
  return env;
}

// Windows treats Path and PATH as one variable, but a copied env object does not.
function unset(env, names) {
  const wanted = new Set(names.map((name) => name.toUpperCase()));
  for (const key of Object.keys(env)) {
    if (wanted.has(key.toUpperCase())) delete env[key];
  }
}

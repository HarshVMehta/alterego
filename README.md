# alterego

Run any command as the right Vercel, Render or GitHub account, without logging out.

```
alterego exec acme -- vercel deploy --prod
alterego exec personal -- git push
```

You log in to each account once. After that, every command names the account it
runs as, so nothing is left switched to the wrong one. That also makes it safe
for coding agents such as Claude Code, which start a new shell for each command.

## Install

Needs Node 22 or newer, plus the CLIs you use (`vercel`, `render`, `gh`).

```
git clone https://github.com/HarshVMehta/alterego.git
cd alterego
npm link
```

## Set up

```
alterego add vercel personal
alterego add vercel acme
alterego add github work
alterego profile acme --github work
```

`add` opens the provider's own login. Check which account the browser is signed
in to before you approve. `add` also creates a profile with the same name;
`profile` changes which accounts a profile uses.

In a client's repo, run `alterego bind acme`. This writes `.alterego.json`, and
from then on `exec` refuses any other profile in that folder. Use `.` to mean the
bound profile: `alterego exec . -- vercel deploy`.

Run `alterego help` for every command.

## How it works

Each account has its own login folder in `~/.alterego/accounts`. `exec` points
the CLIs at those folders through environment variables, for that one command:

| Provider | Variable |
|---|---|
| Vercel | `XDG_DATA_HOME` |
| Render | `RENDER_CLI_CONFIG_DIR` |
| GitHub | `GH_CONFIG_DIR`, plus git settings for the credentials, name and email |

Scripts started by the command inherit them, so `npm run deploy` works too. If a
profile has no account for a provider, that provider's CLI fails instead of using
your normal login. SSH remotes on github.com are sent over HTTPS, so an SSH key
can't push as someone else.

alterego never reads or stores a token. The CLIs keep them where they normally
would: in the login folder, or in the system keyring for `gh`. Treat
`~/.alterego` as private, and don't copy it to another machine.

## Limits

- The folder check covers the current folder. It doesn't look at
  `vercel --cwd` or `git -C`, and an explicit `vercel --token` still wins.
- Other tools also read `XDG_DATA_HOME`. pnpm, for example, may use a separate
  package store, so run installs without `alterego`.
- Only github.com is supported, not GitHub Enterprise.
- `remove` deletes the local login. To revoke it, use the provider's website.

## Instructions for Claude Code

Add this to `~/.claude/CLAUDE.md`:

```markdown
## Accounts: use alterego
- To act as a specific Vercel, Render or GitHub account, run
  `alterego exec <profile> -- <command>`. Run `alterego list` to see the profiles.
- Never run `vercel login/logout`, `render login/logout`, `gh auth login/logout`
  or `gh auth switch` to change accounts.
- Before a production deploy or a push, run `alterego whoami <profile>` and stop
  if it fails.
- If it isn't clear which profile to use, ask. Never use `--force` unless I say so.
- If a login is missing or expired, run `alterego add <provider> <name>` and ask
  me to sign in in the browser.
```

## Tests

```
npm test
```

The tests use fake CLIs and temporary folders, so they never touch real logins.

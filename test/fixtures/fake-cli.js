// Stands in for vercel, render and gh. Like the real ones, it keeps its login in
// the folder its environment points at, and a token variable beats that login.
import fs from 'node:fs';
import path from 'node:path';

const [cli, ...args] = process.argv.slice(2);
const { env } = process;
const [dir, token] = {
  vercel: [env.XDG_DATA_HOME, env.VERCEL_TOKEN],
  render: [env.RENDER_CLI_CONFIG_DIR, env.RENDER_API_KEY],
  gh: [env.GH_CONFIG_DIR, env.GH_TOKEN],
}[cli];
const file = path.join(dir ?? env.FAKE_DEFAULT_DIR, `${cli}-login`);
const user = token ? `token:${token}` : fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;

const line = args.join(' ');
if (line === 'login' || line.startsWith('auth login')) {
  if (env.FAKE_LOGIN_FAILS) process.exit(3);
  fs.writeFileSync(file, env.FAKE_LOGIN_AS);
} else if (line.startsWith('auth git-credential')) {
  if (user) console.log(`username=${user}\npassword=secret-of-${user}`);
} else if (args[0] === 'exit') {
  process.exit(Number(args[1]));
} else if (args[0] === 'deploy') {
  console.log(JSON.stringify({ user, args }));
} else if (!user || token) {
  console.error('not logged in');
  process.exit(1);
} else if (line === 'api user') {
  console.log(JSON.stringify({ login: user, id: 42, name: null }));
} else if (cli === 'render') {
  console.log(`Name: Someone\nEmail: ${user}\nID: usr-1`);
} else {
  console.log(user);
}

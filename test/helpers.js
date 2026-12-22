import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/alterego.js', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-cli.js', import.meta.url));

/** A throwaway home, project folder and set of fake CLIs, deleted when the test ends. */
export function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alterego-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [bin, home, project, defaults] = ['bin', 'home', 'project', 'defaults'].map((name) => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    return dir;
  });

  for (const cli of ['vercel', 'render', 'gh']) {
    // The account this machine is "normally" logged in to; no test may ever reach it.
    fs.writeFileSync(path.join(defaults, `${cli}-login`), 'MACHINE-DEFAULT');
    fs.writeFileSync(path.join(bin, `${cli}.js`),
      `process.argv.splice(2, 0, '${cli}');\nimport(${JSON.stringify(new URL(`file:///${FAKE.replaceAll('\\', '/').replace(/^\//, '')}`).href)});\n`);
    fs.writeFileSync(path.join(bin, `${cli}.cmd`), `@"%_prog%"  "%dp0%\\${cli}.js" %*\r\n`);
    fs.writeFileSync(path.join(bin, cli), `#!/bin/sh\nexec node "$(dirname "$0")/${cli}.js" "$@"\n`, { mode: 0o755 });
  }

  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH');
  const env = {
    ...process.env,
    [pathKey]: bin + path.delimiter + process.env[pathKey],
    ALTEREGO_HOME: home,
    FAKE_DEFAULT_DIR: defaults,
  };

  return {
    root, bin, home, project, env,
    /** Runs alterego in the project folder. */
    alterego(args, { env: extra, cwd = project } = {}) {
      const result = spawnSync(process.execPath, [BIN, ...args], {
        cwd, env: { ...env, ...extra }, encoding: 'utf8', timeout: 30_000,
      });
      return { code: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
    },
    /** Saves an account, signing in as `user`. */
    add(provider, name, user) {
      const result = this.alterego(['add', provider, name], { env: { FAKE_LOGIN_AS: user } });
      if (result.code !== 0) throw new Error(result.err);
      return result;
    },
  };
}

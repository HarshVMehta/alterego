import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.js';

const deployedBy = ({ out }) => JSON.parse(out).user;

test('each command runs as the profile it names', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  box.add('vercel', 'personal', 'me');
  assert.equal(deployedBy(box.alterego(['exec', 'acme', '--', 'vercel', 'deploy'])), 'acme-user');
  assert.equal(deployedBy(box.alterego(['exec', 'personal', '--', 'vercel', 'deploy'])), 'me');
  // PowerShell drops the first "--".
  assert.equal(deployedBy(box.alterego(['exec', 'acme', 'vercel', 'deploy'])), 'acme-user');
});

test('an inherited token cannot override the profile, whatever its case', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  const env = process.platform === 'win32' ? { Vercel_Token: 'other' } : { VERCEL_TOKEN: 'other' };
  assert.equal(deployedBy(box.alterego(['exec', 'acme', '--', 'vercel', 'deploy'], { env })), 'acme-user');
});

test('a provider the profile lacks never falls back to the machine login', (t) => {
  const box = sandbox(t);
  box.add('github', 'work', 'work-user');
  const direct = box.alterego(['exec', 'work', '--', 'vercel', 'deploy']);
  assert.equal(direct.code, 1);
  assert.match(direct.err, /has no vercel account/);

  // Hidden inside a script, where alterego can't see which CLI will run.
  const script = path.join(box.project, 'deploy.js');
  fs.writeFileSync(script, `
    const { spawnSync } = require('node:child_process');
    for (const cli of ['vercel', 'render', 'gh']) {
      const { stdout } = spawnSync(cli + ' deploy', { shell: true, encoding: 'utf8', env: { ...process.env, _prog: process.execPath, dp0: ${JSON.stringify(box.bin)} } });
      console.log(JSON.parse(stdout).user);
    }`);
  assert.deepEqual(box.alterego(['exec', 'work', '--', 'node', script]).out.split(/\r?\n/),
    ['token:alterego_no_account', 'token:alterego_no_account', 'work-user']);
});

test('a bound folder refuses other profiles, including from subfolders', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  box.add('vercel', 'personal', 'me');
  assert.match(box.alterego(['exec', '.', '--', 'vercel', 'deploy']).err, /not bound/);
  assert.equal(box.alterego(['bind', 'acme']).code, 0);

  const cwd = path.join(box.project, 'src', 'deep');
  fs.mkdirSync(cwd, { recursive: true });
  const refused = box.alterego(['exec', 'personal', '--', 'vercel', 'deploy'], { cwd });
  assert.deepEqual([refused.code, refused.out], [1, '']);
  assert.match(refused.err, /bound to "acme".*nothing was run/);

  assert.equal(deployedBy(box.alterego(['exec', '.', '--', 'vercel', 'deploy'], { cwd })), 'acme-user');
  assert.equal(deployedBy(box.alterego(['exec', '--force', 'personal', '--', 'vercel', 'deploy'], { cwd })), 'me');
});

test('arguments and exit codes pass through unchanged', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  const args = ['deploy', '--', '--force', 'a b', '', 'say "hi"', '%PATH%', 'a&b|c>d', '^x!y', 'C:\\dir\\', 'naïve ✓', 'line\nbreak'];
  assert.deepEqual(JSON.parse(box.alterego(['exec', 'acme', '--', 'vercel', ...args]).out).args, args);
  assert.equal(box.alterego(['exec', 'acme', '--', 'vercel', 'exit', '7']).code, 7);
});

test('unknown commands, profiles and missing arguments fail cleanly', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  assert.match(box.alterego(['exec', 'acme', '--', 'no-such-tool']).err, /command not found|could not run/);
  assert.match(box.alterego(['exec', 'acmee', '--', 'vercel']).err, /no profile "acmee"; profiles: acme/);
  assert.match(box.alterego(['exec', 'acme', '--']).err, /usage:/);
  assert.match(box.alterego(['toString']).err, /unknown command/);
  assert.match(box.alterego(['list', '--nope']).err, /Unknown option/);
});

test('ordinary batch files get safe arguments and refuse unsafe ones', { skip: process.platform !== 'win32' }, (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  const dir = path.join(box.project, 'my tools');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'show.js'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  fs.writeFileSync(path.join(dir, 'tool.bat'), '@node "%~dp0show.js" %*\r\n');
  const tool = path.join(dir, 'tool');

  const safe = ['a b', '', 'a&echo pwned', '^x!y', '(z)|<>', 'C:\\dir\\'];
  assert.deepEqual(JSON.parse(box.alterego(['exec', 'acme', '--', tool, ...safe]).out), safe);
  for (const unsafe of ['"&echo pwned', '%PATH%', 'a\nb']) {
    const { code, out, err } = box.alterego(['exec', 'acme', '--', tool, unsafe]);
    assert.deepEqual([code, out], [1, '']);
    assert.match(err, /can't safely receive/);
  }
});

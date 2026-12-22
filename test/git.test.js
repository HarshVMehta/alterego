import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.js';

/** A repo whose own and global settings all belong to somebody else. */
function repo(box) {
  const global = path.join(box.root, 'gitconfig');
  fs.writeFileSync(global, '[user]\n name = Wrong\n email = wrong@example.com\n[credential]\n helper = "!echo username=WRONG; echo password=WRONG; :"\n');
  Object.assign(box.env, { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1', GIT_ASKPASS: '', SSH_ASKPASS: '' });
  for (const args of [['init', '-q'], ['config', 'user.email', 'repo@example.com'], ['remote', 'add', 'origin', 'git@github.com:acme/site.git']]) {
    assert.equal(spawnSync('git', args, { cwd: box.project, env: box.env }).status, 0);
  }
}

test('commits use the identity of the chosen account', (t) => {
  const box = sandbox(t);
  repo(box);
  box.add('github', 'work', 'work-user');
  const git = (...args) => box.alterego(['exec', 'work', '--', 'git', ...args], { env: { GIT_AUTHOR_EMAIL: 'wrong@example.com' } });
  assert.equal(git('commit', '--allow-empty', '-qm', 'test').code, 0);
  assert.equal(git('log', '-1', '--format=%an <%ae> %cn <%ce>').out,
    'work-user <42+work-user@users.noreply.github.com> work-user <42+work-user@users.noreply.github.com>');
});

test('--git-name and --git-email set the commit identity', (t) => {
  const box = sandbox(t);
  repo(box);
  box.alterego(['add', 'github', 'work', '--git-name', 'Ann Lee', '--git-email', 'ann@work.test'], { env: { FAKE_LOGIN_AS: 'work-user' } });
  const { out } = box.alterego(['exec', 'work', '--', 'git', 'var', 'GIT_AUTHOR_IDENT']);
  assert.match(out, /^Ann Lee <ann@work\.test>/);
});

test('pushes use the chosen login, even for SSH remotes', (t) => {
  const box = sandbox(t);
  repo(box);
  box.add('github', 'work', 'work-user');
  const url = box.alterego(['exec', 'work', '--', 'git', 'remote', 'get-url', '--push', 'origin']).out;
  assert.equal(url, 'https://github.com/acme/site.git');
  assert.match(credential(box, 'work'), /username=work-user\r?\npassword=secret-of-work-user/);
});

test('without a github account, git is refused or gets no credentials', (t) => {
  const box = sandbox(t);
  repo(box);
  box.add('vercel', 'acme', 'acme-user');
  assert.match(box.alterego(['exec', 'acme', '--', 'git', 'push']).err, /has no github account/);
  assert.doesNotMatch(credential(box, 'acme'), /password=/);
});

/** What git would send to github.com, asked from inside a script as a deploy tool would. */
function credential(box, profile) {
  const script = path.join(box.project, 'ask.js');
  fs.writeFileSync(script, `
    const { spawnSync } = require('node:child_process');
    const input = 'protocol=https\\nhost=github.com\\n\\n';
    process.stdout.write(spawnSync('git', ['credential', 'fill'], { input, encoding: 'utf8' }).stdout);`);
  return box.alterego(['exec', profile, '--', 'node', script]).out;
}

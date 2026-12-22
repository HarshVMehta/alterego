import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sandbox } from './helpers.js';

test('add saves an account and a profile of the same name', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  box.add('render', 'acme', 'acme@example.com');
  const { out } = box.alterego(['list', '--json']);
  assert.deepEqual(JSON.parse(out), {
    bound: null,
    profiles: { acme: { vercel: 'acme', render: 'acme' } },
    accounts: { vercel: { acme: { user: 'acme-user' } }, render: { acme: { user: 'acme@example.com' } } },
  });
});

test('add saves nothing when the login fails', (t) => {
  const box = sandbox(t);
  const { code, err } = box.alterego(['add', 'vercel', 'acme'], { env: { FAKE_LOGIN_FAILS: '1' } });
  assert.equal(code, 1);
  assert.match(err, /did not finish/);
  assert.deepEqual(JSON.parse(box.alterego(['list', '--json']).out).accounts, {});
});

test('add warns when the browser signed in to an account that is already saved', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'personal', 'me');
  assert.match(box.add('vercel', 'acme', 'me').err, /WARNING: "personal" is also me/);
});

test('add rejects unsafe names and unknown providers', (t) => {
  const box = sandbox(t);
  for (const name of ['../evil', 'a/b', 'Acme', 'nul', '__proto__', '']) {
    assert.match(box.alterego(['add', 'vercel', name]).err, /not a valid name/, name);
  }
  assert.match(box.alterego(['add', 'constructor', 'acme']).err, /unknown provider/);
});

test('whoami passes for the right account and fails for the wrong one', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  assert.deepEqual(box.alterego(['whoami', 'acme']), { code: 0, out: 'vercel: acme-user', err: '' });

  const login = path.join(box.home, 'accounts', 'vercel', 'acme', 'vercel-login');
  fs.writeFileSync(login, 'someone-else');
  const wrong = box.alterego(['whoami', 'acme']);
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /WRONG ACCOUNT, logged in as someone-else, expected acme-user/);

  fs.rmSync(login);
  const expired = box.alterego(['whoami', 'acme']);
  assert.equal(expired.code, 1);
  assert.match(expired.out, /could not confirm the vercel login[^]*run: alterego add vercel acme/);
});

test('profile mixes accounts and rejects missing ones', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  box.add('github', 'work', 'work-user');
  assert.equal(box.alterego(['profile', 'acme', '--github', 'work']).out, 'acme: vercel=acme-user, github=work-user');
  assert.match(box.alterego(['profile', 'acme', '--render', 'nope']).err, /no render account "nope"/);
});

test('remove needs --yes, then deletes the login and its uses', (t) => {
  const box = sandbox(t);
  box.add('vercel', 'acme', 'acme-user');
  const dir = path.join(box.home, 'accounts', 'vercel', 'acme');

  assert.match(box.alterego(['remove', 'vercel', 'acme']).err, /add --yes/);
  assert.ok(fs.existsSync(dir));

  assert.equal(box.alterego(['remove', 'vercel', 'acme', '--yes']).code, 0);
  assert.ok(!fs.existsSync(dir));
  assert.match(box.alterego(['whoami', 'acme']).err, /no profile "acme"/);
});

test('a damaged profiles.json is reported and left alone', (t) => {
  const box = sandbox(t);
  const file = path.join(box.home, 'profiles.json');
  fs.writeFileSync(file, '{oops');
  const { code, err } = box.alterego(['list']);
  assert.equal(code, 1);
  assert.match(err, /not a valid JSON object/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{oops');
});

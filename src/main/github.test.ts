// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollStep, profileOf } from './github.ts';

test('device-flow poll answers', () => {
  assert.deepEqual(pollStep({ access_token: 't' }, 5), { token: 't' });
  assert.deepEqual(pollStep({ error: 'authorization_pending' }, 5), { waitS: 5 });
  assert.deepEqual(pollStep({ error: 'slow_down', interval: 10 }, 5), { waitS: 10 });
  assert.deepEqual(pollStep({ error: 'slow_down' }, 5), { waitS: 10 });
  assert.ok('error' in pollStep({ error: 'access_denied' }, 5));
  assert.ok('error' in pollStep({ error: 'expired_token' }, 5));
  assert.ok('error' in pollStep({}, 5));
});

test('profile keeps public facts only, with their types', () => {
  const p = profileOf({ login: 'octo', id: 7, avatar_url: 'https://avatars.githubusercontent.com/u/7', company: '', location: 'Kigali', followers: 3, public_repos: 'x', created_at: '2020-01-01T00:00:00Z', email: 'secret@x.com' });
  assert.deepEqual(p, { login: 'octo', id: 7, name: undefined, avatarUrl: 'https://avatars.githubusercontent.com/u/7', company: undefined, blog: undefined, location: 'Kigali', followers: 3, publicRepos: undefined, createdAt: '2020-01-01T00:00:00Z' });
});

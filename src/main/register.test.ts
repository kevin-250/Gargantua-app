// Run: npm test
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { EMAIL, heartbeatDue, heartbeatPayload, isNewer, postJson, registerPayload, registerPending } from './register.ts';

const settings = { email: '  Me@Example.COM ', theme: 'dark' } as never;
const extra = { providers: ['claude', 'codex'], firstWorkspace: true } as never;

test('payload trims and lowercases the email and carries the answers', () => {
  const p = registerPayload({ installId: 'id-1', settings, onboarding: { done: true, completedAt: 1, extra } }, '1.0.0', 'Windows 11 Pro (10.0.26300)');
  assert.deepEqual(p, { app: 'gargantua', installId: 'id-1', version: '1.0.0', os: 'Windows 11 Pro (10.0.26300)', email: 'me@example.com', name: undefined, theme: 'dark', extra, github: undefined, signIn: 'email' });
});

test('pending only for a finished, unconfirmed onboarding', () => {
  assert.equal(registerPending({ onboarding: { done: true, completedAt: 1 } }), true);
  assert.equal(registerPending({ onboarding: { done: true, completedAt: 1, registeredAt: 2 } }), false);
  assert.equal(registerPending({ onboarding: { done: true, migrated: true } }), false);
  assert.equal(registerPending({}), false);
});

test('heartbeat: once per day, only after onboarding, no personal data', () => {
  const done = { done: true, completedAt: 1 };
  assert.equal(heartbeatDue({ onboarding: done }, '2026-11-24'), true);
  assert.equal(heartbeatDue({ onboarding: done, lastHeartbeat: '2026-11-24' }, '2026-11-24'), false);
  assert.equal(heartbeatDue({ onboarding: done, lastHeartbeat: '2026-11-23' }, '2026-11-24'), true);
  assert.equal(heartbeatDue({}, '2026-11-24'), false);
  assert.equal(heartbeatDue({ onboarding: { done: true, migrated: true } }, '2026-11-24'), false);
  assert.deepEqual(heartbeatPayload({ installId: 'id-1' }, '1.0.0', 'Win'), { app: 'gargantua', installId: 'id-1', version: '1.0.0', os: 'Win' });
});

test('email check', () => {
  for (const ok of ['a@b.co', 'first.last@mail.example.org']) assert.ok(EMAIL.test(ok), ok);
  for (const bad of ['', 'a@b', 'a b@c.d', '@b.co', 'a@.']) assert.ok(!EMAIL.test(bad), bad);
});

test('send succeeds on 2xx and throws on errors and offline', async () => {
  let got: unknown;
  const srv = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c)).on('end', () => {
      got = JSON.parse(b);
      res.statusCode = req.url === '/fail' ? 500 : 200;
      res.end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  await postJson(`${base}/ok`, { a: 1 });
  assert.deepEqual(got, { a: 1 });
  await assert.rejects(postJson(`${base}/fail`, {}), /HTTP 500/);
  srv.close();
  await assert.rejects(postJson(base, {})); // nothing listening any more
});

test('isNewer compares release versions numerically', () => {
  assert.equal(isNewer('1.10.0', '1.9.3'), true);
  assert.equal(isNewer('1.1.0', '1.1.0'), false);
  assert.equal(isNewer('1.0.9', '1.1'), false);
  assert.equal(isNewer('2', '1.99.99'), true);
  assert.equal(isNewer('', '1.0.0'), false);
});

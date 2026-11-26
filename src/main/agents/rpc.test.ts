// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { taskkill } from '../processes.ts';
import { Rpc, spawnCli } from './rpc.ts';

// A fake server speaking JSON lines, like `codex app-server` / `gemini --acp`: it answers `ask` only after asking the client itself.
const SERVER = `
const rl = require('readline').createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let asker;
rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'ask') { asker = m.id; out({ method: 'item/started', params: { item: { id: 'i1' } } }); process.stdout.write('not json\\n'); out({ id: 'srv1', method: 'item/tool/requestUserInput', params: { q: 'color?' } }); out({ id: 'srv2', method: 'unknown/request', params: {} }); }
  else if (m.id === 'srv1') out({ id: asker, result: { got: m.result, rpc: m.jsonrpc ?? null } });
  else if (m.id === 'srv2') out({ method: 'unknownError', params: m.error });
  else if (m.method === 'fail') out({ id: m.id, error: { code: 1, message: 'nope' } });
});`;

test('requests, server requests and notifications round-trip over stdio', async () => {
  const child = spawnCli(process.execPath, ['-e', SERVER], process.cwd());
  const rpc = new Rpc(child, false);
  const seen: unknown[] = [];
  rpc.on('item/started', (p) => seen.push(p.item.id));
  const unknown = new Promise((r) => rpc.on('unknownError', r));
  rpc.handle('item/tool/requestUserInput', async (p) => ({ answer: `blue for ${p.q}` }));

  assert.deepEqual(await rpc.request('ask', {}), { got: { answer: 'blue for color?' }, rpc: null });
  assert.deepEqual(seen, ['i1']);
  assert.equal(((await unknown) as { code: number }).code, -32601); // a request we don't handle gets an error, never silence
  await assert.rejects(rpc.request('fail', {}), /nope/);
  child.kill();
  await assert.rejects(rpc.request('ask', {}), Error); // pending requests fail when the CLI exits
});

test('jsonrpc field is sent only when asked (ACP needs it, Codex omits it)', async () => {
  const child = spawnCli(process.execPath, ['-e', SERVER], process.cwd());
  const rpc = new Rpc(child);
  rpc.handle('item/tool/requestUserInput', () => ({}));
  assert.equal((await rpc.request('ask', {})).rpc, '2.0'); // the server echoes the field of our reply to its request
  child.kill();
});

test('an npm .cmd shim with spaces in its path starts on Windows', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'garg rpc '));
  fs.writeFileSync(path.join(dir, 'server.js'), SERVER);
  const shim = path.join(dir, 'fake.cmd');
  fs.writeFileSync(shim, `@"${process.execPath}" "%~dp0server.js" %*
`);
  const child = spawnCli(shim, ['app-server', '-m', 'a model'], dir);
  const rpc = new Rpc(child);
  rpc.handle('item/tool/requestUserInput', () => ({ ok: 1 }));
  assert.deepEqual((await rpc.request('ask', {})).got, { ok: 1 });
  const exited = new Promise((r) => child.on('exit', r));
  await taskkill(child.pid!); // the whole tree: killing cmd.exe alone leaves node holding the folder
  await exited;
  fs.rmSync(dir, { recursive: true, force: true });
});

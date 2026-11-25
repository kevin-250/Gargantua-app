// Run: npm test
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { agentFile } from '../shared/agentFile.ts';
import { createAgentFile, findAgentHomes, findDirs, isRepoDir, syncAgentFile, taskNotification } from './claudeFiles.ts';

const fe = { name: 'Frontend', role: 'Builds the UI: React components and styles.', instructions: '- Use shadcn components.', model: 'sonnet', tools: ['Read', 'Edit'] };

test('template fills frontmatter and the four sections from the form', () => {
  const md = agentFile('frontend', fe);
  assert.match(md, /^---\nname: frontend\ndescription: "Builds the UI: React components and styles."\ntools: Read, Edit\nmodel: sonnet\n---\n/);
  for (const h of ['## Role', '## How to work', '## Rules', '## When done']) assert.ok(md.includes(h), h);
  assert.ok(md.includes('- Use shadcn components.'));
  // default model and no tool limits leave those fields out (inherit)
  const plain = agentFile('x', { name: 'X', role: 'Does x.', model: 'default' });
  assert.ok(!/^(tools|model):/m.test(plain));
});

test('Gargantua never overwrites an existing file, and only rewrites its own unedited file', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'garg-'));
  const dir = path.join(home, '.claude', 'agents');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'frontend.md'), 'USER FILE');

  assert.equal(await createAgentFile(home, 'frontend', fe, false), null);
  assert.equal(await createAgentFile(home, 'frontend', fe, true), 'frontend-2');
  assert.equal(await fs.readFile(path.join(dir, 'frontend.md'), 'utf8'), 'USER FILE');

  const renamed = { ...fe, name: 'UI' };
  assert.equal(await syncAgentFile(home, 'frontend-2', fe, renamed), 'written');
  assert.ok((await fs.readFile(path.join(dir, 'frontend-2.md'), 'utf8')).includes('You are UI.'));

  // edited by hand since Gargantua wrote it: left alone and released
  await fs.appendFile(path.join(dir, 'frontend-2.md'), '\nmy note\n');
  assert.equal(await syncAgentFile(home, 'frontend-2', renamed, { ...renamed, model: 'opus' }), 'released');
  assert.ok((await fs.readFile(path.join(dir, 'frontend-2.md'), 'utf8')).endsWith('my note\n'));
  await fs.rm(home, { recursive: true });
});

test('a workspace that is not a repository finds the repositories in its subfolders', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'garg-'));
  await fs.mkdir(path.join(root, 'my-app', '.git'), { recursive: true });
  await fs.mkdir(path.join(root, 'my-app', 'packages', 'x', '.git'), { recursive: true }); // inside a repo: not listed
  await fs.mkdir(path.join(root, 'node_modules', 'dep', '.git'), { recursive: true }); // dependency folder: skipped
  assert.deepEqual(await findDirs(root, isRepoDir), [path.join(root, 'my-app')]);
  assert.deepEqual(await findDirs(path.join(root, 'my-app'), isRepoDir), [path.join(root, 'my-app')]);
  await fs.rm(root, { recursive: true });
});

test('agents in the root do not hide the agents in subfolders (GENISYS/.claude + GENISYS/my-app/.claude)', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'garg-'));
  for (const d of [root, path.join(root, 'my-app')]) {
    await fs.mkdir(path.join(d, '.claude', 'agents'), { recursive: true });
    await fs.writeFile(path.join(d, '.claude', 'agents', 'testing.md'), '---\nname: testing\n---\n');
  }
  assert.deepEqual(await findAgentHomes(root), [root, path.join(root, 'my-app')]);
  assert.deepEqual(await findAgentHomes(path.join(root, 'my-app')), [path.join(root, 'my-app')]);
  await fs.rm(root, { recursive: true });
});

test('task notifications from the session file close the right run', () => {
  const ids = new Map([['a9be', 'toolu_1']]);
  assert.deepEqual(taskNotification('<task-notification>\n<task-id>a9be</task-id>\n<status>stopped</status>\n<summary>Background agent "Fix" didn\'t finish</summary>\n</task-notification>', ids), {
    id: 'toolu_1', output: 'Background agent "Fix" didn\'t finish', isError: true, task: 'stopped',
  });
  assert.equal(taskNotification('<task-notification><task-id>x</task-id><tool-use-id>toolu_2</tool-use-id><status>completed</status></task-notification>', ids)?.id, 'toolu_2');
  assert.equal(taskNotification('hello', ids), null);
});

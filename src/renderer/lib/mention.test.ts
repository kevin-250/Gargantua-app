// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mentionAt, rankFiles } from './mention.ts';

test('@ mention at the caret', () => {
  assert.deepEqual(mentionAt('look at @src/ap', 15), { start: 8, query: 'src/ap' });
  assert.deepEqual(mentionAt('@', 1), { start: 0, query: '' });
  assert.equal(mentionAt('mail me@example.com', 19), null); // not after a space
  assert.equal(mentionAt('@a.ts done', 10), null); // caret past a space
});

test('file ranking: name prefix, then name, then path; shorter first', () => {
  const files = ['docs/app-notes.md', 'src/main/app.ts', 'src/renderer/App.tsx', 'src/happy.ts', 'src/app/x.ts'];
  assert.deepEqual(rankFiles(files, 'app'), ['src/main/app.ts', 'docs/app-notes.md', 'src/renderer/App.tsx', 'src/happy.ts', 'src/app/x.ts']);
});

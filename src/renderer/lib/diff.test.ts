// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counts, diffRows, foldContext, patchFiles, toolEdits } from './diff.ts';

test('edit rows: numbers, signs and changed words', () => {
  const rows = diffRows('a\nconst x = 1;\nb\n', 'a\nconst x = 2;\nb\n');
  assert.deepEqual(rows.map((r) => r.type), ['ctx', 'del', 'add', 'ctx']);
  const add = rows[2] as { newNo: number; words: { text: string; changed?: boolean }[] };
  assert.equal(add.newNo, 2);
  assert.deepEqual(add.words.filter((w) => w.changed).map((w) => w.text), ['2']);
  assert.deepEqual(counts(diffRows('', 'x\ny')), { add: 2, del: 0 }); // new file: all green
  assert.deepEqual(diffRows('a\r\nb', 'a\nb').map((r) => r.type), ['ctx', 'ctx']); // line endings don't count
});

test('long unchanged stretches fold, 3 lines of context stay', () => {
  const old = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
  const rows = foldContext(diffRows(old, old.replace('l10', 'X')));
  const fold = rows.filter((r) => r.type === 'fold') as { count: number }[];
  assert.deepEqual(fold.map((f) => f.count), [7, 6]);
  assert.equal(rows.filter((r) => r.type === 'ctx').length, 6);
});

test('git diff splits per file', () => {
  const patch = 'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -3,2 +3,2 @@\n keep\n-old\n+new\ndiff --git a/y.md b/y.md\n--- a/y.md\n+++ b/y.md\n@@ -1 +1,2 @@\n a\n+b\n';
  const files = patchFiles(patch);
  assert.deepEqual(files.map((f) => f.path), ['x.ts', 'y.md']);
  assert.equal((files[0].rows[1] as { oldNo: number }).oldNo, 4);
  assert.deepEqual(counts(files[1].rows), { add: 1, del: 0 });
});

test('edits without text (Codex, Gemini) give no diff', () => {
  assert.equal(toolEdits('Edit', { file_path: 'a.ts', description: '2 files' }), undefined);
  assert.equal(toolEdits('Write', { file_path: 'a.ts' }), undefined);
  assert.equal(toolEdits('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' })?.length, 1);
});

// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePartialJson } from './partialJson.ts';

test('reads streamed tool input as far as it got', () => {
  assert.deepEqual(parsePartialJson('{"file_path":"a.ts","old_string":"x\\ny'), { file_path: 'a.ts', old_string: 'x\ny' });
  assert.deepEqual(parsePartialJson('{"file_path":"a.ts","old_'), { file_path: 'a.ts' }); // key cut off
  assert.deepEqual(parsePartialJson('{"file_path":"a.ts",'), { file_path: 'a.ts' });
  assert.deepEqual(parsePartialJson('{"a":"tab\\'), { a: 'tab' }); // cut escape
  assert.deepEqual(parsePartialJson('{"edits":[{"old_string":"a","new_string":"b'), { edits: [{ old_string: 'a', new_string: 'b' }] });
  assert.deepEqual(parsePartialJson('{"done":true}'), { done: true });
  assert.equal(parsePartialJson(''), null);
});

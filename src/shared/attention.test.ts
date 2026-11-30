// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attentionOf, outranks } from './attention.ts';

test('attention text per event', () => {
  assert.deepEqual(attentionOf({ type: 'permission_request', payload: { requestId: 'r', toolName: 'Bash', input: { command: 'npm test' } } }), {
    kind: 'needs-input',
    text: 'Wants to run: Bash npm test',
  });
  assert.equal(attentionOf({ type: 'permission_request', payload: { requestId: 'r', toolName: 'AskUserQuestion', input: { questions: [{ question: 'Which DB?' }] } } })?.text, 'Which DB?');
  assert.equal(attentionOf({ type: 'error', payload: { message: 'boom\n  at x' } })?.text, 'boom at x');
  assert.equal(attentionOf({ type: 'status', payload: { status: 'done' } }, 'Done.\nAll tests pass.')?.text, 'Finished: All tests pass.');
  assert.equal(attentionOf({ type: 'status', payload: { status: 'working' } }), null);
});

test('finished never replaces needs-input or error', () => {
  assert.equal(outranks('finished', 'needs-input'), false);
  assert.equal(outranks('finished', 'error'), false);
  assert.equal(outranks('error', 'finished'), true);
  assert.equal(outranks('finished', undefined), true);
});

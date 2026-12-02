// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent } from '../shared/events.ts';
import { applyEvent, emptyRuntime, withAvatars } from './model.ts';

const ev = (type: AgentEvent['type'], payload: unknown, sub?: string): AgentEvent => ({ agentId: 'a', seq: 0, ts: 0, type, payload, ...(sub ? { sub } : {}) });

test('subagent work goes into its run, the main chat gets one delegation card', () => {
  let rt = emptyRuntime();
  rt = applyEvent(rt, ev('message', { id: 'u1', role: 'user', text: 'start the loop' }));
  rt = applyEvent(rt, ev('tool_call', { id: 'T1', name: 'Agent', input: { subagent_type: 'self-improver', description: 'Fix regression' } }));
  rt = applyEvent(rt, ev('tool_call', { id: 'b1', name: 'Bash', input: { command: 'npm test' } }, 'T1'));
  rt = applyEvent(rt, ev('tool_result', { id: 'b1', output: 'ok', isError: false }, 'T1'));
  rt = applyEvent(rt, ev('message', { id: 'm1', role: 'assistant', text: 'fixed' }, 'T1'));
  rt = applyEvent(rt, ev('tool_result', { id: 'T1', output: 'done', isError: false }));

  assert.deepEqual(rt.chat.map((c) => c.kind), ['user', 'delegation']);
  const card = rt.chat[1];
  assert.equal(card.kind === 'delegation' && card.state, 'done');
  const run = rt.runs?.T1;
  assert.equal(run?.agentType, 'self-improver');
  assert.equal(run?.state, 'done');
  assert.deepEqual(run?.chat.map((c) => c.kind), ['tool', 'assistant']);
});

test('subagent events that arrive before the Agent call still keep their run', () => {
  let rt = applyEvent(emptyRuntime(), ev('message', { id: 'm1', role: 'assistant', text: 'early' }, 'T9'));
  rt = applyEvent(rt, ev('tool_call', { id: 'T9', name: 'Agent', input: { subagent_type: 'daily-user', description: 'Write cases' } }));
  assert.equal(rt.runs?.T9?.agentType, 'daily-user');
  assert.equal(rt.runs?.T9?.chat.length, 1);
});

test('a background subagent stays running after its launch result, until its task notification', () => {
  let rt = emptyRuntime();
  rt = applyEvent(rt, ev('tool_call', { id: 'T1', name: 'Agent', input: { subagent_type: 'self-improver', run_in_background: true } }));
  rt = applyEvent(rt, ev('tool_result', { id: 'T1', output: 'Async agent launched successfully.\nagentId: abc', isError: false }));
  assert.equal(rt.runs?.T1.state, 'running');
  rt = applyEvent(rt, ev('tool_call', { id: 'b1', name: 'Bash', input: { command: 'npm test' } }, 'T1'));
  rt = applyEvent(rt, ev('tool_result', { id: 'T1', output: 'fixed', isError: false, task: 'completed' }));
  assert.equal(rt.runs?.T1.state, 'done');
  assert.equal(rt.runs?.T1.chat.length, 1);
});

test('when the agent process ends, its running background subagents show as stopped', () => {
  let rt = emptyRuntime();
  rt = applyEvent(rt, ev('tool_call', { id: 'T1', name: 'Agent', input: { subagent_type: 'self-improver' } }));
  rt = applyEvent(rt, ev('tool_result', { id: 'T1', output: 'Async agent launched successfully.', isError: false }));
  rt = applyEvent(rt, ev('ended', {}));
  assert.equal(rt.runs?.T1.state, 'stopped');
  const card = rt.chat.find((c) => c.id === 'T1');
  assert.equal(card?.kind === 'delegation' && card.state, 'stopped');
});

test('streamed text grows in place and is replaced by the finished message', () => {
  let rt = applyEvent(emptyRuntime(), ev('status', { status: 'working' }));
  rt = applyEvent(rt, ev('message_delta', { id: 'live-m1-0', role: 'thinking', text: 'hmm' }));
  rt = applyEvent(rt, ev('message_delta', { id: 'live-m1-1', role: 'assistant', text: 'Hel' }));
  rt = applyEvent(rt, ev('message_delta', { id: 'live-m1-1', role: 'assistant', text: 'lo' }));
  assert.deepEqual(rt.chat.map((c) => 'text' in c && c.text), ['hmm', 'Hello']);
  rt = applyEvent(rt, ev('message', { id: 'x-5', role: 'assistant', text: 'Hello' }));
  assert.deepEqual(rt.chat.map((c) => c.id), ['live-m1-0', 'x-5']);
  rt = applyEvent(rt, ev('status', { status: 'done' }));
  assert.deepEqual(rt.chat.map((c) => c.id), ['x-5']);
});

test('a process that ends mid-turn does not stay "working"', () => {
  const rt = applyEvent(applyEvent(emptyRuntime(), ev('status', { status: 'working' })), ev('ended', {}));
  assert.equal(rt.status, 'stopped');
});

test('a question from Claude keeps its tool name and questions, and messages keep their time', () => {
  let rt = applyEvent(emptyRuntime(), { ...ev('message', { id: 'u1', role: 'user', text: 'hi' }), ts: 1234 });
  const questions = [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }];
  rt = applyEvent(rt, ev('permission_request', { requestId: 'r1', toolName: 'AskUserQuestion', input: { questions } }));
  const [msg, card] = rt.chat;
  assert.equal(msg.kind === 'user' && msg.ts, 1234);
  assert.equal(card.kind === 'permission' && card.toolName, 'AskUserQuestion');
  assert.deepEqual(card.kind === 'permission' && card.input.questions, questions);
  assert.equal(rt.status, 'waiting');
});

test('workspaces without an avatar get free ones, never one already used', () => {
  const out = withAvatars([{ avatar: 0 }, {}, { avatar: 2 }, {}, {}], 4);
  assert.deepEqual(out.map((p) => p.avatar), [0, 1, 2, 3, undefined]);
  const kept = [{ avatar: 5 }];
  assert.equal(withAvatars(kept, 12)[0], kept[0]); // unchanged records stay the same object, so nothing is re-saved
});

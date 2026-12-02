// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishTasks, type ProjectRecord } from './model.ts';

const project = (tasks: ProjectRecord['tasks']) => ({ id: 'p', name: 'p', path: '', environments: [], agents: [], tabs: [], tasks }) as unknown as ProjectRecord;

test('a finished turn marks only that agent’s working tasks done', () => {
  const [p] = finishTasks(
    [project([
      { id: '1', text: 'a', createdAt: 0, agentId: 'x', state: 'working' },
      { id: '2', text: 'b', createdAt: 0, agentId: 'y', state: 'working' },
      { id: '3', text: 'c', createdAt: 0, agentId: 'x' },
    ])],
    'x',
    true,
  );
  assert.deepEqual(p.tasks!.map((t) => [t.id, !!t.done, t.state]), [['1', true, undefined], ['2', false, 'working'], ['3', false, undefined]]);
});

test('an error or stop marks working tasks failed, not done', () => {
  const [p] = finishTasks([project([{ id: '1', text: 'a', createdAt: 0, agentId: 'x', state: 'working' }])], 'x', false);
  assert.equal(p.tasks![0].state, 'failed');
  assert.ok(!p.tasks![0].done);
});

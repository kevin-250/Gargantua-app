// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { skillMeta } from './skills.ts';

test('SKILL.md frontmatter: plain, quoted and folded descriptions', () => {
  assert.deepEqual(skillMeta('---\nname: automate\ndescription: Use this skill to create Codex Automations.\nenvironments:\n  - local\n---\n# x', 'dir'), {
    name: 'automate',
    description: 'Use this skill to create Codex Automations.',
  });
  assert.deepEqual(skillMeta('---\nname: ponytail\ndescription: >\n  Lazy senior dev mode: the smallest\n  change.\nlicense: MIT\n---\n', 'dir'), { name: 'ponytail', description: 'Lazy senior dev mode: the smallest change.' });
  assert.deepEqual(skillMeta('---\r\ndescription: "Quoted: yes"\r\n---\r\n', 'folder-name'), { name: 'folder-name', description: 'Quoted: yes' });
  assert.deepEqual(skillMeta('no frontmatter', 'x'), { name: 'x', description: '' });
});

// The .claude/agents/<slug>.md Gargantua writes for agents made in the app (Claude Code subagent format:
// https://code.claude.com/docs/en/sub-agents). Shared so main writes it and the Create dialog previews it.

export type AgentFileFields = { name: string; role: string; instructions?: string; model?: string; tools?: string[] };

/** Built-in Claude Code tools offered as limits in the Create dialog. None picked = all tools. */
export const AGENT_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch'];

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
// YAML-safe value: quote (JSON strings are valid YAML) only when a plain scalar could break.
const yaml = (s: string) => (/^[\w .,()/-]*$/.test(s) && !/^[-\s]/.test(s) ? s : JSON.stringify(s));

/** System-prompt body: Role, How to work, Rules, When done. */
export function agentBody(a: AgentFileFields) {
  const role = oneLine(a.role) || `You help with ${oneLine(a.name)} work in this project.`;
  const how = a.instructions?.trim() || '- Read the relevant code before changing it.\n- Make the smallest change that does the job.\n- Check your work (run the tests or the code) before you report.';
  return [
    `You are ${oneLine(a.name)}.`,
    '',
    '## Role',
    role,
    '',
    '## How to work',
    how,
    '',
    '## Rules',
    '- Stay within your role. Say so when a task belongs to someone else.',
    '- Ask before anything destructive or hard to undo (deleting data, force pushes, migrations).',
    '- Never claim a result you did not check.',
    '',
    '## When done',
    'Report briefly: what you changed (files), how you checked it, and anything left open or risky.',
  ].join('\n');
}

export function agentFile(slug: string, a: AgentFileFields) {
  const fm = [`name: ${slug}`, `description: ${yaml(oneLine(a.role) || `${oneLine(a.name)} agent`)}`];
  if (a.tools?.length) fm.push(`tools: ${a.tools.join(', ')}`);
  if (a.model && a.model !== 'default') fm.push(`model: ${a.model}`);
  return `---\n${fm.join('\n')}\n---\n\n${agentBody(a)}\n`;
}

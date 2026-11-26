import { spawn } from 'node:child_process';
import os from 'node:os';
import { log } from './log';
import { locate } from './providers';

/**
 * Asks the user's own Claude Code (`claude -p`, cheap model, one turn, run in the temp folder so it sees no
 * project) to tighten an agent's "How to work" text. Returns the suggestion; the caller shows it before use.
 */
export async function improveInstructions(d: { name: string; role: string; instructions: string }): Promise<string> {
  const exe = await locate('claude');
  if (!exe) throw new Error('Claude Code is not installed.');
  const prompt = [
    'You are polishing the "How to work" section of a Claude Code subagent definition.',
    `Agent name: ${d.name}`,
    `Role: ${d.role || '(not given)'}`,
    `Draft "How to work" text:\n${d.instructions || '(empty: write one from the role)'}`,
    '',
    'Rewrite it as 3 to 6 short, concrete markdown bullets ("- ...") for this one job. Keep the user\'s intent; add nothing outside the role.',
    'Reply with the bullets only: no heading, no preamble, no code fence.',
  ].join('\n');
  // --tools "" = no tools: it only rewrites text.
  const args = ['-p', '--model', 'haiku', '--output-format', 'text', '--tools', ''];
  // .cmd shims (npm installs) need cmd.exe on Windows (never matches elsewhere); the prompt goes through stdin either way.
  const [file, argv] = /\.(cmd|bat)$/i.test(exe) ? ['cmd.exe', ['/d', '/s', '/c', `"${exe}" ${args.map((x) => x || '""').join(' ')}`]] : [exe, args];
  const t0 = Date.now();
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(file, argv, { cwd: os.tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000 });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (b) => (stdout += b));
    child.stderr.on('data', (b) => (stderr = (stderr + b).slice(-1000)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr.trim() || `claude exited with ${code}`))));
    child.stdin.end(prompt);
  });
  log('info', 'agent', 'improve with claude', { agent: d.name, ms: Date.now() - t0, chars: out.length });
  if (!out) throw new Error('Claude returned nothing.');
  return out.replace(/^```\w*\n?|\n?```$/g, '').trim();
}

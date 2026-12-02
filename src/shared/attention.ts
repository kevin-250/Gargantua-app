import type { AgentEvent, Payloads } from './events';

/** Why an agent wants the user: drives the glow, the toast, the bell entry, the OS notification and the sound. */
export type AttentionKind = 'needs-input' | 'error' | 'finished';
export type BellEntry = { id: string; agentId: string; agentName: string; kind: AttentionKind; text: string; ts: number; read?: boolean };

export const BELL_CAP = 100;
export const ATTENTION_DEDUPE_MS = 5000;

const short = (s: string, n = 120) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

function asking(p: Payloads['permission_request']) {
  const i = p.input;
  if (p.toolName === 'AskUserQuestion') {
    const q = (i.questions as { question?: string }[] | undefined)?.[0]?.question;
    return q ? short(q) : 'Has a question';
  }
  if (p.toolName === 'ExitPlanMode') return 'Wants you to approve a plan';
  const what = i.command ?? i.file_path ?? i.path ?? i.url ?? i.pattern;
  return short(`Wants to run: ${p.toolName}${typeof what === 'string' ? ` ${what}` : ''}`);
}

/** The attention an event asks for, or null. lastReply = the agent's latest reply text, for "Finished". */
export function attentionOf(e: Pick<AgentEvent, 'type' | 'payload'>, lastReply = ''): { kind: AttentionKind; text: string } | null {
  if (e.type === 'permission_request') return { kind: 'needs-input', text: asking(e.payload as Payloads['permission_request']) };
  if (e.type === 'error') return { kind: 'error', text: short((e.payload as Payloads['error']).message) || 'Error' };
  if (e.type !== 'status') return null;
  const s = (e.payload as Payloads['status']).status;
  if (s === 'waiting') return { kind: 'needs-input', text: 'Waiting for you' };
  if (s === 'error') return { kind: 'error', text: 'Stopped with an error' };
  if (s === 'done') {
    const last = lastReply.trim().split('\n').pop() ?? '';
    // The title already says "finished": the text is just the reply's last line.
    return { kind: 'finished', text: last ? short(last, 100) : 'Finished' };
  }
  return null;
}

/** Needs-input and error outrank finished; a finished glow never replaces them. */
export const outranks = (next: AttentionKind, current: AttentionKind | undefined) => !current || next !== 'finished' || current === 'finished';

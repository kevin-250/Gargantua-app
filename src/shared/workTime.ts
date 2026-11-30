import type { AgentEvent, Payloads } from './events';
import type { AgentRecord } from './model';

type Work = Pick<AgentRecord, 'workMs' | 'turnStartedAt' | 'sessionStartedAt'>;

/**
 * How one event changes the agent's working time, or null when it doesn't.
 * A turn is counted once: by its usage durationMs, or by the elapsed time if it ended without one (stop, error).
 */
export function workPatch(a: Work, e: Pick<AgentEvent, 'type' | 'payload'>, now: number): Work | null {
  if (e.type === 'usage') {
    if (!a.turnStartedAt) return null;
    return { workMs: (a.workMs ?? 0) + (e.payload as Payloads['usage']).durationMs, turnStartedAt: undefined };
  }
  if (e.type !== 'status') return null;
  const s = (e.payload as Payloads['status']).status;
  if (s === 'working' && !a.turnStartedAt) return { turnStartedAt: now, ...(a.sessionStartedAt ? {} : { sessionStartedAt: now }) };
  if ((s === 'done' || s === 'error' || s === 'stopped') && a.turnStartedAt) return { workMs: (a.workMs ?? 0) + now - a.turnStartedAt, turnStartedAt: undefined };
  return null;
}

/** Reset when the agent switches to another session. */
export const NEW_SESSION_WORK: Work = { workMs: 0, turnStartedAt: undefined, sessionStartedAt: undefined };

/** 42s, 4m 12s, 2h 05m */
export function formatDuration(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`;
}

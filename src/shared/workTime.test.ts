// Run: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration, workPatch } from './workTime.ts';

const st = (status: string) => ({ type: 'status' as const, payload: { status } });
const usage = (durationMs: number) => ({ type: 'usage' as const, payload: { tokens: 0, costUsd: 0, durationMs } });

test('each turn counts once, idle time does not', () => {
  let a: Record<string, number | undefined> = {};
  const apply = (e: Parameters<typeof workPatch>[1], now: number) => (a = { ...a, ...(workPatch(a, e, now) ?? {}) });
  apply(st('working'), 1000);
  apply(st('waiting'), 2000);
  apply(st('working'), 3000); // same turn: start stays
  assert.equal(a.turnStartedAt, 1000);
  apply(usage(5000), 6000);
  apply(st('done'), 6001); // usage already closed the turn
  assert.deepEqual([a.workMs, a.turnStartedAt, a.sessionStartedAt], [5000, undefined, 1000]);
  apply(st('working'), 60_000); // idle gap not counted
  apply(st('stopped'), 62_000); // interrupted: no usage, elapsed counts
  apply(usage(9999), 63_000); // late usage ignored
  assert.equal(a.workMs, 7000);
});

test('formatDuration', () => {
  assert.equal(formatDuration(42_900), '42s');
  assert.equal(formatDuration(252_000), '4m 12s');
  assert.equal(formatDuration(2 * 3600_000 + 5 * 60_000), '2h 05m');
});

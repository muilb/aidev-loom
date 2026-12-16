// AC-13-04 (phần index, T-13-21): truy vấn của `audit.list` (lọc loại, khoảng thời gian) và `usage.report` (khoảng thời
// gian) dùng ba index F13 của migration 003, không quét cả bảng (plan F13 §5).
import { afterEach, describe, expect, it } from 'vitest';
import { openStore, type Db } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function open(): Db {
  const t = tempDbPath();
  const db = openStore(t.file);
  cleanups.push(t.cleanup, () => db.close());
  return db;
}

function plan(db: Db, sql: string): string {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all<{ detail: string }>()
    .map((r) => r.detail)
    .join(' | ');
}

describe('index F13 cho audit.list / usage.report (AC-13-04, plan F13 §5)', () => {
  it('AC-13-04: lọc theo loại event đi theo events_type_id, theo thời gian đi theo events_ts', () => {
    const db = open();
    expect(plan(db, "SELECT id FROM events WHERE type = 'policy_override' AND id < 1000 ORDER BY id DESC LIMIT 50")).toContain(
      'events_type_id',
    );
    expect(plan(db, 'SELECT id FROM events WHERE ts BETWEEN 1 AND 2 ORDER BY ts LIMIT 50')).toContain('events_ts');
  });

  it('AC-13-04: usage.report theo khoảng thời gian đi theo agent_turns_started', () => {
    const db = open();
    expect(plan(db, 'SELECT provider, SUM(input_tokens) FROM agent_turns WHERE started_at BETWEEN 1 AND 2 GROUP BY provider')).toContain(
      'agent_turns_started',
    );
  });
});

// Migration 002 (02 §10.1, spec đợt 14): `agent_turns.cost_usd_estimate` REAL NULL + `compactions` INTEGER NOT NULL DEFAULT 0.
import { afterEach, describe, expect, it } from 'vitest';
import { openStore, schemaVersion, type Db } from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { migration002 } from '../src/migrations/002_agent_turns_cost.ts';

/** Dừng ở version 2 (migration 003 có test riêng, schema003.test.ts). */
const V2 = [migration001, migration002];
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function open(file: string, migrations?: Parameters<typeof openStore>[1]): Db {
  const db = openStore(file, migrations);
  cleanups.push(() => db.close());
  return db;
}

function tempFile(): string {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  return t.file;
}

type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
const cols = (db: Db) => db.prepare('PRAGMA table_info(agent_turns)').all<Col>();

function seedTurn(db: Db): void {
  db.exec(`
    INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'Dự án', 'C:\\dự án\\a b', 1);
    INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
    INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
      VALUES ('s1', 1, 'p1', 'w1', 'Chat', '{}', 'queued', 1, 1);
    INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, cause, state)
      VALUES ('r1', 's1', 'chat', 1, 0, 'start', 'running');
    INSERT INTO agent_turns (id, step_run_id, provider, model, input_tokens, output_tokens)
      VALUES ('t1', 'r1', 'claude', 'sonnet', 10, 5);
  `);
}

describe('migration 002 — agent_turns: cost_usd_estimate, compactions (02 §10.1)', () => {
  it('DB rỗng → version 2; hai cột mới đúng kiểu: cost REAL cho phép NULL, compactions INTEGER NOT NULL DEFAULT 0', () => {
    const db = open(tempFile(), V2);
    expect(schemaVersion(db)).toBe(2);
    const byName = Object.fromEntries(cols(db).map((c) => [c.name, c]));
    expect(byName.cost_usd_estimate).toMatchObject({ type: 'REAL', notnull: 0, dflt_value: null });
    expect(byName.compactions).toMatchObject({ type: 'INTEGER', notnull: 1, dflt_value: '0' });
  });

  it('nâng cấp DB version 1 có dữ liệu → version 2, lượt cũ giữ nguyên: cost NULL, compactions 0; compactions NULL bị từ chối', () => {
    const file = tempFile();
    const v1 = openStore(file, [migration001]);
    seedTurn(v1);
    v1.close();
    const db = open(file, V2);
    expect(schemaVersion(db)).toBe(2);
    expect(db.prepare("SELECT input_tokens, cost_usd_estimate, compactions FROM agent_turns WHERE id = 't1'").get()).toEqual({
      input_tokens: 10, cost_usd_estimate: null, compactions: 0,
    });
    expect(() => db.prepare("UPDATE agent_turns SET compactions = NULL WHERE id = 't1'").run()).toThrow();
    db.prepare("UPDATE agent_turns SET cost_usd_estimate = 0.00015, compactions = 2 WHERE id = 't1'").run();
    expect(db.prepare("SELECT cost_usd_estimate, compactions FROM agent_turns WHERE id = 't1'").get()).toEqual({ cost_usd_estimate: 0.00015, compactions: 2 });
  });
});

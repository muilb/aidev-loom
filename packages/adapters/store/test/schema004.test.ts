// Migration 004 (T-10-08, F10 R1, §6; 02 §10.1): `sessions.workspace_pin_json` TEXT NULL — base chốt lúc tạo session.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, openStore, schemaVersion, type Db, type Migration } from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { migration002 } from '../src/migrations/002_agent_turns_cost.ts';
import { migration003 } from '../src/migrations/003_phase2.ts';
import { tempDbPath } from './helpers.ts';

const V3: readonly Migration[] = [migration001, migration002, migration003];

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function tempFile(): string {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  return t.file;
}
function open(file: string, migrations?: readonly Migration[]): Db {
  const db = openStore(file, migrations);
  cleanups.push(() => db.close());
  return db;
}

type Col = { name: string; type: string; notnull: number; dflt_value: string | null };
const sessionCols = (db: Db) => db.prepare('PRAGMA table_info(sessions)').all<Col>();

describe('migration 004 — sessions.workspace_pin_json (F10 §6, T-10-08)', () => {
  it('DB rỗng → version 4; cột workspace_pin_json TEXT cho phép NULL, không mặc định', () => {
    const db = open(tempFile());
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const col = sessionCols(db).find((c) => c.name === 'workspace_pin_json');
    expect(col).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null });
  });

  it('nâng cấp DB version 3 có session → version 4, session cũ giữ nguyên, pin NULL; ghi / đọc lại được', () => {
    const file = tempFile();
    const v3 = openStore(file, V3);
    v3.exec(`
      INSERT INTO projects (id, name, path, created_at) VALUES ('p1', 'Dự án', 'C:\\dự án\\a b', 1);
      INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
      INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, workspace_json, created_at, updated_at)
        VALUES ('s1', 1, 'p1', 'w1', 'Phiên cũ', '{}', 'succeeded', '{"path":"x"}', 1, 1);
    `);
    v3.close();
    const db = open(file);
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(db.prepare("SELECT title, state, workspace_json, workspace_pin_json FROM sessions WHERE id = 's1'").get()).toEqual({
      title: 'Phiên cũ', state: 'succeeded', workspace_json: '{"path":"x"}', workspace_pin_json: null,
    });
    db.prepare("UPDATE sessions SET workspace_pin_json = ? WHERE id = 's1'").run('{"baseSha":"a"}');
    expect(db.prepare("SELECT workspace_pin_json AS p FROM sessions WHERE id = 's1'").get()).toEqual({ p: '{"baseSha":"a"}' });
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  });
});

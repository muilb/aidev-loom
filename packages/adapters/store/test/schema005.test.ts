// Migration 005 (T-06-13, 02 §2.5, §10.1): `sessions.resume_note` TEXT NULL — ghi chú resume chờ bước agent kế tiếp.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, openStore, schemaVersion, type Db, type Migration } from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { migration002 } from '../src/migrations/002_agent_turns_cost.ts';
import { migration003 } from '../src/migrations/003_phase2.ts';
import { migration004 } from '../src/migrations/004_workspace_pin.ts';
import { tempDbPath } from './helpers.ts';

const V4: readonly Migration[] = [migration001, migration002, migration003, migration004];

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

function tempFile(): string {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  return t.file;
}

type Col = { name: string; type: string; notnull: number; dflt_value: string | null };

describe('migration 005 — sessions.resume_note (02 §2.5, T-06-13)', () => {
  it('DB rỗng → version mới nhất; cột resume_note TEXT cho phép NULL, không mặc định', () => {
    const db: Db = openStore(tempFile());
    cleanups.push(() => db.close());
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(5);
    const col = db.prepare('PRAGMA table_info(sessions)').all<Col>().find((c) => c.name === 'resume_note');
    expect(col).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null });
  });

  it('nâng cấp DB version 4 có session → session cũ giữ nguyên, resume_note NULL; ghi / đọc lại được', () => {
    const file = tempFile();
    const v4 = openStore(file, V4);
    v4.exec(`
      INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
      INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
        VALUES ('s1', 1, 'w1', 'Phiên cũ', '{}', 'failed', 1, 1);
    `);
    v4.close();
    const db = openStore(file);
    cleanups.push(() => db.close());
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(db.prepare("SELECT title, state, resume_note FROM sessions WHERE id = 's1'").get()).toEqual({ title: 'Phiên cũ', state: 'failed', resume_note: null });
    db.prepare("UPDATE sessions SET resume_note = ? WHERE id = 's1'").run('chú ý: đừng sửa file test');
    expect(db.prepare("SELECT resume_note AS n FROM sessions WHERE id = 's1'").get()).toEqual({ n: 'chú ý: đừng sửa file test' });
  });
});

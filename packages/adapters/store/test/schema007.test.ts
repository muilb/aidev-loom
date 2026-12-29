// Migration 007 (T-06-59, 02 §10.1): `step_runs.files_before` TEXT NULL — mốc file chưa commit trước bước ghi.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion, type Db } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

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

describe('migration 007 — step_runs.files_before (02 §10.1, T-06-59)', () => {
  it('DB rỗng → version mới nhất; cột files_before TEXT cho phép NULL, không mặc định', () => {
    const db: Db = openStore(tempFile());
    cleanups.push(() => db.close());
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(7);
    const col = db.prepare('PRAGMA table_info(step_runs)').all<Col>().find((c) => c.name === 'files_before');
    expect(col).toMatchObject({ type: 'TEXT', notnull: 0, dflt_value: null });
  });

  it('nâng cấp DB version 6 có step run → step run cũ giữ nguyên, files_before NULL; ghi / đọc lại được', () => {
    const file = tempFile();
    const v6 = openStore(file, MIGRATIONS.slice(0, 6));
    v6.exec(`
      INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
      INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, created_at, updated_at)
        VALUES ('s1', 1, 'w1', 'Phiên cũ', '{}', 'failed', 1, 1);
      INSERT INTO step_runs (id, session_id, step_id, attempt, iteration, state, reason) VALUES ('r1', 's1', 'code', 1, 1, 'failed', 'interrupted');
    `);
    v6.close();
    const db = openStore(file);
    cleanups.push(() => db.close());
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const read = () => db.prepare("SELECT state, reason, files_before AS f FROM step_runs WHERE id = 'r1'").get();
    expect(read()).toEqual({ state: 'failed', reason: 'interrupted', f: null });
    db.prepare("UPDATE step_runs SET files_before = ? WHERE id = 'r1'").run('{"src/a.ts":null}');
    expect(read()).toEqual({ state: 'failed', reason: 'interrupted', f: '{"src/a.ts":null}' });
  });
});

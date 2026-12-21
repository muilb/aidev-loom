// Migration 006 (Q1-F14-5, 02 §10.1): `decisions` thêm `error_status`, `error_request_id`, `error_message`, `cause`.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, openStore, schemaVersion, type Db, type Migration } from '../src/index.ts';
import { migration001 } from '../src/migrations/001_phase1.ts';
import { migration002 } from '../src/migrations/002_agent_turns_cost.ts';
import { migration003 } from '../src/migrations/003_phase2.ts';
import { migration004 } from '../src/migrations/004_workspace_pin.ts';
import { migration005 } from '../src/migrations/005_resume_note.ts';
import { tempDbPath } from './helpers.ts';

const V5: readonly Migration[] = [migration001, migration002, migration003, migration004, migration005];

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

describe('migration 006 — decisions: lỗi provider và cause (Q1-F14-5)', () => {
  it('DB rỗng → version mới nhất; bốn cột cho phép NULL, không mặc định', () => {
    const db: Db = openStore(tempFile());
    cleanups.push(() => db.close());
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(6);
    const cols = db.prepare('PRAGMA table_info(decisions)').all<Col>().filter((c) => c.name.startsWith('error_') || c.name === 'cause');
    expect(cols.map((c) => [c.name, c.type, c.notnull, c.dflt_value])).toEqual([
      ['error_code', 'TEXT', 0, null],
      ['error_status', 'INTEGER', 0, null],
      ['error_request_id', 'TEXT', 0, null],
      ['error_message', 'TEXT', 0, null],
      ['cause', 'TEXT', 0, null],
    ]);
  });

  it('nâng cấp DB version 5 có dòng decisions → dòng cũ giữ nguyên, bốn cột NULL', () => {
    const file = tempFile();
    const v5 = openStore(file, V5);
    v5.exec(`
      INSERT INTO decisions (id, point, question_hash, question_json, source, error_code, label, created_at)
        VALUES ('d1', 'step:triage', 'h', '{}', 'default', 'timeout', 'other', 1);
    `);
    v5.close();
    const db = openStore(file);
    cleanups.push(() => db.close());
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(db.prepare("SELECT error_code, label, error_status, error_request_id, error_message, cause FROM decisions WHERE id = 'd1'").get()).toEqual({
      error_code: 'timeout', label: 'other', error_status: null, error_request_id: null, error_message: null, cause: null,
    });
  });
});

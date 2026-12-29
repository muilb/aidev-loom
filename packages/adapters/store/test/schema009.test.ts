// Migration 009 (T-17-36, F17 R15): lần xin giữ chưa rõ kết quả có cột riêng ở `board_link`.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 8: lần giữ giữ nguyên, lần xin dở dang đổi sang cột riêng với đúng mã lệnh và dấu', () => {
  const [ASK, SELF, MARK] = ['01J0000000000000000000000A', '01J0000000000000000000000B', 'a'.repeat(64)];
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v8 = openStore(t.file, MIGRATIONS.slice(0, 8));
  v8.exec(`INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1);
    INSERT INTO board_link (claim_token, project_id, card_id, attempt, created_at, closed_at) VALUES
      ('token-1', 'p1', 'c1', 1, 1, NULL), ('pending:${ASK}:${MARK}', 'p1', 'c2', 1, 2, 2), ('pending:${SELF}:', 'p1', 'c3', 1, 3, 3);`);
  v8.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(db.prepare('SELECT claim_token AS token, asking_mark AS mark, created_at AS at, closed_at AS closed FROM board_link ORDER BY created_at').all()).toEqual([
    { token: 'token-1', mark: null, at: 1, closed: null }, { token: ASK, mark: MARK, at: 2, closed: 2 }, { token: SELF, mark: '', at: 3, closed: 3 },
  ]);
});

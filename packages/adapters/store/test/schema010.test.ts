// Migration 010 (T-17-66, F17 R11): lần nhận nhớ bảng của trạm lúc nhận.
import { afterEach, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 9: lần nhận cũ còn nguyên, chưa có số thay đổi của trạm', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v9 = openStore(t.file, MIGRATIONS.slice(0, 9));
  v9.exec(`INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1);
    INSERT INTO board_accept VALUES ('c1', 'p1', 'h', 'project', 'w', 'normal', 5);`);
  v9.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  expect(db.prepare('SELECT card_id AS card, accepted_at AS at, station_epoch AS epoch, station_seq AS seq FROM board_accept').all()).toEqual([{ card: 'c1', at: 5, epoch: null, seq: null }]);
});

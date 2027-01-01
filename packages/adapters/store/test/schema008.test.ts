// Migration 008 (T-17-04, F17 §6): board_link, board_accept, board_outbox, board_cache.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, MIGRATIONS, openStore, schemaVersion, type Db } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

const SEED = `
  INSERT INTO projects (id, name, path, settings_json, created_at) VALUES ('p1', 'web-shop', 'C:/repo', '{}', 1);
  INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('w1', '{}', 1);
  INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at)
    VALUES ('s1', 1, 'p1', 'w1', 'Phiên 1', '{}', 'running', 1, 1), ('s2', 2, 'p1', 'w1', 'Phiên 2', '{}', 'running', 1, 1);`;

function seeded(): Db {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  db.exec(SEED);
  return db;
}

const link = (db: Db, token: string, session: string | null, card: string, attempt = 1, closedAt: number | null = null): unknown =>
  db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at, closed_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .run(token, session, 'p1', card, attempt, closedAt);

describe('migration 008 — bảng việc nhóm (F17 §6)', () => {
  it('nâng cấp DB version 7: dữ liệu cũ giữ nguyên, có đủ các bảng', () => {
    const t = tempDbPath();
    cleanups.push(t.cleanup);
    const v7 = openStore(t.file, MIGRATIONS.slice(0, 7));
    v7.exec(SEED);
    v7.close();
    const db = openStore(t.file);
    cleanups.push(() => db.close());
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 2 });
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'board_%' ORDER BY name").all<{ name: string }>();
    expect(names.map((r) => r.name)).toEqual(['board_accept', 'board_cache', 'board_link', 'board_note_outbox', 'board_outbox', 'board_plan']);
  });

  it('INV-24: mỗi thẻ có tối đa một lần giữ còn mở; lần đã đóng vẫn giữ lại', () => {
    const db = seeded();
    link(db, 't1', 's1', 'c1', 1, 5);
    link(db, 't2', 's2', 'c1', 2);
    expect(() => link(db, 't3', null, 'c1', 3)).toThrow(/UNIQUE/);
    expect(db.prepare("SELECT session_id AS s FROM board_link WHERE card_id = 'c1' ORDER BY attempt").all()).toEqual([{ s: 's1' }, { s: 's2' }]);
  });

  it('việc tự làm không có session; một session chỉ thuộc một lần giữ; session lạ bị từ chối', () => {
    const db = seeded();
    link(db, 't1', null, 'c1');
    link(db, 't2', null, 'c2');
    link(db, 't3', 's1', 'c3');
    expect(() => link(db, 't4', 's1', 'c4')).toThrow(/UNIQUE/);
    expect(() => link(db, 't5', 'khong-co', 'c5')).toThrow(/FOREIGN KEY/);
  });

  it('R25: hàng chờ giữ thứ tự, không dùng lại số đã xoá, không nhận trùng mã lệnh', () => {
    const db = seeded();
    const add = (id: string) => db.prepare("INSERT INTO board_outbox (command_id, card_id, body_json, created_at) VALUES (?, 'c1', '{}', 1)").run(id);
    add('m1');
    add('m2');
    db.exec('DELETE FROM board_outbox');
    add('m3');
    expect(db.prepare('SELECT seq, command_id AS c, tries FROM board_outbox').all()).toEqual([{ seq: 3, c: 'm3', tries: 0 }]);
    expect(() => add('m3')).toThrow(/UNIQUE/);
  });

  it('R31: không bảng nào có cột cho khoá máy', () => {
    const db = seeded();
    const cols = ['board_link', 'board_accept', 'board_outbox', 'board_cache'].flatMap((t) => db.prepare(`PRAGMA table_info(${t})`).all<{ name: string }>().map((c) => c.name));
    expect(cols.length).toBeGreaterThan(20);
    expect(cols.filter((c) => /key|secret/.test(c))).toEqual([]);
  });
});

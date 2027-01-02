// Migration 020 (T-17-100; F15 R37, F17 R50): hàng chờ gửi ghi nhớ, lý do ở lại máy, sprint lúc bắt đầu. Chạy trên dữ liệu có sẵn.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore, schemaVersion } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng DB version 19 có dữ liệu: dòng cũ giữ nguyên, không ghi nhớ cũ nào được tự gửi; xoá ghi nhớ thì lệnh chờ mất theo', () => {
  const t = tempDbPath('aidev.db');
  cleanups.push(t.cleanup);
  const old = openStore(t.file, MIGRATIONS.slice(0, 19));
  old.exec(`INSERT INTO projects (id, name, path, created_at) VALUES ('p', 'Dự án', '/x', 1);
    INSERT INTO memory_notes (id, project_id, origin, note_json, state, rev, created_at) VALUES ('n1', 'p', 'agent', '{}', 'open', 1, 1), ('n2', 'p', 'engine', '{}', 'open', 1, 1);
    INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt, created_at) VALUES ('t', NULL, 'p', 'c', 1, 1);`);
  const before = [old.prepare('SELECT * FROM memory_notes').all(), old.prepare('SELECT * FROM board_link').all()] as Record<string, unknown>[][];
  old.close();
  const db = openStore(t.file, MIGRATIONS.slice(0, 20));
  cleanups.push(() => db.close());
  expect(schemaVersion(db)).toBe(20);
  expect(db.prepare('SELECT * FROM memory_notes').all()).toEqual(before[0]?.map((r) => ({ ...r, auto_send: null })));
  expect(db.prepare('SELECT * FROM board_link').all()).toEqual(before[1]?.map((r) => ({ ...r, sprint_id: null })));
  expect([db.prepare('PRAGMA foreign_key_check').all(), db.prepare('PRAGMA integrity_check').all()]).toEqual([[], [{ integrity_check: 'ok' }]]);

  const add = db.prepare("INSERT INTO board_note_outbox (command_id, note_id, input_json, created_at) VALUES (?, ?, '{}', 1)");
  add.run('c1', 'n1');
  add.run('c2', 'n2');
  expect(db.prepare('SELECT by_user AS u FROM board_note_outbox').all()).toEqual([{ u: 0 }, { u: 0 }]);
  expect(() => db.exec('UPDATE board_note_outbox SET by_user = 2')).toThrow(/CHECK/);
  expect(() => add.run('c2', 'n1')).toThrow(/UNIQUE/);
  expect(() => add.run('c3', 'không có')).toThrow(/FOREIGN KEY/);
  db.prepare("DELETE FROM memory_notes WHERE id = 'n1'").run();
  expect(db.prepare('SELECT note_id AS n FROM board_note_outbox').all()).toEqual([{ n: 'n2' }]);
});

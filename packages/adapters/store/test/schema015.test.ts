// Migration 015 (T-18-05, F18 R17): ảnh và file chữ đã gửi, theo yêu cầu của session hoặc theo tin của chat.
import { afterEach, expect, it } from 'vitest';
import { MIGRATIONS, openStore } from '../src/index.ts';
import { tempDbPath } from './helpers.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

it('nâng cấp DB version 14: session cũ còn nguyên; mỗi chỗ một đính kèm, đủ cột theo loại, chỉ của session có thật', () => {
  const t = tempDbPath();
  cleanups.push(t.cleanup);
  const v14 = openStore(t.file, MIGRATIONS.slice(0, 14));
  v14.exec(`INSERT INTO workflow_snapshots (hash, workflow_json, created_at) VALUES ('h', '{}', 1);
    INSERT INTO sessions (id, seq, workflow_snapshot, title, params_json, state, resumable, iteration, budget_json, usage_json, pinned, archived, created_at, updated_at)
    VALUES ('s1', 1, 'h', 'cũ', '{}', 'queued', 0, 1, '{}', '{}', 0, 0, 1, 1)`);
  v14.close();
  const db = openStore(t.file);
  cleanups.push(() => db.close());
  const add = (id: string, messageNo: number | null, position: number, o: { session?: string; kind?: string; width?: number | null; chars?: number } = {}) =>
    db.prepare(`INSERT INTO session_inputs (id, session_id, message_no, position, kind, name, media_type, bytes, width, height, chars, hash, state, created_at)
      VALUES (?, ?, ?, ?, ?, 'a', 'image/png', 1, ?, 1, ?, 'x', 'kept', 1)`).run(id, o.session ?? 's1', messageNo, position, o.kind ?? 'image', o.width === undefined ? 1 : o.width, o.chars ?? null);
  add('a', null, 0);
  add('b', null, 1);
  add('c', 1, 0);
  expect(() => add('d', null, 1)).toThrow(/UNIQUE/);
  expect(() => add('d', 1, 0)).toThrow(/UNIQUE/);
  expect(() => add('d', 0, 0)).toThrow(/CHECK/);
  expect(() => add('d', 2, 0, { width: null })).toThrow(/CHECK/);
  expect(() => add('d', 2, 0, { kind: 'text', chars: 3 })).toThrow(/CHECK/);
  expect(() => add('d', 2, 0, { session: 's2' })).toThrow(/FOREIGN KEY/);
  expect(db.prepare('SELECT s.title, COUNT(*) AS n FROM session_inputs i JOIN sessions s ON s.id = i.session_id').all()).toEqual([{ title: 'cũ', n: 3 }]);
});

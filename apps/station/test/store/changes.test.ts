// AC-17-31, R34 (phần kho): lịch sử chỉ thêm được, và dòng nào của thẻ cũng có người và máy.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Db } from '@aidev/adapter-store';
import { type Change, appendChange, lastSeq } from '../../src/store/changes.ts';
import { openStationStore } from '../../src/store/index.ts';

const id = (n: number): string => String(n).padStart(26, '0');
const [AN, MAY, WS, API] = [id(1), id(2), id(3), id(4)];
const CHANGE: Omit<Change, 'projectId'> = { kind: 'project', action: 'project.create' };

let db: Db;
beforeEach(() => {
  db = openStationStore(':memory:', 1);
  db.prepare("INSERT INTO members VALUES (?, 'An', 1)").run(AN);
  db.prepare("INSERT INTO devices (id, member_id, name, key_hash, created_at) VALUES (?, ?, 'Máy An', 'x', 1)").run(MAY, AN);
  for (const [project, key] of [[WS, 'WS'], [API, 'API']]) db.prepare("INSERT INTO projects VALUES (?, ?, 'web-shop', NULL, 1)").run(project, key);
});
afterEach(() => db.close());
const append = (projectId: string, change = CHANGE): number => appendChange(db, { memberId: AN, deviceId: MAY }, 1, { ...change, projectId });

it('số thứ tự tăng dần riêng trong từng project', () => {
  expect([append(WS), append(WS), append(API), append(WS)]).toEqual([1, 2, 1, 3]);
  expect([lastSeq(db, WS), lastSeq(db, API)]).toEqual([3, 1]);
});

it('AC-17-31: không sửa, xoá hay chèn đè được dòng lịch sử', () => {
  append(WS);
  const rows = db.prepare('SELECT * FROM changes').all();
  for (const sql of [
    "UPDATE changes SET reason = 'x'", 'DELETE FROM changes', "UPDATE OR REPLACE changes SET action = 'card.move'",
    'INSERT OR REPLACE INTO changes SELECT * FROM changes',
  ]) {
    expect(() => db.exec(sql), sql).toThrow('history_is_append_only');
  }
  expect(db.prepare('SELECT * FROM changes').all()).toEqual(rows);
});

it('R34: chỉ thay đổi về thành viên được thiếu người và máy, vì người giữ trạm làm bằng dòng lệnh', () => {
  const nobody = { memberId: null, deviceId: null };
  expect(() => appendChange(db, nobody, 1, { kind: 'project', projectId: WS, action: 'project.create' })).toThrow('CHECK');
  expect(appendChange(db, nobody, 1, { kind: 'members', projectId: WS, action: 'device.revoke' })).toBe(1);
});

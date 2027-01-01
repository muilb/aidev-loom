// Kho của trạm ghi đè chỗ trống khi xoá hay sửa dòng (plan F17 §9).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openStationStore } from '../../src/store/index.ts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-erase-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('T-17-08: dòng đã xoá hay đã sửa không còn trong file DB, kể cả chữ dài qua nhiều trang và sau khi mở lại', () => {
  const file = path.join(dir, 'station.db');
  const marks = ['dong-ngan', 'dong-dai', 'dong-sua'];
  openStationStore(file, 1_000).close();
  const db = openStationStore(file, 2_000);
  const has = (): boolean[] => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bytes = fs.readFileSync(file);
    return marks.map((m) => bytes.includes(m));
  };
  try {
    const add = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    add.run('a', marks[0]);
    add.run('b', `${marks[1]} `.repeat(2_000));
    add.run('c', marks[2]);
    expect(has()).toEqual([true, true, true]);
    db.exec("DELETE FROM meta WHERE key IN ('a', 'b'); UPDATE meta SET value = 'moi' WHERE key = 'c'");
    expect(has()).toEqual([false, false, false]);
  } finally {
    db.close();
  }
});

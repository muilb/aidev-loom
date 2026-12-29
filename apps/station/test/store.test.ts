// T-17-05: trạm chạy cả trên Linux (ADR-019), nên CI chạy file này trên ubuntu và Windows để biết `better-sqlite3` dùng được ở cả hai.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, type Migration } from '@aidev/adapter-store';
import { afterEach, beforeEach, expect, it } from 'vitest';

const MIGRATIONS: readonly Migration[] = [{ version: 1, name: 'thu', sql: 'CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL) STRICT;' }];

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-store-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('T-17-05: mở file DB bằng bộ migration riêng của trạm, ghi rồi mở lại vẫn đọc được', () => {
  const file = path.join(dir, 'station.db');
  const first = openStore(file, MIGRATIONS);
  first.prepare('INSERT INTO notes (text) VALUES (?)').run('Thẻ đầu tiên');
  first.close();

  const again = openStore(file, MIGRATIONS);
  try {
    expect(again.prepare('SELECT text FROM notes').all()).toEqual([{ text: 'Thẻ đầu tiên' }]);
    // Bộ migration riêng: không kéo theo bảng của app.
    expect(again.prepare("SELECT name FROM sqlite_master WHERE name = 'sessions'").all()).toEqual([]);
  } finally {
    again.close();
  }
});

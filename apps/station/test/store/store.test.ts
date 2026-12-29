// T-17-05, T-17-08: trạm chạy cả trên Linux (ADR-019), nên CI chạy file này trên ubuntu và Windows để biết `better-sqlite3` dùng được ở cả hai.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IdSchema } from '@aidev/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openStationStore, readEpoch } from '../../src/store/index.ts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'station-store-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

it('T-17-08: mở file DB của trạm, đóng rồi mở lại vẫn cùng mã đợt dữ liệu; không kéo theo bảng của app', () => {
  const file = path.join(dir, 'station.db');
  const first = openStationStore(file, 1_000);
  const epoch = readEpoch(first);
  first.close();

  const again = openStationStore(file, 2_000);
  try {
    expect(IdSchema.parse(readEpoch(again))).toBe(epoch);
    expect(again.prepare("SELECT name FROM sqlite_master WHERE name = 'sessions'").all()).toEqual([]);
  } finally {
    again.close();
  }
});

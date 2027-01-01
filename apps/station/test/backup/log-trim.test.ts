// Nhịp dọn file ghi tạm của trạm (plan F17 §9), trên DB thật.
import fs from 'node:fs';
import path from 'node:path';
import { openStationStore } from '@aidev/station-board';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startLogTrim } from '../../src/backup/log-trim.ts';
import { tempPath } from '../setup/temp.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('dọn lúc khởi động rồi mỗi 10 phút; có nơi khác đang đọc thì 30 giây sau thử lại; dừng rồi thì thôi; lỗi thì báo', () => {
  const file = path.join(tempPath(), 'station.db');
  const [db, reader] = [openStationStore(file, 1), openStationStore(file, 1)];
  const size = (): number => fs.statSync(`${file}-wal`).size;
  const write = (): void => void db.prepare("INSERT INTO meta (key, value) VALUES ('a', 'x') ON CONFLICT (key) DO UPDATE SET value = value || 'x'").run();
  const errors: unknown[] = [];
  write();
  const stop = startLogTrim(db, (e) => errors.push(e));
  expect(size()).toBe(0);
  write();
  vi.advanceTimersByTime(9 * 60_000);
  expect(size()).toBeGreaterThan(0);
  reader.exec('BEGIN; SELECT * FROM meta;');
  vi.advanceTimersByTime(60_000);
  expect(size()).toBeGreaterThan(0);
  reader.exec('COMMIT');
  vi.advanceTimersByTime(30_000);
  expect(size()).toBe(0);
  stop();
  write();
  vi.advanceTimersByTime(60 * 60_000);
  expect([size() > 0, errors]).toEqual([true, []]);
  reader.close();
  db.close();
  startLogTrim(db, (e) => errors.push(e))();
  expect(errors).toHaveLength(1);
});

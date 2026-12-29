// AC-17-33 (thư mục sao lưu), F17 R32, R32b: chụp trên đĩa thật.
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '@aidev/adapter-store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listBackups, startDailyBackup, writeBackup } from '../../src/backup/snapshot.ts';
import { createHome, openHome } from '../../src/setup/home.ts';
import { NotPrivateError, assertPrivate } from '../../src/setup/private-path.ts';
import { openToEveryone, tempPath } from '../setup/temp.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 29, 9, 30).getTime();
const opened: Db[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const db of opened.splice(0)) db.close();
});

function station() {
  const dir = tempPath();
  createHome(dir, { name: 'Trạm thử', host: '127.0.0.1', port: 7443, allowPublicAddress: false }, NOW);
  const open = (): Db => {
    const { db } = openHome(dir, NOW);
    opened.push(db);
    return db;
  };
  const close = () => opened.splice(0).forEach((db) => db.close());
  return { dir, backups: `${dir}-backup`, open, close };
}
describe('chụp', () => {
  it('AC-17-33: tạo thư mục chỉ tài khoản này đọc được; bản chụp là một DB trọn vẹn, không có khoá riêng của chứng chỉ', () => {
    const s = station();
    const db = s.open();
    db.prepare("INSERT INTO projects VALUES ('p1', 'WS', 'web-shop', NULL, 1)").run();
    const file = writeBackup(db, s.backups, 'manual', NOW);
    expect(() => assertPrivate(s.backups)).not.toThrow();
    expect(path.basename(file)).toBe('station-manual-2026-12-29T09-30-00.db');
    expect(fs.readdirSync(s.backups)).toEqual([path.basename(file)]);
    const content = fs.readFileSync(file);
    expect(content.includes('SQLite format 3')).toBe(true);
    expect(content.includes('web-shop')).toBe(true);
    expect(content.includes('PRIVATE KEY')).toBe(false);
  });

  it('AC-17-33: thư mục sao lưu mở cho người khác → không ghi bản mới vào đó, kèm lỗi; bản cũ còn nguyên', () => {
    const s = station();
    const db = s.open();
    writeBackup(db, s.backups, 'daily', NOW);
    openToEveryone(s.backups);
    expect(() => writeBackup(db, s.backups, 'daily', NOW + DAY)).toThrow(NotPrivateError);
    const onError = vi.fn();
    startDailyBackup(db, s.backups, onError, () => NOW + DAY)();
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(NotPrivateError));
    expect(listBackups(s.backups)).toEqual(['station-daily-2026-12-29.db']);
  });

  it('R32: mỗi ngày một bản, giữ 14 bản mới nhất; chụp tay nhiều lần không đẩy mất bản hằng ngày, file khác không bị đụng', () => {
    vi.useFakeTimers();
    const s = station();
    const db = s.open();
    let now = NOW;
    const stop = startDailyBackup(db, s.backups, (e) => { throw e; }, () => now);
    fs.writeFileSync(path.join(s.backups, 'ghi-chu.txt'), 'x');
    const daily = () => listBackups(s.backups).filter((name) => name.includes('daily'));
    vi.advanceTimersByTime(3 * 60 * 60 * 1000);
    expect(daily()).toEqual(['station-daily-2026-12-29.db']);
    for (let i = 1; i <= 15; i++) {
      now = NOW + i * DAY;
      vi.advanceTimersByTime(60 * 60 * 1000);
    }
    for (let i = 0; i < 16; i++) writeBackup(db, s.backups, 'manual', now + i * 1000);
    expect(daily()).toHaveLength(14);
    expect([daily()[0], daily().at(-1)]).toEqual(['station-daily-2027-01-13.db', 'station-daily-2026-12-31.db']);
    expect(listBackups(s.backups)).toHaveLength(28);
    expect(fs.existsSync(path.join(s.backups, 'ghi-chu.txt'))).toBe(true);
    stop();
    now += DAY;
    vi.advanceTimersByTime(DAY);
    expect(daily()[0]).toBe('station-daily-2027-01-13.db');
  });
});

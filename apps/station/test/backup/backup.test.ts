// AC-17-18, AC-17-33 (thư mục sao lưu), F17 R32, R32b: chụp và khôi phục trên đĩa thật.
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '@aidev/adapter-store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInvite, joinStation, listDevices, revokeDevice } from '../../src/access/members.ts';
import { NotABackupError, restoreBackup } from '../../src/backup/restore.ts';
import { listBackups, startDailyBackup, writeBackup } from '../../src/backup/snapshot.ts';
import { applyCommand } from '../../src/board/apply.ts';
import { readProjects } from '../../src/board/view.ts';
import { createHome, openHome } from '../../src/setup/home.ts';
import { NotPrivateError, assertPrivate } from '../../src/setup/private-path.ts';
import { newId } from '../../src/store/ids.ts';
import { readEpoch } from '../../src/store/index.ts';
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
function join(db: Db, name: string) {
  const invite = createInvite(db, name, NOW);
  const joined = 'code' in invite ? joinStation(db, { code: invite.code, deviceName: `Máy ${name}` }, NOW) : undefined;
  if (!joined) throw new Error('không vào được trạm');
  const author = { memberId: joined.member.id, deviceId: joined.deviceId };
  const project = (key: string) => applyCommand({ db, now: NOW, author }, { commandId: newId(NOW), name: 'project.create', input: { key, name: key, repoUrl: null } });
  return { ...joined, project };
}
const keys = (db: Db) => readProjects(db).map((p) => p.key);

describe('chụp', () => {
  it('AC-17-33: tạo thư mục chỉ tài khoản này đọc được; bản chụp là một DB trọn vẹn, không có khoá riêng của chứng chỉ', () => {
    const s = station();
    const db = s.open();
    join(db, 'An').project('WS');
    const file = writeBackup(db, s.backups, 'manual', NOW);
    expect(() => assertPrivate(s.backups)).not.toThrow();
    expect(path.basename(file)).toBe('station-manual-2026-12-29T09-30-00.db');
    expect(fs.readdirSync(s.backups)).toEqual([path.basename(file)]);
    const content = fs.readFileSync(file);
    expect(content.includes('SQLite format 3')).toBe(true);
    expect(content.includes('WS')).toBe(true);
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

describe('khôi phục', () => {
  it('AC-17-18: về đúng bản đã chụp, đổi mã đợt dữ liệu để app tải lại; dữ liệu trước đó được giữ dưới tên khác', () => {
    const s = station();
    const db = s.open();
    const an = join(db, 'An');
    an.project('WS');
    const epoch = readEpoch(db);
    const file = writeBackup(db, s.backups, 'daily', NOW);
    an.project('API');
    s.close();
    const { previous, toInviteAgain } = restoreBackup(s.dir, file, NOW + DAY);
    const after = s.open();
    expect(keys(after)).toEqual(['WS']);
    expect(readEpoch(after)).not.toBe(epoch);
    expect(toInviteAgain).toEqual([]);
    s.close();
    expect(restoreBackup(s.dir, previous ?? '', NOW + 2 * DAY).previous).not.toBe(previous);
    expect(keys(s.open())).toEqual(['API', 'WS']);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('khoá thu hồi sau lúc chụp vẫn bị thu hồi, mã mời cũ hết dùng được; máy vào sau lúc chụp được báo để mời lại', () => {
    const s = station();
    const db = s.open();
    const [an, binh] = [join(db, 'An'), join(db, 'Bình')];
    const invite = createInvite(db, 'Chi', NOW);
    const file = writeBackup(db, s.backups, 'daily', NOW);
    revokeDevice(db, binh.deviceId, NOW + 1);
    join(db, 'Dũng');
    revokeDevice(db, join(db, 'Hà').deviceId, NOW + 1);
    s.close();
    expect(restoreBackup(s.dir, file, NOW + 2).toInviteAgain).toEqual(['Dũng · Máy Dũng']);
    const after = s.open();
    expect(listDevices(after).map((d) => [d.id, d.revokedAt])).toEqual([[an.deviceId, null], [binh.deviceId, NOW + 1]]);
    expect(joinStation(after, { code: 'code' in invite ? invite.code : '', deviceName: 'x' }, NOW + 3)).toBeUndefined();
  });

  it('AC-17-18: khôi phục sang trạm mới tạo trên máy khác → có đủ bảng, khoá của các máy dùng tiếp được', () => {
    const [from, to] = [station(), station()];
    const db = from.open();
    const an = join(db, 'An');
    an.project('WS');
    const file = writeBackup(db, from.backups, 'daily', NOW);
    expect(restoreBackup(to.dir, file, NOW)).toMatchObject({ toInviteAgain: null });
    const after = to.open();
    expect([keys(after), listDevices(after).map((d) => [d.id, d.revokedAt])]).toEqual([['WS'], [[an.deviceId, null]]]);
  });

  it('file không phải bản sao lưu → từ chối, dữ liệu đang có không đổi, không để lại file thừa', () => {
    const s = station();
    const db = s.open();
    join(db, 'An').project('WS');
    s.close();
    const before = fs.readdirSync(s.dir).sort();
    const other = tempPath('khac');
    for (const content of ['', 'không phải DB', undefined]) {
      if (content === undefined) fs.rmSync(other);
      else fs.writeFileSync(other, content);
      expect(() => restoreBackup(s.dir, other, NOW), String(content)).toThrow(NotABackupError);
      expect(fs.readdirSync(s.dir).sort()).toEqual(before);
    }
    expect(keys(s.open())).toEqual(['WS']);
  });

  it('dữ liệu đang có đã hỏng hoặc mất → vẫn khôi phục được, và nói rõ là không biết khoá nào đã thu hồi', () => {
    const s = station();
    const db = s.open();
    join(db, 'An').project('WS');
    const file = writeBackup(db, s.backups, 'daily', NOW);
    s.close();
    const live = path.join(s.dir, 'station.db');
    fs.writeFileSync(live, 'hỏng');
    expect(restoreBackup(s.dir, file, NOW)).toEqual({ previous: expect.stringContaining('station-before-restore-'), toInviteAgain: null });
    fs.rmSync(live);
    fs.writeFileSync(`${live}-wal`, 'phần còn sót');
    expect(restoreBackup(s.dir, file, NOW + 1000)).toEqual({ previous: null, toInviteAgain: null });
    expect(fs.existsSync(`${live}-wal`)).toBe(false);
    expect(keys(s.open())).toEqual(['WS']);
  });
});

// T-17-42: `install-task.ps1` chỉ đăng ký khi thư mục chương trình đúng quyền. Không test nào ở đây đi tới bước đăng ký: lượt đăng ký
// thật nằm ở `build/smoke.ts`.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { makePrivateDir } from '../../src/setup/private-path.ts';
import { tempPath } from './temp.ts';

const SYSTEM32 = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
const SHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const GUIDE = fs.readFileSync(path.resolve(import.meta.dirname, '../../install/HUONG-DAN.md'), 'utf8');
const USERS = '*S-1-5-32-545';
const EVERYONE = '*S-1-1-0';

function program(): string {
  const dir = tempPath('chương trình');
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  makePrivateDir(dir);
  for (const file of ['node.exe', path.join('app', 'station.mjs')]) fs.writeFileSync(path.join(dir, file), '');
  fs.copyFileSync(path.resolve(import.meta.dirname, '../../install/install-task.ps1'), path.join(dir, 'install-task.ps1'));
  return dir;
}
/** Không có `-Data`, hoặc `-Data` sai, nên script luôn dừng trước khi đăng ký; chữ báo nói nó dừng ở bước nào. */
function install(dir: string, ...args: string[]): string {
  const { status, stderr } = spawnSync(SHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'install-task.ps1'), ...args], { encoding: 'utf8' });
  expect(status).not.toBe(0);
  // PowerShell ngắt dòng theo bề rộng cửa sổ, có thể giữa một từ.
  return stderr.replace(/\s+/g, '');
}
const grant = (target: string, right: string): void => void execFileSync(path.join(SYSTEM32, 'icacls.exe'), [target, '/grant', right], { stdio: 'ignore' });

it.runIf(process.platform === 'win32')('thư mục đúng quyền → qua bước kiểm; người khác chỉ đọc được cũng qua', { timeout: 60_000 }, () => {
  const dir = program();
  expect(install(dir)).toContain('Thieu-Data');
  grant(dir, `${USERS}:(OI)(CI)RX`);
  expect(install(dir)).toContain('Thieu-Data');
});

it.runIf(process.platform === 'win32').each([
  ['cả thư mục', '.', `${USERS}:(OI)(CI)M`], ['chỉ thư mục gốc', '.', `${EVERYONE}:(WD)`], ['một file chương trình', 'node.exe', `${USERS}:W`],
  ['file trong thư mục con', path.join('app', 'station.mjs'), `${EVERYONE}:F`], ['quyền đổi quyền', 'app', `${USERS}:(WDAC)`],
])('tài khoản khác sửa được %s → từ chối', { timeout: 60_000 }, (_, target, right) => {
  const dir = program();
  grant(path.join(dir, target), right);
  expect(install(dir)).toContain('Taikhoankhacsuaduoc');
});

it.runIf(process.platform === 'win32')('thư mục dữ liệu nằm trong thư mục chương trình → từ chối, viết hoa hay thường đều vậy', { timeout: 60_000 }, () => {
  const dir = program();
  const data = path.join(dir, 'Data');
  fs.mkdirSync(data);
  for (const given of [data, data.toUpperCase(), dir]) expect(install(dir, '-Data', given), given).toMatch(/Thumucdulieu.*namtrongthumucchuongtrinh.*C:\\aidev-station-data/);
});

it.runIf(process.platform === 'win32')('thư mục sao lưu nằm trong thư mục chương trình → từ chối', { timeout: 60_000 }, () => {
  const dir = program();
  const data = tempPath('dữ liệu');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'station.json'), JSON.stringify({ backupDir: path.join(dir, 'sao lưu') }));
  expect(install(dir, '-Data', data)).toMatch(/Thumucsaoluu.*namtrongthumucchuongtrinh.*D:\\aidev-station-backup/);
});

it('hướng dẫn: mỗi lệnh xoá hay gọi PowerShell chỉ có một cách viết', () => {
  expect(GUIDE).not.toContain('Remove-Item');
  expect(GUIDE.match(/^ *powershell .+$/gm)?.every((line) => line.includes(' -NoProfile '))).toBe(true);
});

it('T-17-72: hướng dẫn luôn tắt lịch gọi lại trước khi dừng trạm, không thì trạm tự chạy giữa lúc khôi phục hay lên bản mới', () => {
  const stops = GUIDE.split('Stop-ScheduledTask').slice(0, -1);
  expect(stops.length).toBeGreaterThan(1);
  for (const before of stops) expect(before.slice(-60)).toContain('Disable-ScheduledTask "AIDev Station"');
  expect(/## Khôi phục\s+1\. (.*)/.exec(GUIDE)?.[1]).toContain('[Windows](#windows)');
});

it.runIf(process.platform === 'win32')('lệnh xoá trong hướng dẫn chỉ xoá đúng thư mục chương trình', { timeout: 60_000 }, () => {
  const command = /^ *(cmd \/c rmdir .+)$/m.exec(GUIDE)?.[1] ?? '';
  const programs = tempPath('Program Files');
  const elsewhere = tempPath('nơi khác');
  const dir = path.join(programs, 'aidev-station-win32-x64');
  const kept = path.join(elsewhere, 'giữ lại.txt');
  fs.mkdirSync(path.join(dir, 'app'), { recursive: true });
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.writeFileSync(kept, '');
  fs.writeFileSync(path.join(dir, 'app', 'station.mjs'), '');
  const remove = () => execFileSync(SHELL, ['-NoProfile', '-Command', `$env:ProgramFiles = '${programs}'; if ($env:ProgramFiles -ne '${programs}') { throw 'ProgramFiles' }; ${command}`]);
  fs.symlinkSync(elsewhere, path.join(dir, 'app', 'liên kết'), 'junction');
  remove();
  expect([fs.existsSync(dir), fs.existsSync(kept)]).toEqual([false, true]);
  fs.symlinkSync(elsewhere, dir, 'junction');
  remove();
  expect([fs.existsSync(dir), fs.existsSync(kept)]).toEqual([false, true]);
});

it('mục Khôi phục có dừng trạm thì phải bật lại lịch trước khi chạy: thiếu thì lần bật máy sau trạm không tự lên', () => {
  const restore = GUIDE.split('\n## ').find((x) => x.startsWith('Khôi phục')) ?? '';
  const at = ['Dừng hẳn trạm', 'Enable-ScheduledTask "AIDev Station"', 'Start-ScheduledTask "AIDev Station"'].map((x) => restore.indexOf(x));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

it('mỗi lần tắt lịch đều có bước bật lại hoặc đăng ký lại lịch ở sau', () => {
  const after = GUIDE.split('Disable-ScheduledTask "AIDev Station"').slice(1);
  expect(after.length).toBeGreaterThan(0);
  for (const rest of after) expect(rest).toMatch(/Enable-ScheduledTask "AIDev Station"|install-task\.ps1 -Data/);
});

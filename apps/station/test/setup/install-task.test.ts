// T-17-42: `install-task.ps1` chỉ đăng ký khi thư mục chương trình đúng quyền. Không test nào ở đây đi tới bước đăng ký: lượt đăng ký
// thật nằm ở `build/smoke.ts`.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { makePrivateDir } from '../../src/setup/private-path.ts';
import { tempPath } from './temp.ts';

const SYSTEM32 = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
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
/** Không có `-Data` nên script luôn dừng trước khi đăng ký; chữ báo nói nó dừng ở bước nào. */
function install(dir: string): string {
  const shell = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { status, stderr } = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'install-task.ps1')], { encoding: 'utf8' });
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

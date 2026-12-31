// Chạy thử bản cài trạm như người giữ trạm: giải nén ra chỗ khác có khoảng trắng và chữ có dấu trong đường dẫn, không dùng `node` hay gì của repo, đi từ `init` tới `restore`.
// Windows có quyền quản trị (runner CI) thì cài thêm vào Program Files, đăng ký Task Scheduler rồi gỡ.
import { type SpawnSyncReturns, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ARCHIVE, PACKAGE_NAME, TAR } from './package.ts';

const WINDOWS = process.platform === 'win32';
const SYSTEM_ROOT = process.env['SystemRoot'] ?? 'C:\\Windows';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev trạm '));
let home = path.join(temp, PACKAGE_NAME);
const data = path.join(temp, 'dữ liệu');
// Không để lọt `node` của máy build.
const env = { ...process.env, PATH: WINDOWS ? path.join(SYSTEM_ROOT, 'System32') : '/usr/bin:/bin', Path: undefined, NODE_OPTIONS: undefined };

/** `tar.exe` của Windows không đọc được đường dẫn có dấu ở tham số: chép file nén vào thư mục đích rồi gọi bằng tên trần. */
function unpack(dir: string): void {
  const archive = path.join(dir, path.basename(ARCHIVE));
  fs.copyFileSync(ARCHIVE, archive);
  execFileSync(TAR, ['-xf', path.basename(ARCHIVE)], { cwd: dir });
  fs.rmSync(archive);
}

function check(ok: boolean, what: string, detail = ''): void {
  if (!ok) throw new Error(`bản cài trạm: ${what}\n${detail}`);
  console.log(`đạt: ${what}`);
}
function station(...args: string[]): SpawnSyncReturns<string> {
  const all = [...args, '--data', data];
  if (!WINDOWS) return spawnSync(path.join(home, 'station'), all, { env, encoding: 'utf8' });
  // File `.cmd` chỉ chạy được qua cmd; tham số ở đây đều do script này đặt.
  return spawnSync([path.join(home, 'station.cmd'), ...all].map((a) => `"${a}"`).join(' '), { env, encoding: 'utf8', shell: true });
}
function run(what: string, expected: string, ...args: string[]): string {
  const { status, stdout, stderr } = station(...args);
  check(status === 0 && stdout.includes(expected), what, `mã thoát ${status}\n${stdout}${stderr}`);
  return stdout;
}
async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise((ready) => server.once('listening', ready));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}
async function untilRunning(yes: boolean, what: string): Promise<void> {
  const log = path.join(data, 'station.log');
  let last = '';
  for (let i = 0; i < 30; i++) {
    last = station('status').stdout;
    if (last.includes('": đang chạy') === yes) return check(true, what);
    await sleep(1000);
  }
  check(false, what, `${last}${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : 'không có station.log'}`);
}

async function runByHand(): Promise<void> {
  const program = path.join(home, WINDOWS ? 'node.exe' : 'node');
  const args = [path.join(home, 'app', 'station.mjs'), 'start', '--data', data, '--log', path.join(data, 'station.log')];
  const child = spawn(program, args, { env, stdio: 'ignore' });
  const exited = new Promise<number | null>((done) => child.once('exit', done));
  try {
    await untilRunning(true, 'start, status');
    run('invite', 'Mã mời cho An', 'invite', 'An');
    run('backup now', 'station-manual-', 'backup', 'now');
  } finally {
    child.kill('SIGTERM');
  }
  const code = await exited;
  // Windows không có SIGTERM: tiến trình bị dừng ngay, giống khi Task Scheduler dừng trạm.
  check(WINDOWS || code === 0, 'dừng trạm', `mã thoát ${code}`);
  check(fs.readFileSync(path.join(data, 'station.log'), 'utf8').includes('đang chạy'), 'ghi station.log');
  const newest = run('danh sách bản sao lưu', 'station-daily-', 'restore').split(/\r?\n/)[1] ?? '';
  run('restore', 'Đã khôi phục', 'restore', newest);
}

/** Chạy đúng các dòng lệnh có tên `verbs` mà hướng dẫn bảo chép, với `Program Files` là `programs`. Phải đặt ngay trong lệnh: Windows tự đặt lại biến này cho tiến trình mới. */
function runGuide(shell: string, programs: string, ...verbs: string[]): void {
  const guide = fs.readFileSync(path.join(import.meta.dirname, '../install/HUONG-DAN.md'), 'utf8');
  const command = verbs.map((verb) => {
    const [line, ...others] = new Set([...guide.matchAll(new RegExp(`^ *(${verb} .+)$`, 'gm'))].map((m) => m[1]));
    if (line === undefined || others.length > 0) throw new Error(`bản cài trạm: hướng dẫn phải có lệnh ${verb}, chỗ nào cũng viết giống nhau`);
    return line;
  }).join('; ');
  const downloads = path.join(os.homedir(), 'Downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const archive = path.join(downloads, path.basename(ARCHIVE));
  // `COPYFILE_EXCL`: không đè lên bản người dùng tự tải.
  fs.copyFileSync(ARCHIVE, archive, fs.constants.COPYFILE_EXCL);
  try {
    // PowerShell 7 của máy build để lại `PSModulePath` mà bản 5.1 không dùng được; cửa sổ người dùng tự mở thì không có.
    execFileSync(shell, ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'; $env:ProgramFiles = '${programs}'; if ($env:ProgramFiles -ne '${programs}') { throw 'ProgramFiles' }; ${command}`], { stdio: 'inherit', env: { ...process.env, PSModulePath: undefined } });
  } finally {
    fs.rmSync(archive);
  }
}

async function runByTaskScheduler(): Promise<void> {
  const shell = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const icacls = (...args: string[]) => execFileSync(path.join(SYSTEM_ROOT, 'System32', 'icacls.exe'), args, { stdio: 'ignore' });
  const real = process.env['ProgramFiles'] ?? 'C:\\Program Files';
  const programs = fs.mkdtempSync(path.join(real, 'aidev trạm '));
  home = path.join(programs, PACKAGE_NAME);
  const name = `aidev-station-smoke-${process.pid}`;
  const task = (...args: string[]) => execFileSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(home, 'install-task.ps1'), '-TaskName', name, ...args], { stdio: 'inherit' });
  let registered = false;
  try {
    const program = path.join(home, 'node.exe');
    const app = path.join(home, 'app', 'station.mjs');
    runGuide(shell, programs, 'Expand-Archive');
    check(fs.existsSync(program), 'lệnh giải nén trong hướng dẫn');
    const leftover = path.join(home, 'app', 'file của bản cũ.mjs');
    fs.writeFileSync(leftover, '');
    fs.writeFileSync(app, 'bản cũ');
    runGuide(shell, programs, 'cmd /c rmdir', 'Expand-Archive');
    check(fs.statSync(app).size > 1000 && !fs.existsSync(leftover) && fs.existsSync(path.join(data, 'station.log')), 'lên bản mới không để lại file cũ, dữ liệu còn nguyên');
    check(!fs.existsSync(path.join(real, PACKAGE_NAME)), 'không ghi vào Program Files thật của máy');
    icacls(program, '/grant', '*S-1-5-32-545:M');
    const refused = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(home, 'install-task.ps1'), '-TaskName', name, '-Data', data], { encoding: 'utf8' });
    check(refused.status !== 0 && refused.stderr.replace(/\s+/g, '').includes('Taikhoankhac'), 'quyền thư mục chương trình không đúng thì không đăng ký', `${refused.stdout}${refused.stderr}`);
    icacls(program, '/reset');
    registered = true;
    task('-Data', data);
    await untilRunning(true, 'Task Scheduler chạy trạm');
    const plan = execFileSync(shell, ['-NoProfile', '-Command', `$t = Get-ScheduledTask '${name}'; $b = $t.Triggers[0]; "$($b.CimClass.CimClassName) $($b.Delay) $($b.Repetition.Interval) [$($b.Repetition.Duration)] $($t.Settings.MultipleInstances)"`], { encoding: 'utf8', env: { ...process.env, PSModulePath: undefined } });
    check(plan.trim() === 'MSFT_TaskBootTrigger PT1M PT5M [] IgnoreNew', 'chờ một phút sau khi bật máy, 5 phút gọi lại một lần, đang chạy thì bỏ qua', plan);
    check(fs.readFileSync(path.join(data, 'task-name.txt'), 'utf8') === name, 'ghi tên lịch để `status` tìm đúng');
    task('-Remove');
    registered = false;
    await untilRunning(false, 'gỡ khỏi Task Scheduler');
  } finally {
    if (registered) spawnSync(shell, ['-NoProfile', '-Command', `Stop-ScheduledTask '${name}'; Unregister-ScheduledTask '${name}' -Confirm:$false`]);
    fs.rmSync(programs, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

try {
  unpack(temp);
  run('init', 'Đã tạo trạm', 'init', '--host', '127.0.0.1', '--port', String(await freePort()));
  await runByHand();
  if (WINDOWS && process.env['CI'] !== undefined) await runByTaskScheduler();
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// Chạy thử bản cài trạm như người giữ trạm: giải nén ra chỗ khác có khoảng trắng và chữ có dấu trong đường dẫn, không dùng `node` hay gì của repo, đi từ `init` tới `restore`.
// Windows có quyền quản trị (runner CI) thì chạy cả lượt đăng ký Task Scheduler rồi gỡ.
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
const home = path.join(temp, PACKAGE_NAME);
const data = path.join(temp, 'dữ liệu');
// Không để lọt `node` của máy build.
const env = { ...process.env, PATH: WINDOWS ? path.join(SYSTEM_ROOT, 'System32') : '/usr/bin:/bin', Path: undefined, NODE_OPTIONS: undefined };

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

async function runByTaskScheduler(): Promise<void> {
  const shell = path.join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const task = (...args: string[]) => execFileSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(home, 'install-task.ps1'), '-TaskName', `aidev-station-smoke-${process.pid}`, ...args], { stdio: 'inherit' });
  try {
    task('-Data', data);
    await untilRunning(true, 'Task Scheduler chạy trạm');
  } finally {
    task('-Remove');
  }
  await untilRunning(false, 'gỡ khỏi Task Scheduler');
}

try {
  execFileSync(TAR, ['-xf', ARCHIVE, '-C', temp]);
  run('init', 'Đã tạo trạm', 'init', '--host', '127.0.0.1', '--port', String(await freePort()));
  await runByHand();
  if (WINDOWS && process.env['CI'] !== undefined) await runByTaskScheduler();
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

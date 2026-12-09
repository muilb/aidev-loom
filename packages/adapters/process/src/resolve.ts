// Resolve executable thành đường dẫn tuyệt đối — không bao giờ lấy từ cwd (01 §6.3, F10 R3). Spike S6.
import fs from 'node:fs';
import path from 'node:path';
import { getEnvCI } from './env.ts';

/** Chỉ các đuôi chạy trực tiếp được (spawn / cmd.exe). `.js`, `.vbs`… trong PATHEXT bị bỏ qua. */
const RUNNABLE_EXT = ['.COM', '.EXE', '.BAT', '.CMD'];

export class ExecutableNotFoundError extends Error {
  readonly command: string;
  constructor(command: string, reason: string) {
    super(`Không tìm thấy lệnh '${command}': ${reason}`);
    this.name = 'ExecutableNotFoundError';
    this.command = command;
  }
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function extensions(env: Readonly<Record<string, string | undefined>>): string[] {
  const raw = getEnvCI(env, 'PATHEXT') ?? RUNNABLE_EXT.join(';');
  const list = raw.split(';').map((e) => e.trim().toUpperCase()).filter((e) => RUNNABLE_EXT.includes(e));
  return list.length > 0 ? list : RUNNABLE_EXT;
}

function candidates(base: string, exts: string[]): string[] {
  const ext = path.win32.extname(base).toUpperCase();
  return exts.includes(ext) ? [base] : exts.map((e) => base + e.toLowerCase());
}

/** Thư mục trong PATH: bỏ mục rỗng, `.`, mục tương đối (sẽ bị hiểu theo cwd); bỏ dấu nháy. */
export function searchDirs(env: Readonly<Record<string, string | undefined>>): string[] {
  const raw = getEnvCI(env, 'PATH') ?? '';
  return raw
    .split(';')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => d !== '' && path.win32.isAbsolute(d) && /^([a-zA-Z]:[\\/]|\\\\)/.test(d));
}

/**
 * `command` là tên trần (`git`, `npm`) → tìm trong các thư mục tuyệt đối của PATH theo PATHEXT.
 * `command` là đường dẫn tuyệt đối → dùng nguyên (thêm đuôi nếu thiếu). Đường dẫn tương đối (`.\x`, `bin\x`) bị từ chối.
 */
export function resolveExecutable(command: string, env: Readonly<Record<string, string | undefined>>): string {
  const exts = extensions(env);
  if (/^([a-zA-Z]:[\\/]|\\\\)/.test(command)) {
    const hit = candidates(command, exts).find(isFile);
    if (!hit) throw new ExecutableNotFoundError(command, 'đường dẫn tuyệt đối không tồn tại');
    return hit;
  }
  if (/[\\/]/.test(command) || command.includes(':')) {
    throw new ExecutableNotFoundError(command, 'đường dẫn tương đối bị cấm (sẽ hiểu theo cwd)');
  }
  for (const dir of searchDirs(env)) {
    const hit = candidates(path.win32.join(dir, command), exts).find(isFile);
    if (hit) return hit;
  }
  throw new ExecutableNotFoundError(command, 'không có trong PATH (chỉ tìm thư mục tuyệt đối, không tìm cwd)');
}

/** `.cmd` / `.bat` phải chạy qua cmd.exe (Node chặn spawn trực tiếp — CVE-2024-27980). */
export function isBatchFile(file: string): boolean {
  return /\.(cmd|bat)$/i.test(file);
}

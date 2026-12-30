// Quyền đọc của thư mục dữ liệu và khoá riêng (F17 R32b): chỉ tài khoản chạy trạm và quản trị viên. Linux dùng quyền của file,
// Windows dùng `icacls`, gọi bằng đường dẫn tuyệt đối để không chạy nhầm chương trình cùng tên.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class NotPrivateError extends Error {
  readonly target: string;
  constructor(target: string) {
    super(`Tài khoản khác đọc được ${target}`);
    this.name = 'NotPrivateError';
    this.target = target;
  }
}

/** Chạy một chương trình có sẵn của Windows, trả chữ nó in ra. */
export function system32(program: string, args: readonly string[]): string {
  const file = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', program);
  return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

const SYSTEM = 'S-1-5-18';
const ADMINISTRATORS = 'S-1-5-32-544';
function currentSid(): string {
  const sid = /S-1-[0-9-]+/.exec(system32('whoami.exe', ['/user', '/fo', 'csv', '/nh']))?.[0];
  if (sid === undefined) throw new Error('station: không đọc được mã tài khoản Windows đang chạy');
  return sid;
}

/** Tên tắt Windows dùng trong SDDL. `LA` là tài khoản Administrator có sẵn, cũng là quản trị viên. */
const ALIASES: Readonly<Record<string, string>> = { SY: SYSTEM, BA: ADMINISTRATORS, LS: 'S-1-5-19', NS: 'S-1-5-20', LA: ADMINISTRATORS };

/** Danh sách quyền (SDDL) chỉ cho `user`, SYSTEM và quản trị viên. Không có danh sách, hoặc có dòng không hiểu, thì coi là không. */
export function isPrivateSddl(sddl: string, user: string): boolean {
  const entries = /^D:[A-Z]*((?:\([^()]*\))+)$/.exec(sddl.trim())?.[1];
  if (entries === undefined) return false;
  const allowed = new Set([user, SYSTEM, ADMINISTRATORS]);
  return [...entries.matchAll(/\(([^()]*)\)/g)].every((entry) => {
    const [type, , , , , who = ''] = (entry[1] ?? '').split(';');
    return type === 'D' || allowed.has(ALIASES[who] ?? who);
  });
}

/** `icacls /save` ghi SDDL nên không phụ thuộc ngôn ngữ của Windows, khác với bảng nó in ra màn hình. */
function readSddl(target: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-acl-'));
  try {
    const file = path.join(dir, 'acl.txt');
    system32('icacls.exe', [target, '/save', file]);
    return fs.readFileSync(file, 'utf16le').split(/\r?\n/).find((line) => line.startsWith('D:')) ?? '';
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Bỏ quyền thừa kế của một thư mục, chỉ để lại tài khoản này và quản trị viên. */
export function makePrivateDir(dir: string): void {
  if (process.platform !== 'win32') return fs.chmodSync(dir, 0o700);
  const grants = [currentSid(), SYSTEM, ADMINISTRATORS].map((sid) => `*${sid}:(OI)(CI)F`);
  system32('icacls.exe', [dir, '/inheritance:r', '/grant:r', ...grants]);
}

/** Ném `NotPrivateError` khi tài khoản khác đọc được, hoặc khi người khác là chủ của file (Linux). */
export function assertPrivate(target: string): void {
  if (process.platform === 'win32') {
    if (!isPrivateSddl(readSddl(target), currentSid())) throw new NotPrivateError(target);
    return;
  }
  const { mode, uid } = fs.statSync(target);
  if ((mode & 0o077) !== 0 || uid !== process.getuid?.()) throw new NotPrivateError(target);
}

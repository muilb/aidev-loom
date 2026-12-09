// Dựng lệnh cmd.exe an toàn (BatBadBut — CVE-2024-24576 / CVE-2024-27980). Spike S6 — ADR-006.
import path from 'node:path';
import { getEnvCI } from './env.ts';

/** Đối số chuẩn bị cho spawn với `windowsVerbatimArguments: true` (Node không tự quote lại). */
export interface SpawnSpec {
  file: string;
  args: string[];
  verbatim: boolean;
}

export class UnsafeArgumentError extends Error {
  constructor(arg: string) {
    super(`Đối số không an toàn khi truyền qua cmd.exe (chứa " % ! hoặc xuống dòng): ${JSON.stringify(arg.slice(0, 80))}`);
    this.name = 'UnsafeArgumentError';
  }
}

/**
 * cmd.exe tuyệt đối từ `SystemRoot` của engine — không dùng `ComSpec` (biến có thể bị đổi) và không tìm theo PATH.
 */
export function cmdExePath(env: Readonly<Record<string, string | undefined>>): string {
  const root = getEnvCI(env, 'SystemRoot') ?? 'C:\\Windows';
  return path.win32.join(root, 'System32', 'cmd.exe');
}

/**
 * Quote một đối số cho dòng lệnh cmd.exe → file .cmd/.bat → chương trình đích (quy tắc MSVCRT).
 * - Trong cặp `"…"`, cmd coi `& | < > ( ) ^` là chữ thường; nhưng `%` vẫn được mở rộng, `!` mở rộng khi file
 *   batch bật delayed expansion, và `"` phá cặp nháy → các ký tự này (và xuống dòng, NUL) bị **từ chối**
 *   thay vì cố escape (không có cách escape `%` đáng tin cậy trong `"…"`).
 * - Dấu `\` ở cuối được nhân đôi để chương trình đích (MSVCRT) không hiểu `\"` là nháy thoát.
 */
export function quoteCmdArg(arg: string): string {
  if (/["%!\r\n\0]/.test(arg)) throw new UnsafeArgumentError(arg);
  return `"${arg.replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * `cmd.exe /d /v:off /s /c "<dòng lệnh>"`:
 * - `/d`: không chạy AutoRun trong registry; `/v:off`: tắt delayed expansion; `/s /c "…"`: bỏ đúng cặp nháy ngoài.
 */
export function shellSpec(commandLine: string, env: Readonly<Record<string, string | undefined>>): SpawnSpec {
  return { file: cmdExePath(env), args: ['/d', '/v:off', '/s', '/c', `"${commandLine}"`], verbatim: true };
}

/** Chạy file .cmd/.bat đã resolve tuyệt đối với argv qua cmd.exe, mọi phần đều được quote. */
export function batchSpec(file: string, args: readonly string[], env: Readonly<Record<string, string | undefined>>): SpawnSpec {
  const line = [file, ...args].map(quoteCmdArg).join(' ');
  return shellSpec(line, env);
}

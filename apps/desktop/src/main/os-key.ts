// Khoá gốc của `safeStorage` (T-16-47, ADR-007). Trên Windows, Chromium giữ khoá gốc trong tệp `Local State` và ghi tệp này
// chậm khoảng 10 giây sau khi tạo. App bị tắt trong lúc đó thì khoá audit còn trên đĩa mà không giải mã được nữa.
// Chromium ghi `Local State` khi app thoát bình thường. Nên ở lần chạy đầu, trước `ready` (lúc Electron chưa đọc
// `Local State`), main mở chính app một lần với `OS_KEY_ARG`: lần mở đó chỉ chờ `ready` rồi thoát, để lại khoá gốc trên đĩa.
// Main sau đó đọc lại đúng khoá này. Không import electron (test chạy bằng Vitest).
import fs from 'node:fs';
import path from 'node:path';
import type { Log } from './log.ts';

/** Tham số của lần mở phụ: chỉ tạo khoá gốc rồi thoát, không mở cửa sổ, engine hay khoá audit. */
export const OS_KEY_ARG = '--aidev-init-os-key';

/** Lần mở phụ treo thì bỏ và chạy tiếp, không giữ app mãi ở lần chạy đầu. */
export const OS_KEY_TIMEOUT_MS = 15_000;

export interface OsKeyApp {
  whenReady(): Promise<unknown>;
  quit(): void;
}

export interface OsKeyOptions {
  /** `app.getPath('sessionData')`: thư mục chứa `Local State`. */
  sessionData: string;
  platform: NodeJS.Platform;
  /** Mở app với `OS_KEY_ARG` và chờ nó thoát; trả mã thoát (`null` = không mở được hoặc quá giờ). */
  runHelper: () => number | null;
  log: Log;
}

export function isOsKeyHelper(argv: readonly string[]): boolean {
  return argv.includes(OS_KEY_ARG);
}

/** Phần việc của lần mở phụ: thoát bình thường ngay khi `ready`, lúc đó Chromium ghi `Local State`. */
export async function runOsKeyHelper(app: OsKeyApp): Promise<void> {
  await app.whenReady();
  app.quit();
}

/** `Local State` trên đĩa đã có khoá gốc chưa. Tệp chưa có hoặc không đọc được → chưa. */
export function osKeyOnDisk(sessionData: string): boolean {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(sessionData, 'Local State'), 'utf8')) as {
      os_crypt?: { encrypted_key?: unknown };
    } | null;
    const key = state?.os_crypt?.encrypted_key;
    return typeof key === 'string' && key.length > 0;
  } catch {
    return false;
  }
}

/**
 * Gọi TRƯỚC `ready`, ở app giữ khoá một app mỗi thư mục (T-16-38). Đã có khoá gốc → không làm gì. Lần mở phụ hỏng → ghi log
 * rồi chạy tiếp như cũ. Nền tảng khác Windows không giữ khoá gốc trong `Local State`.
 */
export function ensureOsKey(o: OsKeyOptions): void {
  if (o.platform !== 'win32' || osKeyOnDisk(o.sessionData)) return;
  const t = Date.now();
  const exitCode = o.runHelper();
  o.log('app:os-key', { onDisk: osKeyOnDisk(o.sessionData), exitCode, ms: Date.now() - t });
}

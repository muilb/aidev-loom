// Quyền của thư mục dữ liệu trên Linux (F16 R33, 01 §5.1): chỉ tài khoản đang dùng app đọc và ghi được, kiểm mỗi lần mở app.
// Không đặt được thì app vẫn mở và cửa sổ chính báo tên thư mục. Windows: không làm gì. Không import electron.
import fs from 'node:fs';
import type { IpcMain } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { handleBridge, isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

const PRIVATE = 0o700;

export interface DataDirAccess {
  /** Thư mục không đặt được quyền riêng; `null` = đã riêng (hoặc Windows). */
  notPrivate: string | null;
  /** Mã lỗi của hệ điều hành, để ghi log. */
  code?: string;
}

/** Ổ đĩa không hỗ trợ phân quyền có thể nhận lệnh đổi quyền mà không đổi gì, nên luôn đọc lại. */
function isPrivate(dir: string): boolean {
  const st = fs.statSync(dir);
  return (st.mode & 0o777) === PRIVATE && st.uid === process.getuid?.();
}

/** Tạo thư mục dữ liệu nếu chưa có và giữ nó ở quyền `0700`. Không ném lỗi. */
export function keepDataDirPrivate(dir: string, platform: NodeJS.Platform): DataDirAccess {
  if (platform === 'win32') return { notPrivate: null };
  try {
    fs.mkdirSync(dir, { recursive: true, mode: PRIVATE });
    if (isPrivate(dir)) return { notPrivate: null };
    fs.chmodSync(dir, PRIVATE);
    return isPrivate(dir) ? { notPrivate: null } : { notPrivate: dir, code: 'unchanged' };
  } catch (err) {
    return { notPrivate: dir, code: (err as NodeJS.ErrnoException).code ?? 'unknown' };
  }
}

/** Ghi log và trả lời cửa sổ chính khi nó hỏi có phải báo thư mục nào không. */
export function reportDataDir(access: DataDirAccess, ipcMain: Pick<IpcMain, 'handle'>, log: Log): void {
  if (access.notPrivate !== null) log('app:data-dir-not-private', { code: access.code });
  ipcMain.handle(IPC.dataDirNotPrivate, (e) => handleBridge(() => (isTrustedSender(e) ? access.notPrivate : null)));
}

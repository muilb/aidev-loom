// Lần gần nhất Windows tự gọi trạm (F17 plan §7, T-17-72). Windows không gọi được thì trạm chưa chạy dòng nào, nên `station.log` trống;
// lý do chỉ có trong nhật ký của Task Scheduler.
import fs from 'node:fs';
import path from 'node:path';
import { system32 } from './private-path.ts';

const LOG = 'Microsoft-Windows-TaskScheduler/Operational';
/** Tên mặc định trong `install-task.ps1`. */
export const DEFAULT_TASK = 'AIDev Station';
/** `install-task.ps1` ghi tên lịch vào đây, vì `-TaskName` cho đặt tên khác. */
export const TASK_FILE = 'task-name.txt';
const FAILED = '101';

export interface Launch {
  at: number;
  /** Mã lỗi của Windows; null = đã gọi được trạm. */
  failedCode: string | null;
}

/** Đọc một sự kiện 100 (đã chạy) hoặc 101 (không chạy được) ở dạng XML của `wevtutil`. */
export function parseLaunch(xml: string): Launch | null {
  const id = /<EventID[^>]*>(\d+)</.exec(xml)?.[1];
  const at = Date.parse(/SystemTime=['"]([^'"]+)['"]/.exec(xml)?.[1] ?? '');
  if (id === undefined || Number.isNaN(at)) return null;
  return { at, failedCode: id === FAILED ? (/Name=['"]ResultCode['"]>(\d+)</.exec(xml)?.[1] ?? '?') : null };
}

/** Tên lịch đã đăng ký cho thư mục dữ liệu này. File vắng (đăng ký bằng bản cũ), trống hay có ký tự tên lịch không được có → tên mặc định. */
export function taskName(dataDir: string): string {
  try {
    const name = fs.readFileSync(path.join(dataDir, TASK_FILE), 'utf8').trim();
    return name === '' || name.length > 200 || /[\\/:*?"<>|\p{Cc}]/u.test(name) ? DEFAULT_TASK : name;
  } catch {
    return DEFAULT_TASK;
  }
}

/** Câu hỏi cho `wevtutil`: các lần Windows gọi lịch tên `task`. Tên phải đã qua `taskName`, vì nó nằm trong dấu nháy kép. */
export function launchQuery(task: string): string {
  return `*[System[(EventID=100 or EventID=${FAILED})]] and *[EventData[Data[@Name='TaskName']="\\${task}"]]`;
}

/** `ask` chạy `wevtutil`; test thay bằng hàm giả. */
export function lastLaunch(dataDir: string, ask: ((args: string[]) => string) | null = process.platform === 'win32' ? (args) => system32('wevtutil.exe', args) : null): Launch | null {
  if (ask === null) return null;
  try {
    return parseLaunch(ask(['qe', LOG, `/q:${launchQuery(taskName(dataDir))}`, '/c:1', '/rd:true', '/f:xml']));
  } catch {
    // Nhật ký bị tắt hoặc không được đọc: đây chỉ là phần giải thích thêm.
    return null;
  }
}

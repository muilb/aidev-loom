// Lần gần nhất Windows tự gọi trạm (F17 plan §7, T-17-72). Windows không gọi được thì trạm chưa chạy dòng nào, nên `station.log` trống;
// lý do chỉ có trong nhật ký của Task Scheduler.
import { system32 } from './private-path.ts';

const LOG = 'Microsoft-Windows-TaskScheduler/Operational';
/** Tên mặc định trong `install-task.ps1`. */
const TASK = '\\AIDev Station';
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

export function lastLaunch(): Launch | null {
  if (process.platform !== 'win32') return null;
  const query = `*[System[(EventID=100 or EventID=${FAILED})]] and *[EventData[Data[@Name='TaskName']='${TASK}']]`;
  try {
    return parseLaunch(system32('wevtutil.exe', ['qe', LOG, `/q:${query}`, '/c:1', '/rd:true', '/f:xml']));
  } catch {
    // Nhật ký bị tắt hoặc không được đọc: đây chỉ là phần giải thích thêm.
    return null;
  }
}

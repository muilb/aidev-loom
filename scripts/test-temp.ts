// Thư mục tạm của test (T-16-64), chạy qua `globalSetup` của Vitest. Mỗi lượt test có một thư mục riêng trong thư mục tạm của máy; mọi
// `os.tmpdir()` của test, và của tiến trình test mở ra, trỏ vào đó. Xong lượt thì xoá cả thư mục, nên test quên dọn cũng không để lại gì.
// Lượt bị tắt ngang không kịp dọn: lượt sau dọn hộ, chỉ những thư mục do file này tạo mà tiến trình tạo đã tắt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** `at-<pid>`: ngắn hết mức, vì vài test git trên Windows đã sát giới hạn 260 ký tự của đường dẫn. */
export const TEST_TEMP_PREFIX = 'at-';
const OWNER = new RegExp(`^${TEST_TEMP_PREFIX}(\\d+)$`);
/** Windows đọc `TEMP`, `TMP`; hệ khác đọc `TMPDIR`. */
const TEMP_VARS = ['TEMP', 'TMP', 'TMPDIR'] as const;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // Có tiến trình nhưng không được phép hỏi → coi như còn chạy.
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Thư mục của các lượt test trước còn sót trong `dir`; bỏ qua lượt đang chạy. */
export function deadTestTemps(dir: string): string[] {
  return fs.readdirSync(dir).filter((name) => {
    const pid = OWNER.exec(name)?.[1];
    return pid !== undefined && !alive(Number(pid));
  }).map((name) => path.join(dir, name));
}

/** Vài lần thử: tiến trình con vừa tắt có thể còn giữ file một lát. Trả `false` khi vẫn không xoá được. */
export function removeTestTemp(dir: string): boolean {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return true;
  } catch {
    return false;
  }
}

/** Vitest gọi một lần cho mỗi project; chỉ lần đầu tạo thư mục, và chính lần đó dọn. */
export default function setup(): (() => void) | undefined {
  const base = os.tmpdir();
  if (OWNER.test(path.basename(base))) return undefined;
  deadTestTemps(base).forEach(removeTestTemp);
  const root = path.join(base, `${TEST_TEMP_PREFIX}${process.pid}`);
  // Có sẵn = lượt cũ bị tắt ngang mà hệ điều hành vừa dùng lại đúng số tiến trình đó.
  removeTestTemp(root);
  fs.mkdirSync(root, { recursive: true });
  const before = TEMP_VARS.map((k) => [k, process.env[k]] as const);
  for (const k of TEMP_VARS) process.env[k] = root;
  return () => {
    for (const [k, v] of before) {
      if (v === undefined) Reflect.deleteProperty(process.env, k);
      else process.env[k] = v;
    }
    if (!removeTestTemp(root)) console.error(`✘ test-temp: không xoá được ${root}; có tiến trình do test mở còn giữ file`);
  };
}

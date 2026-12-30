// Thư mục tạm của test (T-16-64), chạy qua `globalSetup` của Vitest. Mỗi lượt test có một thư mục riêng trong thư mục tạm của máy; mọi
// `os.tmpdir()` của test, và của tiến trình test mở ra, trỏ vào đó. Xong lượt thì xoá cả thư mục, nên test quên dọn cũng không để lại gì.
// Lượt bị tắt ngang không kịp dọn: lượt sau dọn hộ, chỉ những thư mục do file này tạo mà tiến trình tạo đã tắt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** `aidt-<pid>`: ngắn, vì vài test git trên Windows đã sát giới hạn 260 ký tự của đường dẫn. */
export const TEST_TEMP_PREFIX = 'aidt-';
/** Có file này bên trong thì thư mục mới là của `test-temp`: tên trùng của chương trình khác không bị xoá. */
export const TEST_TEMP_MARK = '.aidev-test-temp';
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

const marked = (dir: string): boolean => fs.existsSync(path.join(dir, TEST_TEMP_MARK));

/** Thư mục của các lượt test trước còn sót trong `dir`; bỏ qua lượt đang chạy. */
export function deadTestTemps(dir: string): string[] {
  return fs.readdirSync(dir).filter((name) => {
    const pid = OWNER.exec(name)?.[1];
    return pid !== undefined && !alive(Number(pid)) && marked(path.join(dir, name));
  }).map((name) => path.join(dir, name));
}

/**
 * Vài lần thử: tiến trình con vừa tắt có thể còn giữ file một lát. Trả `false` khi vẫn không xoá được. File đánh dấu xoá
 * sau cùng: còn sót gì thì lần sau vẫn nhận ra thư mục này.
 */
export function removeTestTemp(dir: string): boolean {
  const drop = (target: string) => fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  try {
    for (const name of fs.readdirSync(dir)) if (name !== TEST_TEMP_MARK) drop(path.join(dir, name));
    drop(dir);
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
  // Có sẵn = lượt cũ bị tắt ngang mà hệ điều hành vừa dùng lại đúng số tiến trình đó. Không có dấu thì không phải của mình: dừng, không xoá.
  if (marked(root)) removeTestTemp(root);
  try {
    fs.mkdirSync(root);
  } catch (e) {
    throw new Error(`test-temp: không tạo được ${root}; nếu thư mục này không phải của test aidev thì chạy lại lệnh`, { cause: e });
  }
  fs.writeFileSync(path.join(root, TEST_TEMP_MARK), '');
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

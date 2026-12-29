// Cách dự phòng khi không có Job Object (ADR-006): `taskkill /T /F`, và dọn nốt lúc engine tắt (T-08-19).
import { type ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import type { TreeKillMethod } from '@aidev/contracts';

/** Một cây tiến trình đang theo dõi. */
export interface ProcessTree {
  readonly method: TreeKillMethod;
  /** Kill mọi process trong cây (kể cả cháu đã mất cha, process `detached`). Gọi nhiều lần được. */
  kill(): void;
  /** Kill phần còn lại (nếu có) và giải phóng handle. */
  dispose(): void;
}

/**
 * Chờ `taskkill` lúc engine tắt tối đa chừng này (một lần gọi mất khoảng 0,1–0,3 s, ADR-006). Ngắn hơn 3 s mà app chờ engine
 * trả `stopped` trước khi kill nó (`EngineLink.stop`).
 */
export const FINISH_KILLS_MAX_MS = 2_000;
const POLL_MS = 10;

interface FallbackTree extends ProcessTree {
  /** Chạy `taskkill` nếu chưa chạy; trả pid của nó (`undefined` = không chạy được). */
  start(): number | undefined;
}

/** Cây chưa dọn xong: process gốc còn chạy, hoặc `taskkill` của nó còn chạy. */
const live = new Set<FallbackTree>();
let exitHooked = false;

/** pid còn chạy không. */
export function pidAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Kill mọi cây dự phòng còn lại và CHỜ (đồng bộ) `taskkill` xong. Gọi trước khi engine thoát, trả `false` nếu quá hạn.
 *
 * Phải chờ: libuv gắn mọi process con trực tiếp của engine (cả `taskkill` lẫn process gốc của cây) vào một job
 * `KILL_ON_JOB_CLOSE`, còn con cháu của chúng thì không. Engine thoát ngay sau khi gọi `taskkill` thì Windows giết `taskkill`
 * và process gốc trước khi `taskkill` kịp đi hết cây, con cháu sống sót (AC-16-14). `taskkill` chạy `detached` cũng không cứu
 * được: process gốc đã chết thì nó không tìm ra cây.
 */
export function finishTreeKills(maxMs: number = FINISH_KILLS_MAX_MS): boolean {
  const helpers = [...live].flatMap((t) => t.start() ?? []);
  const end = Date.now() + maxMs;
  while (helpers.some(pidAlive)) {
    if (Date.now() >= end) return false;
    sleepSync(POLL_MS);
  }
  return true;
}

function track(tree: FallbackTree): void {
  live.add(tree);
  if (exitHooked) return;
  exitHooked = true;
  // Mọi đường thoát có chạy `exit` (`process.exit`, lỗi không bắt được). Engine bị kill từ ngoài thì không dọn được (ADR-006).
  process.on('exit', () => void finishTreeKills());
}

/**
 * `taskkill /T /F`: đi theo PID cha → bỏ sót cháu đã mất cha; không dọn được gì sau khi process gốc thoát. Lúc engine đang chạy
 * thì không chờ (không chặn event loop); lúc engine tắt thì `finishTreeKills` chờ.
 */
export function taskkillTree(pid: number): ProcessTree {
  const exe = path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  let helper: ChildProcess | undefined;
  const tree: FallbackTree = {
    method: 'taskkill',
    start() {
      if (helper) return helper.pid;
      helper = spawn(exe, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      helper.on('exit', () => live.delete(tree));
      helper.on('error', () => {
        live.delete(tree);
        // Không chạy được `taskkill`: ít nhất dừng process gốc.
        if (pidAlive(pid)) process.kill(pid);
      });
      return helper.pid;
    },
    kill: () => void tree.start(),
    // `taskkill` đang chạy thì giữ lại tới khi nó xong, để lúc engine tắt còn biết mà chờ.
    dispose: () => {
      if (!helper) live.delete(tree);
    },
  };
  if (process.platform === 'win32') track(tree);
  return tree;
}

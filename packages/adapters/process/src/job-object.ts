// Kill cây tiến trình trên Windows: Job Object qua koffi (FFI), dự phòng `taskkill /T /F`. Spike S6 — ADR-006.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { TreeKillMethod } from '@aidev/contracts';
import type * as Koffi from 'koffi';

/** Một cây tiến trình đang theo dõi. */
export interface ProcessTree {
  readonly method: TreeKillMethod;
  /** Kill mọi process trong cây (kể cả cháu đã mất cha, process `detached`). Gọi nhiều lần được. */
  kill(): void;
  /** Kill phần còn lại (nếu có) và giải phóng handle. */
  dispose(): void;
}

export interface TreeKiller {
  readonly method: TreeKillMethod;
  /** Gọi **ngay** sau `spawn` (cùng tick) để thu hẹp khoảng hở trước khi process gốc kịp sinh con. */
  attach(pid: number): ProcessTree;
}

type Fn = (...args: unknown[]) => unknown;
interface Kernel32 {
  CreateJobObjectW: Fn;
  SetInformationJobObject: Fn;
  AssignProcessToJobObject: Fn;
  TerminateJobObject: Fn;
  OpenProcess: Fn;
  CloseHandle: Fn;
  GetLastError: Fn;
}

// JOBOBJECT_EXTENDED_LIMIT_INFORMATION (x64): 144 byte, LimitFlags ở offset 16.
const EXTENDED_LIMIT_INFORMATION = 9;
const EXTENDED_LIMIT_SIZE = 144;
const LIMIT_FLAGS_OFFSET = 16;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
/** Process con crash → chết luôn, không treo hộp thoại WER tới hết timeout. */
const JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION = 0x400;
const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;

let cached: Kernel32 | null | undefined;

function loadKernel32(): Kernel32 | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (process.platform !== 'win32' || process.arch !== 'x64') return cached;
  try {
    const koffi = createRequire(import.meta.url)('koffi') as typeof Koffi;
    const k = koffi.load('kernel32.dll');
    const f = (sig: string): Fn => k.func(sig) as Fn;
    cached = {
      CreateJobObjectW: f('void *__stdcall CreateJobObjectW(void *sa, const char16_t *name)'),
      SetInformationJobObject: f('bool __stdcall SetInformationJobObject(void *job, int cls, void *info, uint32_t len)'),
      AssignProcessToJobObject: f('bool __stdcall AssignProcessToJobObject(void *job, void *proc)'),
      TerminateJobObject: f('bool __stdcall TerminateJobObject(void *job, uint32_t code)'),
      OpenProcess: f('void *__stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
      CloseHandle: f('bool __stdcall CloseHandle(void *h)'),
      GetLastError: f('uint32_t __stdcall GetLastError()'),
    };
  } catch {
    cached = null;
  }
  return cached;
}

function jobTree(k: Kernel32, pid: number): ProcessTree | null {
  const job = k.CreateJobObjectW(null, null);
  if (!job) return null;
  const info = Buffer.alloc(EXTENDED_LIMIT_SIZE);
  info.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION, LIMIT_FLAGS_OFFSET);
  const proc = k.OpenProcess(PROCESS_TERMINATE | PROCESS_SET_QUOTA, false, pid);
  const ok = Boolean(proc) && k.SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, info, EXTENDED_LIMIT_SIZE) === true
    && k.AssignProcessToJobObject(job, proc) === true;
  if (proc) k.CloseHandle(proc);
  if (!ok) {
    k.CloseHandle(job);
    return null;
  }
  let open = true;
  return {
    method: 'job-object',
    kill: () => {
      if (open) k.TerminateJobObject(job, 1);
    },
    // KILL_ON_JOB_CLOSE: đóng handle cuối cùng = kill mọi process còn trong job. Engine crash → OS đóng handle → như vậy.
    dispose: () => {
      if (!open) return;
      open = false;
      k.CloseHandle(job);
    },
  };
}

/** `taskkill /T /F`: đi theo PID cha → bỏ sót cháu đã mất cha; không dọn được gì sau khi process gốc thoát. */
function taskkillTree(pid: number): ProcessTree {
  const exe = path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  let done = false;
  return {
    method: 'taskkill',
    kill: () => {
      if (done) return;
      done = true;
      const k = spawn(exe, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      k.on('error', () => undefined);
    },
    dispose: () => undefined,
  };
}

/** Job Object nếu nạp được koffi (Windows x64), ngược lại `taskkill`. `prefer` để test so sánh. */
export function createTreeKiller(prefer: TreeKillMethod = 'job-object'): TreeKiller {
  const k = prefer === 'job-object' ? loadKernel32() : null;
  if (!k) return { method: 'taskkill', attach: taskkillTree };
  return {
    method: 'job-object',
    attach: (pid) => jobTree(k, pid) ?? taskkillTree(pid),
  };
}

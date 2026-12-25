// Kill cây tiến trình trên Windows: Job Object qua koffi (FFI), dự phòng `taskkill /T /F` (`taskkill.ts`). Spike S6 — ADR-006.
import { createRequire } from 'node:module';
import type { TreeKillMethod } from '@aidev/contracts';
import type * as Koffi from 'koffi';
import { pidAlive, type ProcessTree, taskkillTree } from './taskkill.ts';

export type { ProcessTree } from './taskkill.ts';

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

/** Vì sao engine không dùng được Job Object (T-08-19). */
export interface TreeKillFallback {
  /** `koffi_unavailable`: không nạp được koffi (thiếu file, bị phần mềm diệt virus chặn…); `job_rejected`: Windows từ chối gán process vào job. */
  reason: 'koffi_unavailable' | 'job_rejected';
  message: string;
}

let fallback: TreeKillFallback | null = null;
const fallbackListeners = new Set<(f: TreeKillFallback) => void>();

/** Ghi lần đầu engine phải dùng `taskkill`; lần sau bỏ qua (một cảnh báo cho cả lần chạy). */
function setFallback(f: TreeKillFallback): void {
  if (fallback || process.platform !== 'win32') return;
  fallback = f;
  for (const cb of [...fallbackListeners]) cb(f);
}

/** Đang phải dùng cách dự phòng? `null` = Job Object chạy bình thường (hoặc không phải Windows). */
export function treeKillFallback(): TreeKillFallback | null {
  loadKernel32();
  return fallback;
}

/** Gọi `cb` một lần khi engine phải dùng cách dự phòng: ngay nếu đã biết, không thì lúc xảy ra. Trả hàm huỷ. */
export function onTreeKillFallback(cb: (f: TreeKillFallback) => void): () => void {
  const known = treeKillFallback();
  if (known) cb(known);
  else fallbackListeners.add(cb);
  return () => void fallbackListeners.delete(cb);
}

/** Dòng đầu của lỗi nạp koffi (phần sau là danh sách đường dẫn). */
const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split(/\r?\n/, 1)[0] ?? '';

let cached: Kernel32 | null | undefined;

function loadKernel32(): Kernel32 | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    setFallback({ reason: 'koffi_unavailable', message: `không hỗ trợ ${process.arch}` });
    return cached;
  }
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
  } catch (e) {
    cached = null;
    setFallback({ reason: 'koffi_unavailable', message: firstLine(e) });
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

/** Gán job không được. Process đã thoát ngay (lệnh rất ngắn) thì không phải lỗi, không báo. */
function rejected(pid: number): ProcessTree {
  if (pidAlive(pid)) setFallback({ reason: 'job_rejected', message: 'Windows không cho gán process vào Job Object' });
  return taskkillTree(pid);
}

/** Job Object nếu nạp được koffi (Windows x64), ngược lại `taskkill`. `prefer` để test so sánh. */
export function createTreeKiller(prefer: TreeKillMethod = 'job-object'): TreeKiller {
  const k = prefer === 'job-object' ? loadKernel32() : null;
  if (!k) return { method: 'taskkill', attach: taskkillTree };
  return {
    method: 'job-object',
    attach: (pid) => jobTree(k, pid) ?? rejected(pid),
  };
}

// Bộ chạy job nền dùng chung của service-audit (F13 R4, R6, R9; plan F13 §2.1, §4, Q2): mỗi loại (`verify`, `export`,
// `cleanup`) chỉ một job chạy cùng lúc; tiến độ gộp ≤ 10 lần/s qua topic `audit`; huỷ bằng `audit.cancel`; job dở khi
// tắt engine thì bỏ (huỷ tín hiệu, không đẩy kết quả). Job tự đọc theo lô, nhường event loop và kiểm `signal` giữa các lô.
import { ApiFailure, type ApiError, type AuditJobEvent, apiError, redactSecrets } from '@aidev/contracts';
import { auditApiError, newId } from '@aidev/kernel';

export type AuditJobKind = AuditJobEvent['kind'];
export type AuditJobResult<K extends AuditJobKind> = NonNullable<Extract<AuditJobEvent, { kind: K }>['result']>;

/** Khoảng tối thiểu giữa hai lần đẩy tiến độ của một job: ≤ 10 lần/s (NFR-03). */
export const PROGRESS_INTERVAL_MS = 100;
const ERROR_MESSAGE_MAX = 2000;
/** `signal.reason` khi tắt engine (khác huỷ bằng `audit.cancel`): DB đóng ngay sau đó, job phải ghi xong phần của mình trong `abort`. */
export const ENGINE_CLOSED = 'engine_closed';

export interface JobContext {
  readonly jobId: string;
  /** Bị huỷ khi `audit.cancel` hoặc khi tắt engine: job dừng ở lô kế tiếp và dọn phần dở của mình (file tạm…). */
  readonly signal: AbortSignal;
  /** Báo tiến độ; gộp ≤ 10 lần/s, giá trị mới nhất thắng. */
  progress(done: number, total: number): void;
}

export interface JobTimers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const REAL_TIMERS: JobTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface AuditJobs {
  /** Chạy `run` nền, trả `jobId` ngay. Đang có job cùng loại → `conflict` reason `job_running` (`details.jobId`). */
  start<K extends AuditJobKind>(kind: K, run: (ctx: JobContext) => Promise<AuditJobResult<K>>): { jobId: string };
  /** Huỷ job đang chạy: đẩy `cancelled`, giải phóng chỗ của loại đó ngay; kết quả về sau của job bị bỏ. */
  cancel(jobId: string): boolean;
  /** Tắt engine: huỷ mọi job dở, không đẩy gì thêm. */
  close(): void;
}

interface Job {
  id: string;
  kind: AuditJobKind;
  ac: AbortController;
  progress: { done: number; total: number };
  last: number;
  timer: unknown;
}

/** Lỗi job → `{code, message}` của topic: `ApiFailure` giữ mã; khoá audit không ghi được → `audit_unavailable`; khác → `internal`. */
export function jobError(err: unknown): Pick<ApiError, 'code' | 'message'> {
  const e = err instanceof ApiFailure ? err.error : auditApiError(err);
  const raw = e?.message ?? (err instanceof Error ? err.message : String(err));
  return { code: e?.code ?? 'internal', message: redactSecrets(raw).slice(0, ERROR_MESSAGE_MAX) };
}

export interface AuditJobsOptions {
  timers?: JobTimers;
  /** Lỗi khi đẩy topic (không làm hỏng job khác). */
  onError?: (err: unknown) => void;
}

export function createAuditJobs(publish: (event: AuditJobEvent) => void, o: AuditJobsOptions = {}): AuditJobs {
  const timers = o.timers ?? REAL_TIMERS;
  const running = new Map<string, Job>();
  const emit = (j: Job, state: AuditJobEvent['state'], extra: Partial<AuditJobEvent> = {}) =>
    publish({ type: 'job', jobId: j.id, kind: j.kind, state, progress: { ...j.progress }, ...extra } as AuditJobEvent);
  const stopTimer = (j: Job) => {
    if (j.timer !== null) timers.clearTimeout(j.timer);
    j.timer = null;
  };
  const flush = (j: Job) => {
    stopTimer(j);
    j.last = timers.now();
    emit(j, 'running');
  };
  /** Gỡ job khỏi danh sách; false nếu đã gỡ (đã huỷ / đã xong / đã tắt). */
  const end = (j: Job): boolean => {
    if (running.get(j.id) !== j) return false;
    running.delete(j.id);
    stopTimer(j);
    return true;
  };
  return {
    start(kind, run) {
      const busy = [...running.values()].find((j) => j.kind === kind);
      if (busy) {
        throw new ApiFailure(apiError('conflict', `Đang có job ${kind} chạy`, { reason: 'job_running', details: { jobId: busy.id } }));
      }
      const j: Job = { id: newId(), kind, ac: new AbortController(), progress: { done: 0, total: 0 }, last: timers.now(), timer: null };
      running.set(j.id, j);
      emit(j, 'running');
      const ctx: JobContext = {
        jobId: j.id,
        signal: j.ac.signal,
        progress(done, total) {
          if (running.get(j.id) !== j) return;
          j.progress = { done, total };
          const wait = j.last + PROGRESS_INTERVAL_MS - timers.now();
          if (wait <= 0) flush(j);
          else if (j.timer === null) j.timer = timers.setTimeout(() => flush(j), wait);
        },
      };
      Promise.resolve()
        .then(() => run(ctx))
        .then(
          (result) => end(j) && emit(j, 'done', { result }),
          (err: unknown) => end(j) && emit(j, 'failed', { error: jobError(err) }),
        )
        .catch(o.onError ?? (() => {}));
      return { jobId: j.id };
    },
    cancel(jobId) {
      const j = running.get(jobId);
      if (!j || !end(j)) return false;
      j.ac.abort();
      emit(j, 'cancelled');
      return true;
    },
    close() {
      for (const j of [...running.values()]) {
        end(j);
        j.ac.abort(ENGINE_CLOSED);
      }
    },
  };
}

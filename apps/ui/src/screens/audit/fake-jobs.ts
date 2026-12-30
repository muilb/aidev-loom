// `audit.verify`, `audit.export`, `audit.cancel` (T-13-16), `data.cleanupPreview`, `data.cleanup` (T-12-41) giả cho dev server và test, theo `service-audit`: mỗi loại một job
// (đang chạy → `conflict` `job_running` kèm `details.jobId`), tiến độ và kết quả qua topic `audit`, file đã có → `conflict`
// `path_exists`. Xác minh lần lượt trả các kết quả trong `verify` (hết thì quay lại đầu) để xem được cả ba dạng.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type AuditJobEvent, type CleanupPlan, type VerifyResult } from '@aidev/contracts';

/** Phần của `FakeEngine` dùng ở đây (khai báo riêng để không import vòng với `dev/fake-engine.ts`). */
interface JobsHost {
  handle<N extends 'audit.verify' | 'audit.export' | 'audit.cancel' | 'data.cleanupPreview' | 'data.cleanup'>(name: N, handler: (input: ApiParsedInput<N>) => ApiOutput<N>): void;
  emit(topic: 'audit', events: AuditJobEvent[]): void;
}

export interface FakeJobsOptions {
  total?: number;
  steps?: number;
  stepMs?: number;
  verify?: readonly VerifyResult[];
  /** Khoá audit không ghi được (plan Q6). */
  auditRecorded?: boolean;
  /** Số liệu xem trước dọn dữ liệu; dọn xong thì lần xem trước sau về 0. */
  cleanup?: CleanupPlan['kinds'];
}

const VERIFY: readonly VerifyResult[] = [
  { status: 'ok', count: 12_400, lastId: 12_400, macUnverified: 35 },
  { status: 'broken', count: 8_120, brokenAt: 8_121, reason: 'mac_mismatch' },
  { status: 'truncated', count: 12_400, lastId: 12_400, anchorId: 12_500 },
];

const CLEANUP: CleanupPlan['kinds'] = [
  { kind: 'transcript_gzip', items: 128, bytes: 96_400_000 },
  { kind: 'transcript_purge', items: 0, bytes: 0 },
  { kind: 'sdk_session', items: 17, bytes: 41_200_000 },
  { kind: 'attachments', items: 4, bytes: 8_600_000 },
];
type Kind = 'verify' | 'export' | 'cleanup';
type Result = NonNullable<AuditJobEvent['result']>;

export function registerFakeAuditJobs(engine: JobsHost, o: FakeJobsOptions = {}): void {
  const { total = 12_400, steps = 20, stepMs = 150, verify = VERIFY, auditRecorded = true, cleanup = CLEANUP } = o;
  const running = new Map<string, { kind: Kind; timer: ReturnType<typeof setInterval> }>();
  const files = new Set<string>();
  let seq = 0;
  let verified = 0;
  const end = (jobId: string) => {
    clearInterval(running.get(jobId)?.timer);
    return running.delete(jobId);
  };
  const start = (kind: Kind, result: () => Result) => {
    const busy = [...running].find(([, j]) => j.kind === kind);
    if (busy) throw new ApiFailure(apiError('conflict', 'fake: job đang chạy', { reason: 'job_running', details: { jobId: busy[0] } }));
    const jobId = `01JJ${String(++seq).padStart(22, '0')}`;
    let step = 0;
    const emit = (state: AuditJobEvent['state'], done: number, extra: object = {}) =>
      engine.emit('audit', [{ type: 'job', jobId, kind, state, progress: { done, total }, ...extra } as AuditJobEvent]);
    const timer = setInterval(() => {
      step++;
      if (step <= steps) return emit('running', Math.round((total * step) / steps));
      end(jobId);
      emit('done', total, { result: result() });
    }, stepMs);
    running.set(jobId, { kind, timer });
    emit('running', 0);
    return { jobId };
  };
  engine.handle('audit.verify', () => start('verify', () => verify[verified++ % verify.length] as VerifyResult));
  engine.handle('audit.export', ({ path }) => {
    if (files.has(path)) throw new ApiFailure(apiError('conflict', 'fake: file đã có', { reason: 'path_exists' }));
    return start('export', () => {
      files.add(path);
      return { path, count: total, bytes: total * 420, auditRecorded };
    });
  });
  let plan: CleanupPlan | null = null;
  let left = cleanup;
  engine.handle('data.cleanupPreview', () => (plan = { planId: `01JK${String(++seq).padStart(22, '0')}`, expiresAt: Date.now() + 600_000, kinds: left }));
  engine.handle('data.cleanup', ({ planId }) => {
    if (plan?.planId !== planId) throw new ApiFailure(apiError('conflict', 'fake: hết hạn', { reason: 'plan_expired' }));
    const { kinds } = plan;
    const ref = start('cleanup', () => {
      left = kinds.map((k) => ({ ...k, items: 0, bytes: 0 }));
      return { kinds: kinds.map((k) => ({ ...k, skipped: 0 })) };
    });
    plan = null;
    return ref;
  });
  engine.handle('audit.cancel', ({ jobId }) => {
    const kind = running.get(jobId)?.kind;
    if (!kind || !end(jobId)) return { cancelled: false };
    engine.emit('audit', [{ type: 'job', jobId, kind, state: 'cancelled', progress: { done: 0, total } }]);
    return { cancelled: true };
  });
}

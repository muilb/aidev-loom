// `audit.verify`, `audit.export`, `audit.cancel` giả (T-13-16) cho dev server và test, theo `service-audit`: mỗi loại một job
// (đang chạy → `conflict` `job_running` kèm `details.jobId`), tiến độ và kết quả qua topic `audit`, file đã có → `conflict`
// `path_exists`. Xác minh lần lượt trả các kết quả trong `verify` (hết thì quay lại đầu) để xem được cả ba dạng.
import { ApiFailure, apiError, type ApiOutput, type ApiParsedInput, type AuditJobEvent, type ExportResult, type VerifyResult } from '@aidev/contracts';

/** Phần của `FakeEngine` dùng ở đây (khai báo riêng để không import vòng với `dev/fake-engine.ts`). */
interface JobsHost {
  handle<N extends 'audit.verify' | 'audit.export' | 'audit.cancel'>(name: N, handler: (input: ApiParsedInput<N>) => ApiOutput<N>): void;
  emit(topic: 'audit', events: AuditJobEvent[]): void;
}

export interface FakeJobsOptions {
  total?: number;
  steps?: number;
  stepMs?: number;
  verify?: readonly VerifyResult[];
  /** Khoá audit không ghi được (plan Q6). */
  auditRecorded?: boolean;
}

const VERIFY: readonly VerifyResult[] = [
  { status: 'ok', count: 12_400, lastId: 12_400, macUnverified: 35 },
  { status: 'broken', count: 8_120, brokenAt: 8_121, reason: 'mac_mismatch' },
  { status: 'truncated', count: 12_400, lastId: 12_400, anchorId: 12_500 },
];

export function registerFakeAuditJobs(engine: JobsHost, o: FakeJobsOptions = {}): void {
  const { total = 12_400, steps = 20, stepMs = 150, verify = VERIFY, auditRecorded = true } = o;
  const running = new Map<string, { kind: 'verify' | 'export'; timer: ReturnType<typeof setInterval> }>();
  const files = new Set<string>();
  let seq = 0;
  let verified = 0;
  const end = (jobId: string) => {
    clearInterval(running.get(jobId)?.timer);
    return running.delete(jobId);
  };
  const start = (kind: 'verify' | 'export', result: () => VerifyResult | ExportResult) => {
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
  engine.handle('audit.cancel', ({ jobId }) => {
    const kind = running.get(jobId)?.kind;
    if (!kind || !end(jobId)) return { cancelled: false };
    engine.emit('audit', [{ type: 'job', jobId, kind, state: 'cancelled', progress: { done: 0, total } }]);
    return { cancelled: true };
  });
}

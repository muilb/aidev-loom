// Job nền của màn Audit (F13 R4, R6; T-13-16) và nút "Dọn ngay" ở Settings › Chung (F13 R9; T-12-41): `audit.verify` /
// `audit.export` / `data.cleanup` trả `jobId`, tiến độ và kết quả tới qua topic
// `audit`. Trạng thái nằm ngoài component, theo từng engine: rời màn hoặc màn bị gỡ giữa chừng (hết project) thì job vẫn
// chạy, quay lại thấy tiến độ hoặc kết quả kèm giờ xong. Bắt đầu lần mới là bỏ kết quả cũ ngay, nên kết quả cũ không bị hiểu nhầm là của lần mới.
import type { AuditJobEvent, CleanupKindResult, ExportResult, VerifyResult } from '@aidev/contracts';
import { useSyncExternalStore } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../engine/transport.ts';

interface Results {
  verify: VerifyResult;
  export: ExportResult;
  cleanup: { kinds: CleanupKindResult[] };
}
export type JobKind = keyof Results;

/** `other`: engine đang chạy sẵn một job cùng loại (cửa sổ tải lại…) nên yêu cầu này không chạy; màn theo dõi job có sẵn đó. */
export type JobView<R> =
  | { phase: 'idle' | 'preparing' }
  | { phase: 'running'; jobId: string; other: boolean; progress: AuditJobEvent['progress']; cancelling: boolean; cancelError: string | null }
  /** Engine không còn job này mà cũng không báo kết quả (engine khởi động lại). */
  | { phase: 'lost'; jobId: string; other: boolean }
  | { phase: 'done'; result: R; other: boolean; at: number }
  | { phase: 'cancelled'; other: boolean; at: number }
  | { phase: 'failed'; code: string; reason: string | undefined; other: boolean; at: number };

export interface JobRunner<R> {
  get(): JobView<R>;
  subscribe(cb: () => void): () => void;
  /** Đang chuẩn bị / đang chạy thì bỏ qua (bấm hai lần). `request` trả null = người dùng thôi (đóng hộp chọn thư mục). */
  start(request: () => Promise<{ jobId: string } | null>): Promise<void>;
  cancel(): Promise<void>;
}

export const isBusy = (v: JobView<unknown>): boolean => v.phase === 'preparing' || v.phase === 'running';

function createRunner<K extends JobKind>(engine: EngineTransport, kind: K): JobRunner<Results[K]> {
  let view: JobView<Results[K]> = { phase: 'idle' };
  let off: (() => void) | null = null;
  const listeners = new Set<() => void>();
  /** Event mới nhất của từng job tới trước khi biết `jobId`: job ngắn có thể xong trước cả câu trả lời của lệnh. */
  const early = new Map<string, AuditJobEvent>();
  const set = (next: JobView<Results[K]>) => {
    view = next;
    if (next.phase !== 'lost' && !isBusy(next)) {
      off?.();
      off = null;
    }
    for (const cb of listeners) cb();
  };
  const apply = (e: AuditJobEvent, other: boolean) => {
    const at = Date.now();
    if (e.state === 'done') set({ phase: 'done', result: e.result as Results[K], other, at });
    else if (e.state === 'cancelled') set({ phase: 'cancelled', other, at });
    else if (e.state === 'failed') set({ phase: 'failed', code: e.error?.code ?? 'internal', reason: undefined, other, at });
    else if (view.phase === 'running') set({ ...view, progress: e.progress });
  };
  const onEvents = (events: AuditJobEvent[]) => {
    for (const e of events) {
      if (e.kind !== kind) continue;
      if (view.phase === 'preparing') early.set(e.jobId, e);
      else if ((view.phase === 'running' || view.phase === 'lost') && view.jobId === e.jobId) apply(e, view.other);
    }
  };
  /** Sửa trạng thái chỉ khi vẫn là job đó đang chạy: câu trả lời của `audit.cancel` có thể tới sau kết quả. */
  const whileRunning = (jobId: string, next: (v: Extract<JobView<Results[K]>, { phase: 'running' }>) => JobView<Results[K]>) => {
    if (view.phase === 'running' && view.jobId === jobId) set(next(view));
  };
  return {
    get: () => view,
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    async start(request) {
      if (isBusy(view)) return;
      early.clear();
      set({ phase: 'preparing' });
      let jobId: string;
      let other = false;
      try {
        off ??= engine.subscribe('audit', onEvents);
        const started = await request();
        if (started === null) return set({ phase: 'idle' });
        jobId = started.jobId;
      } catch (err) {
        const e = toApiError(err);
        const running = e.reason === 'job_running' ? e.details?.['jobId'] : undefined;
        if (typeof running !== 'string') return set({ phase: 'failed', code: e.code, reason: e.reason, other: false, at: Date.now() });
        jobId = running;
        other = true;
      }
      set({ phase: 'running', jobId, other, progress: { done: 0, total: 0 }, cancelling: false, cancelError: null });
      const first = early.get(jobId);
      if (first) apply(first, other);
    },
    async cancel() {
      if (view.phase !== 'running' || view.cancelling) return;
      const { jobId } = view;
      set({ ...view, cancelling: true, cancelError: null });
      try {
        const { cancelled } = await engine.call('audit.cancel', { jobId });
        whileRunning(jobId, ({ other }) => (cancelled ? { phase: 'cancelled', other, at: Date.now() } : { phase: 'lost', jobId, other }));
      } catch (err) {
        whileRunning(jobId, (v) => ({ ...v, cancelling: false, cancelError: toApiError(err).code }));
      }
    },
  };
}

type Runners = { [K in JobKind]: JobRunner<Results[K]> };
const byEngine = new WeakMap<EngineTransport, Runners>();

/** Job xác minh / xuất / dọn dữ liệu của engine đang dùng, và trạng thái hiện tại của nó. */
export function useAuditJob<K extends JobKind>(kind: K): { job: Runners[K]; view: JobView<Results[K]> } {
  const engine = useEngine();
  let runners = byEngine.get(engine);
  if (!runners) byEngine.set(engine, (runners = { verify: createRunner(engine, 'verify'), export: createRunner(engine, 'export'), cleanup: createRunner(engine, 'cleanup') }));
  const job = runners[kind];
  return { job, view: useSyncExternalStore(job.subscribe, job.get as () => JobView<Results[K]>) };
}

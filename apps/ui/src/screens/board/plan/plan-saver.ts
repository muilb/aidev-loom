// Lưu bản kế hoạch đang soạn (F17 R37, plan §11.3; T-17-79): gộp các lần sửa trong nửa giây, mỗi lúc chỉ một lần lưu. Phần chưa lưu nằm ở kho
// bản nháp của cửa sổ, nên lưu lỗi hay đổi màn không mất chữ và app hỏi trước khi đóng cửa sổ. Sống ngoài component: màn đóng rồi vẫn lưu nốt.
import type { ApiError, ApiOutput, BoardPlan, SprintPlan } from '@aidev/contracts';
import { hashKey, type QueryClient } from '@tanstack/react-query';
import { reread } from '../../../engine/reread.ts';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import type { DraftStore } from '../../../shell/drafts.ts';
import { planDrain, type PendingPlan, type SaverState } from './plan-drain.ts';
import { planStarter } from './plan-starter.ts';

export const SAVE_DELAY_MS = 500;
export const planQueryKey = (projectId: string) => ['board.plan.get', { projectId }] as const;
export const planDraftKey = (projectId: string) => `board/${projectId}/plan`;

const IDLE: SaverState = { saving: false, starting: false, error: null, replaced: null };

const same = (a: unknown, b: unknown) => hashKey([a]) === hashKey([b]);

/** Bản đã lưu, ở bộ nhớ đọc của cửa sổ. */
function savedPlan(engine: EngineTransport, qc: QueryClient, projectId: string) {
  const queryKey = planQueryKey(projectId);
  const keep = (next: BoardPlan | null) => {
    // Bỏ lần đọc đang chạy, để bản cũ không ghi đè bản vừa có.
    void qc.cancelQueries({ queryKey });
    qc.setQueryData<ApiOutput<'board.plan.get'>>(queryKey, { current: next });
  };
  return {
    current: () => qc.getQueryData<ApiOutput<'board.plan.get'>>(queryKey)?.current ?? null,
    keep,
    reload: async () => keep((await engine.call('board.plan.get', { projectId })).current),
    refresh: () => void reread(qc, queryKey),
    reading: () => qc.isFetching({ queryKey }) > 0,
    /** Engine đã báo đổi (tin `plan`) mà chưa đọc lại xong. */
    stale: () => qc.getQueryState(queryKey)?.isInvalidated === true,
  };
}

function saverState() {
  const listeners = new Set<() => void>();
  let state = IDLE;
  return {
    state: () => state,
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    set(patch: Partial<SaverState>) {
      state = { ...state, ...patch };
      listeners.forEach((l) => l());
    },
  };
}

function createPlanSaver(engine: EngineTransport, qc: QueryClient, drafts: DraftStore, projectId: string) {
  const key = planDraftKey(projectId);
  const { state, subscribe, set } = saverState();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  const pending = () => drafts.get(key) as PendingPlan | undefined;
  const saved = savedPlan(engine, qc, projectId);
  const { current, keep } = saved;
  const { drain, giveWay } = planDrain({ engine, drafts, projectId, key, saved, same, state, set });
  /** Lưu ngay phần đang chờ. */
  const flush = (): Promise<void> => {
    clearTimeout(timer);
    if (running) return running;
    if (!pending()) return Promise.resolve();
    set({ saving: true, error: null });
    running = drain()
      .catch((e: unknown) => set({ error: toApiError(e) }))
      .finally(() => {
        running = null;
        set({ saving: false });
      });
    return running;
  };
  const sending = () => state().starting || current()?.send?.state === 'sending';
  /** `fallback`: bản để bắt đầu khi chưa soạn lần nào. Đang đưa đi thì không sửa được (R40). */
  const edit = (change: (plan: SprintPlan) => SprintPlan, fallback: SprintPlan) => {
    if (sending()) return;
    const now = pending();
    const from = now?.plan ?? current()?.plan ?? fallback;
    const plan = change(from);
    if (plan === from) return;
    drafts.set(key, { plan, rev: now?.rev ?? current()?.rev ?? 0 });
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };
  return {
    state, subscribe, flush, edit,
    /** Lấy lại bản đã bị thay. Đang đưa đi thì chưa lấy được, bản đó vẫn được giữ. */
    restoreMine() {
      const mine = state().replaced;
      if (!mine || sending()) return;
      set({ replaced: null });
      edit(() => mine, mine);
    },
    /** Đã xem bản của cửa sổ khác và dùng bản đó. */
    acceptOther: () => set({ replaced: null }),
    start: planStarter({ ...saved, engine, projectId, flush, same, set, pending: () => pending() !== undefined, failed: () => state().error }),
    /** Bỏ cả bản nháp. Trả lỗi để hộp hỏi lại hiện; `plan_changed` thì màn đã có bản mới để xem trước khi bỏ. */
    async discard(): Promise<ApiError | null> {
      clearTimeout(timer);
      await running;
      const now = current();
      try {
        if (now) await engine.call('board.plan.discard', { projectId, planRev: now.rev, confirmed: true });
      } catch (e) {
        const error = toApiError(e);
        if (error.reason === 'plan_changed') await giveWay().catch(() => undefined);
        return error;
      }
      keep(null);
      drafts.clear(key);
      set(IDLE);
      return null;
    },
  };
}
export type PlanSaver = ReturnType<typeof createPlanSaver>;

const savers = new WeakMap<DraftStore, Map<string, PlanSaver>>();
/** Mỗi cửa sổ và project đúng một bộ lưu: mở lại màn lúc lần lưu trước chưa xong thì vẫn nối tiếp nhau. */
export function planSaver(engine: EngineTransport, qc: QueryClient, drafts: DraftStore, projectId: string): PlanSaver {
  const mine = savers.get(drafts) ?? new Map<string, PlanSaver>();
  savers.set(drafts, mine);
  const saver = mine.get(projectId) ?? createPlanSaver(engine, qc, drafts, projectId);
  mine.set(projectId, saver);
  return saver;
}

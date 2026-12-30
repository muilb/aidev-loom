// Lưu bản kế hoạch đang soạn (F17 R37, plan §11.3; T-17-79): gộp các lần sửa trong nửa giây, mỗi lúc chỉ một lần lưu. Phần chưa lưu nằm ở kho
// bản nháp của cửa sổ, nên lưu lỗi hay đổi màn không mất chữ và app hỏi trước khi đóng cửa sổ. Sống ngoài component: màn đóng rồi vẫn lưu nốt.
import { SprintPlanSchema, type ApiError, type ApiOutput, type BoardPlan, type SprintPlan } from '@aidev/contracts';
import { hashKey, type QueryClient } from '@tanstack/react-query';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import type { DraftStore } from '../../../shell/drafts.ts';

export const SAVE_DELAY_MS = 500;
export const planQueryKey = (projectId: string) => ['board.plan.get', { projectId }] as const;
export const planDraftKey = (projectId: string) => `board/${projectId}/plan`;

/** Phần chưa lưu; `rev`: bản đã lưu mà nó bắt đầu từ đó. */
export interface PendingPlan {
  plan: SprintPlan;
  rev: number;
}
export interface SaverState {
  saving: boolean;
  error: ApiError | null;
  /** Chữ của cửa sổ này đã bị bản ở cửa sổ khác thay; giữ tới khi người dùng chọn lấy lại hay dùng bản kia, kể cả khi đã gõ tiếp. */
  replaced: SprintPlan | null;
}
const IDLE: SaverState = { saving: false, error: null, replaced: null };

/** Ví dụ tên quá dài: giữ trên màn, chưa gửi. */
export const isSavable = (plan: SprintPlan) => SprintPlanSchema.safeParse(plan).success;
const same = (a: unknown, b: unknown) => hashKey([a]) === hashKey([b]);

/** Bản đã lưu, ở bộ nhớ đọc của cửa sổ. */
function savedPlan(qc: QueryClient, projectId: string) {
  const queryKey = planQueryKey(projectId);
  return {
    current: () => qc.getQueryData<ApiOutput<'board.plan.get'>>(queryKey)?.current ?? null,
    keep(next: BoardPlan | null) {
      // Bỏ lần đọc đang chạy, để bản cũ không ghi đè bản vừa có.
      void qc.cancelQueries({ queryKey });
      qc.setQueryData<ApiOutput<'board.plan.get'>>(queryKey, { current: next });
    },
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

interface DrainParts extends Pick<ReturnType<typeof saverState>, 'state' | 'set'> {
  engine: EngineTransport;
  drafts: DraftStore;
  projectId: string;
  key: string;
  saved: ReturnType<typeof savedPlan>;
  pending(): PendingPlan | undefined;
}

/** Gửi phần chưa lưu tới khi hết, mỗi lúc một lần lưu. */
function planDrain({ engine, drafts, projectId, key, saved: { current, keep }, pending, state, set }: DrainParts) {
  const reload = async () => keep((await engine.call('board.plan.get', { projectId })).current);
  /** Cửa sổ khác vừa lưu: hiện bản đó, giữ bản của mình để lấy lại. Hai bản giống nhau (câu trả lời lần trước bị mất) thì coi như đã lưu.
   * Đang có bản chờ lấy lại thì vẫn giữ bản đó: nút trên màn nói về nó. */
  const giveWay = async () => {
    await reload();
    const mine = pending();
    drafts.clear(key);
    if (mine && !same(mine.plan, current()?.plan)) set({ replaced: state().replaced ?? mine.plan });
  };
  const drain = async () => {
    for (let sent = pending(); sent && isSavable(sent.plan); sent = pending()) {
      try {
        const next = await engine.call('board.plan.save', { projectId, planRev: sent.rev, plan: sent.plan });
        keep(next);
        const now = pending();
        if (now?.plan === sent.plan) drafts.clear(key);
        else if (now) drafts.set(key, { ...now, rev: next.rev });
      } catch (e) {
        if (toApiError(e).reason !== 'plan_changed') throw e;
        await giveWay();
      }
    }
  };
  return { drain, giveWay };
}

function createPlanSaver(engine: EngineTransport, qc: QueryClient, drafts: DraftStore, projectId: string) {
  const key = planDraftKey(projectId);
  const { state, subscribe, set } = saverState();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  const pending = () => drafts.get(key) as PendingPlan | undefined;
  const saved = savedPlan(qc, projectId);
  const { current, keep } = saved;
  const { drain, giveWay } = planDrain({ engine, drafts, projectId, key, saved, pending, state, set });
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
  /** `fallback`: bản để bắt đầu khi chưa soạn lần nào. */
  const edit = (change: (plan: SprintPlan) => SprintPlan, fallback: SprintPlan) => {
    const now = pending();
    const from = now?.plan ?? current()?.plan ?? fallback;
    const plan = change(from);
    if (plan === from) return;
    drafts.set(key, { plan, rev: now?.rev ?? current()?.rev ?? 0 });
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };
  return {
    state, subscribe,
    flush, edit,
    /** Lấy lại bản đã bị thay. */
    restoreMine() {
      const mine = state().replaced;
      if (!mine) return;
      set({ replaced: null });
      edit(() => mine, mine);
    },
    /** Đã xem bản của cửa sổ khác và dùng bản đó. */
    acceptOther: () => set({ replaced: null }),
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

// Gửi phần kế hoạch chưa lưu tới khi hết (F17 R37; T-17-79, T-17-80), mỗi lúc một lần lưu, trên đúng số bản mà engine đang giữ.
import { SprintPlanSchema, type ApiError, type BoardPlan, type SprintPlan } from '@aidev/contracts';
import type { DraftStore } from '../../../shell/drafts.ts';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';

/** Phần chưa lưu; `rev`: bản đã lưu mà nó bắt đầu từ đó. */
export interface PendingPlan {
  plan: SprintPlan;
  rev: number;
}
export interface SaverState {
  saving: boolean;
  /** Đã bấm đưa đi hoặc đưa tiếp, engine chưa trả lời. */
  starting: boolean;
  error: ApiError | null;
  /** Chữ của cửa sổ này đã bị bản ở cửa sổ khác thay; giữ tới khi người dùng chọn lấy lại hay dùng bản kia, kể cả khi đã gõ tiếp. */
  replaced: SprintPlan | null;
}

/** Ví dụ tên quá dài: giữ trên màn, chưa gửi. */
export const isSavable = (plan: SprintPlan) => SprintPlanSchema.safeParse(plan).success;

interface DrainParts {
  engine: EngineTransport;
  drafts: DraftStore;
  projectId: string;
  /** Khoá của bản nháp ở kho của cửa sổ. */
  key: string;
  saved: { current(): BoardPlan | null; keep(next: BoardPlan): void; reload(): Promise<void>; refresh(): void; reading(): boolean; stale(): boolean };
  same(a: unknown, b: unknown): boolean;
  state(): SaverState;
  set(patch: Partial<SaverState>): void;
}

export function planDrain({ engine, drafts, projectId, key, saved, same, state, set }: DrainParts) {
  const { current, keep, reload, refresh, reading, stale } = saved;
  const pending = () => drafts.get(key) as PendingPlan | undefined;
  /** Bản khác đã được lưu: hiện bản đó, giữ bản của mình để lấy lại. Hai bản giống nhau (câu trả lời lần trước bị mất) thì coi như đã lưu.
   * Đang có bản chờ lấy lại thì vẫn giữ bản đó: nút trên màn nói về nó. */
  const giveWay = async () => {
    await reload();
    const mine = pending();
    drafts.clear(key);
    if (mine && !same(mine.plan, current()?.plan)) set({ replaced: state().replaced ?? mine.plan });
  };
  const save = async (sent: PendingPlan) => {
    const next = await engine.call('board.plan.save', { projectId, planRev: sent.rev, plan: sent.plan });
    const again = reading();
    keep(next);
    // `keep` vừa bỏ một lần đọc, có thể là lần đọc theo tin mới hơn.
    if (again) refresh();
    const now = pending();
    if (now?.plan === sent.plan) drafts.clear(key);
    else if (now) drafts.set(key, { ...now, rev: next.rev });
  };
  /**
   * Lần đưa đi cũng làm kế hoạch có số bản mới, nên có tin `plan` thì đọc lại rồi mới lưu. Không đọc được thì cứ gửi: engine tự so số bản.
   */
  const outdated = async ({ rev }: PendingPlan) => stale() && (await reload().then(() => true, () => false)) && (current()?.rev ?? 0) !== rev;
  const drain = async () => {
    for (let sent = pending(); sent && isSavable(sent.plan); sent = pending()) {
      try {
        if (await outdated(sent)) await giveWay();
        else await save(sent);
      } catch (e) {
        if (toApiError(e).reason !== 'plan_changed') throw e;
        await giveWay();
      }
    }
  };
  return { drain, giveWay };
}

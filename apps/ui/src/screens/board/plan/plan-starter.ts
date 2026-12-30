// Bắt đầu đưa kế hoạch đi, hoặc đưa tiếp (F17 R40, R41; T-17-80): lưu nốt bản nháp rồi mới gửi lệnh, và chỉ gửi đúng bản người lập đang nhìn.
// Engine trả lời ngay khi đã ghi việc; tiến độ tới bằng tin `plan`.
import { apiError, type ApiError, type ApiInput, type BoardPlan, type SprintPlan } from '@aidev/contracts';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';

/** `resume`: gửi nốt lần đang dừng; còn lại là lần đưa đi mới. */
export type StartWhat = 'resume' | ApiInput<'board.plan.send'>['into'];

interface StarterParts {
  engine: EngineTransport;
  projectId: string;
  flush(): Promise<void>;
  /** Còn phần chưa lưu. */
  pending(): boolean;
  /** Lỗi của lần lưu gần nhất. */
  failed(): ApiError | null;
  current(): BoardPlan | null;
  /** Hai bản giống hệt nhau. */
  same(a: unknown, b: unknown): boolean;
  keep(next: BoardPlan): void;
  reload(): Promise<void>;
  /** Đọc lại sau câu trả lời, phòng khi tin tiến độ tới trước nó. */
  refresh(): void;
  set(patch: { starting: boolean }): void;
}

const refused = (reason: 'plan_changed' | 'plan_not_ready') => apiError('conflict', 'plan not sent', { reason });

export function planStarter({ engine, projectId, flush, pending, failed, current, same, keep, reload, refresh, set }: StarterParts) {
  const send = async (seen: SprintPlan, what: StartWhat): Promise<ApiError | null> => {
    await flush();
    const saved = current();
    if (pending() || !saved) return failed() ?? refused('plan_not_ready');
    // Cửa sổ khác vừa lưu bản khác: người lập phải nhìn lại.
    if (!same(saved.plan, seen)) return refused('plan_changed');
    const at = { projectId, planRev: saved.rev, confirmed: true } as const;
    try {
      keep(what === 'resume' ? await engine.call('board.plan.resume', at) : await engine.call('board.plan.send', { ...at, into: what }));
      refresh();
      return null;
    } catch (e) {
      // Có thể chỉ câu trả lời bị mất, hoặc cửa sổ khác vừa bấm: bản đọc lại mới nói đúng.
      await reload().catch(() => undefined);
      const { send } = current() ?? {};
      return send && !same(send, saved.send) ? null : toApiError(e);
    }
  };
  let running: Promise<ApiError | null> | null = null;
  /** `seen`: bản kế hoạch đang hiện. Bấm lần nữa trong lúc chờ thì vẫn là một lần gửi. */
  return (seen: SprintPlan, what: StartWhat): Promise<ApiError | null> => {
    if (running) return running;
    set({ starting: true });
    running = send(seen, what).finally(() => {
      running = null;
      set({ starting: false });
    });
    return running;
  };
}

// "Tạm dừng nhận việc", "Nhận tiếp", "Dừng hết" (F17 R13, R17). Trạng thái tạm dừng nằm ở `settings.board` nên còn sau khi mở lại app.
import type { ApiInput } from '@aidev/contracts';
import { sessionsInState } from '@aidev/kernel';
import type { TakeDeps, TakeServices } from './ports.ts';
import { linkedSessions } from './work-state.ts';

type Start<T> = (input: ApiInput<'board.card.start'>) => Promise<T>;

export function createRunControl({ db, now, bus }: TakeServices, deps: Pick<TakeDeps, 'settings' | 'sessions'>) {
  /** Thẻ đang bắt đầu dở: trạm đã cho giữ hoặc sắp cho, session chưa có. */
  const starting = new Set<Promise<unknown>>();
  /** Session mà "Dừng hết" xét tới; số việc cùng lúc và trần token (R13) thì chỉ tính session từ thẻ. */
  const ours = (): string[] => [...linkedSessions({ db }), ...deps.sessions.fixes.ids()];
  const running = (): string[] => sessionsInState(db, ours(), ['queued', 'running']);

  /** Session chờ duyệt, chờ người dùng nhập, hoặc chờ session con: "Dừng hết" giữ lại. */
  const waiting = (): number => sessionsInState(db, ours(), ['waiting']).length;
  /** Hai con số trong câu xác nhận của "Dừng hết". */
  const counts = () => ({ waitingSessions: waiting(), runningSessions: running().length });

  /** Trả số session đã huỷ. Một session không huỷ được thì vẫn huỷ hết các session khác rồi mới báo lỗi. */
  async function cancelRunning(): Promise<number> {
    const results = await Promise.allSettled(running().map((id) => deps.sessions.cancel(id).catch((err: unknown) => {
      // Vừa tự xong trước khi lệnh tới: không còn gì để huỷ.
      if (running().includes(id)) throw err;
      return false;
    })));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return results.filter((r) => r.status === 'fulfilled' && r.value !== false).length;
  }

  return {
    counts,
    /** Gọi `changed` mỗi khi một trong hai số của `counts` đổi. Trả hàm dừng. */
    watch(changed: () => void): () => void {
      const now = () => JSON.stringify(counts());
      let shown = now();
      return bus.subscribe((events) => {
        if (!events.some((e) => e.type === 'session_state') || now() === shown) return;
        shown = now();
        changed();
      });
    },
    /** Theo dõi mọi lần bắt đầu, người bấm hay máy tự lấy, để "Dừng hết" không sót session sinh ra ngay sau đó. */
    tracked: <T>(start: Start<T>): Start<T> => async (input) => {
      const run = start(input);
      starting.add(run);
      try {
        return await run;
      } finally {
        starting.delete(run);
      }
    },
    pause: (): void => deps.settings.write({ paused: true }),
    resume: (): void => deps.settings.write({ paused: false, resumedAt: now() }),
    async stopAll(): Promise<{ cancelled: number }> {
      deps.settings.write({ paused: true });
      deps.sessions.fixes.stopStarting();
      const pending = [...starting];
      // Huỷ ngay việc đang chạy, không đợi trạm trả lời cho thẻ đang bắt đầu dở (NFR-05).
      const first = await cancelRunning();
      await Promise.allSettled(pending);
      return { cancelled: first + (await cancelRunning()) };
    },
  };
}
export type RunControl = ReturnType<typeof createRunControl>;

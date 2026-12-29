// "Tạm dừng nhận việc", "Nhận tiếp", "Dừng hết" (F17 R13, R17). Trạng thái tạm dừng nằm ở `settings.board` nên còn sau khi mở lại app.
import type { ApiInput } from '@aidev/contracts';
import type { BoardDeps, BoardServices } from './ports.ts';

type Start<T> = (input: ApiInput<'board.card.start'>) => Promise<T>;

export function createRunControl({ db, now, bus }: Pick<BoardServices, 'db' | 'now' | 'bus'>, deps: BoardDeps) {
  /** Thẻ đang bắt đầu dở: trạm đã cho giữ hoặc sắp cho, session chưa có. */
  const starting = new Set<Promise<unknown>>();
  const running = (): string[] => db.prepare(`SELECT id FROM sessions WHERE state IN ('queued', 'running')
    AND id IN (SELECT session_id FROM board_link WHERE session_id IS NOT NULL)`).all<{ id: string }>().map((r) => r.id);

  /** Session chờ duyệt, chờ người dùng nhập, hoặc chờ session con: "Dừng hết" giữ lại. */
  const waiting = (): number => db.prepare(`SELECT count(*) AS n FROM sessions WHERE state = 'waiting'
    AND id IN (SELECT session_id FROM board_link WHERE session_id IS NOT NULL)`).get<{ n: number }>()?.n ?? 0;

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
    waiting,
    /** Gọi `changed` mỗi khi số session đang chờ đổi. Trả hàm dừng. */
    watch(changed: () => void): () => void {
      let shown = waiting();
      return bus.subscribe((events) => {
        if (!events.some((e) => e.type === 'session_state') || waiting() === shown) return;
        shown = waiting();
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
      const pending = [...starting];
      // Huỷ ngay việc đang chạy, không đợi trạm trả lời cho thẻ đang bắt đầu dở (NFR-05).
      const first = await cancelRunning();
      await Promise.allSettled(pending);
      return { cancelled: first + (await cancelRunning()) };
    },
  };
}
export type RunControl = ReturnType<typeof createRunControl>;

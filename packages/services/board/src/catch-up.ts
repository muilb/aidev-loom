// Lệnh vừa xong thì bảng trên máy cũng phải có thay đổi đó (F17 R24, R28): trạm trả lời lệnh trước rồi mới đẩy tin, nên làm tiếp ngay
// sẽ dựa trên bản cũ và bị báo là thẻ vừa được sửa ở nơi khác.
import type { BoardCache } from './cache.ts';
import type { Watch, Watches } from './watches.ts';

/** Chờ tin của trạm chừng này rồi tải lại cả bảng. */
export const CATCH_UP_MS = 1000;
/** Lệnh đã xong ở trạm: trả lời màn hình dù tải lại chưa xong, bảng đổi sau. */
export const SETTLE_MS = 4000;

type About = { projectId?: string; cardId?: string; sprintId?: string };

export function createCatchUp(watches: Watches, cache: BoardCache, open: (projectId: string, w: Watch) => Promise<void>) {
  let stopped = false;
  const behind = (projectId: string, w: Watch): boolean =>
    !stopped && watches.all.get(projectId) === w && (cache.read(projectId, w.stationId)?.seq ?? Infinity) < w.due;

  /** Số thay đổi đếm riêng từng project, nên phải biết lệnh thuộc bảng nào. */
  function concerns(projectId: string, w: Watch, { projectId: stationId, cardId, sprintId }: About): boolean {
    if (stationId !== undefined) return w.stationId === stationId;
    const board = cache.read(projectId, w.stationId);
    return board !== null && (board.cards.some((c) => c.card.id === cardId) || board.sprints.some((s) => s.id === sprintId));
  }

  /** Chờ tin của trạm. Luồng tin không nối, hay đứt lúc đang chờ, thì tin không tới: khỏi chờ. */
  const arrived = (projectId: string, w: Watch): Promise<void> => new Promise((done) => {
    const timer = setTimeout(done, CATCH_UP_MS).unref();
    w.moved = () => void ((behind(projectId, w) && w.stream === 'live') || (clearTimeout(timer), done()));
    w.moved();
  });

  async function catchUp(projectId: string, w: Watch): Promise<void> {
    while (behind(projectId, w)) {
      await arrived(projectId, w);
      // Lần tải bắt đầu từ trước lệnh có thể mang bản cũ: đợi nó xong rồi mới xét.
      await w.loading?.catch(() => undefined);
      if (!behind(projectId, w)) return;
      const { due } = w;
      await open(projectId, w).catch(() => undefined);
      // Không tải được, hoặc trạm vừa khôi phục nên số đếm lại từ đầu: chờ nữa cũng không tới.
      if (w.due === due) w.due = 0;
    }
  }

  return {
    /** Trạm vừa nhận một lệnh và trả số `seq`. */
    expect(about: About, seq: number): void {
      for (const [projectId, w] of watches.all) {
        if (!concerns(projectId, w, about)) continue;
        w.due = Math.max(w.due, seq);
        if (behind(projectId, w)) w.catching ??= catchUp(projectId, w).finally(() => (w.catching = null));
      }
    },
    /** Xong khi bảng trên máy đã có mọi lệnh đã gửi, hoặc đã chờ đủ lâu. */
    async settled(projectId: string): Promise<void> {
      const catching = watches.all.get(projectId)?.catching;
      if (!catching) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([catching, new Promise((late) => (timer = setTimeout(late, SETTLE_MS)))]).finally(() => clearTimeout(timer));
    },
    stop: (): void => void (stopped = true),
  };
}

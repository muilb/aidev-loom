// Các thẻ máy có thể tự lấy lúc này (F17 R11, R12), gom từ mọi project đã ghép để đưa vào `take-rules.ts`.
import type { BoardSnapshot } from '@aidev/contracts';
import type { AcceptedCards, ReadBoard, TakeDeps, TakeServices } from './ports.ts';
import type { TakeCard } from './take-rules.ts';

export function createTakeList({ db }: Pick<TakeServices, 'db'>, deps: Pick<TakeDeps, 'projects'>, read: ReadBoard, accepted: AcceptedCards) {
  /** Đã nhận ở chính project này, và máy này không còn lần giữ nào đang mở: trạm có thể đã cho giữ mà chưa báo xuống. */
  const takeable = (cardId: string, projectId: string): boolean => db.prepare(`SELECT 1 FROM board_accept a WHERE card_id = ? AND project_id = ?
    AND NOT EXISTS (SELECT 1 FROM board_link l WHERE l.card_id = a.card_id AND l.closed_at IS NULL)`).get(cardId, projectId) !== undefined;

  async function ofProject(projectId: string, board: BoardSnapshot): Promise<TakeCard[]> {
    // Hết sprint thì trạm không cho bắt đầu thẻ nào (R5).
    if (!board.sprints.some((s) => s.state === 'open')) return [];
    const cards = accepted.candidates(board).filter((c) => takeable(c.id, projectId));
    const find = await accepted.lookup(projectId, cards);
    return cards.map((c) => {
      const { accepted: valid, blocked, agentReady, pr } = find(c);
      return {
        cardId: c.id, projectId, position: c.position, rev: c.rev, accept: valid ? 'accepted' : 'stale',
        projectTrusted: blocked !== 'project_untrusted', workflowTrusted: blocked !== 'workflow_untrusted', agentReady, pr,
      };
    });
  }

  /** Thứ tự project theo mã trên trạm, để hai máy của cùng một người lấy việc theo cùng thứ tự. */
  const linked = (): string[] =>
    deps.projects.linked().map((id) => ({ id, key: deps.projects.get(id)?.linkedId ?? '' })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).map((p) => p.id);

  return async (why: Parameters<ReadBoard>[1]): Promise<{ cards: TakeCard[]; unread: boolean }> => {
    let failed = 0;
    const found = await Promise.all(linked().map(async (projectId) => {
      // Không tải được bảng của một project thì các project khác vẫn chạy.
      const board = await read(projectId, why).catch(() => (failed++, null));
      return board ? ofProject(projectId, board) : [];
    }));
    return { cards: found.flat(), unread: failed > 0 && failed === found.length };
  };
}

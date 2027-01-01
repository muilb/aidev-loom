// Chuyển thẻ và đổi thứ tự trong cột (F17 R9): menu và kéo thả cùng gọi một lệnh `board.card.move`.
import { ApiFailure, apiError, type ApiInput, type ApiOutput, type BoardCard } from '@aidev/contracts';
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { afterIdNow } from './model.ts';

/** Đổi thứ tự: giữ chỗ người dùng đã chọn, tới lượt gửi mới đổi ra `afterId`. */
export interface Place {
  projectId: string;
  cardId: string;
  /** Cột lúc người dùng chọn. */
  column: BoardCard['card']['state'];
  /** Các thẻ đứng trên chỗ mới, gần nhất trước. */
  above: readonly string[];
}
type Move = ApiInput<'board.card.move'> | Place;

export function useMoveCard(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const board = ['board.get', { projectId }];
  const mutationKey = ['board.card.move', projectId];
  /** Lệnh trước trong hàng có thể vừa đưa thẻ đứng cạnh sang cột khác, nên xếp theo bảng lúc này. */
  const placed = async ({ cardId, column, above }: Place): Promise<ApiInput<'board.card.move'>> => {
    // Người dùng rời bảng thì không ai đọc lại sau lệnh trước: bản trong máy đã cũ thì đọc ở đây.
    const now = await qc.fetchQuery({ queryKey: board, queryFn: () => engine.call('board.get', { projectId, opened: false }), staleTime: Infinity });
    const cards = now.board?.cards ?? [];
    const afterId = afterIdNow(cards.filter((c) => c.card.state === column).map((c) => c.card.id), cardId, above);
    if (afterId === undefined) throw new ApiFailure(apiError('conflict', 'Thẻ đã rời cột', { reason: 'card_changed' }));
    return { projectId, cardId, afterId };
  };
  const { mutateAsync } = useMutation({
    mutationKey,
    // Chuyển thêm thẻ khác lúc lệnh trước chưa xong thì chờ tới lượt, không bị bỏ qua.
    scope: { id: mutationKey.join(' ') },
    mutationFn: async (move: Move) => engine.call('board.card.move', 'above' in move ? await placed(move) : move),
    // Cả khi bị từ chối: thẻ có thể vừa đổi ở nơi khác (R28), nên đọc lại bản mới.
    onSettled: () => qc.invalidateQueries({ queryKey: board }),
  });
  // Đọc từ hàng lệnh chung chứ không giữ ở màn: đổi project rồi quay lại vẫn thấy thẻ nào đang lưu.
  const pending = { mutationKey, status: 'pending' as const };
  const saving = useMutationState({ filters: pending, select: (m) => (m.state.variables as Move).cardId });
  return {
    /** Thẻ đang chờ lệnh chuyển xong. */
    saving,
    /** `null` = chính thẻ này đang lưu: số bản trên màn hình là số cũ, gửi thêm chỉ bị trạm từ chối. */
    send(move: Move): Promise<ApiOutput<'board.card.move'>> | null {
      const same = qc.getMutationCache().find({ ...pending, predicate: (m) => (m.state.variables as Move).cardId === move.cardId });
      return same ? null : mutateAsync(move);
    },
  };
}

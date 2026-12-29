// Chuyển thẻ và đổi thứ tự trong cột (F17 R9): menu và kéo thả cùng gọi một lệnh `board.card.move`.
import type { ApiInput } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

export function useMoveCard(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiInput<'board.card.move'>) => engine.call('board.card.move', input),
    // Cả khi bị từ chối: thẻ có thể vừa đổi ở nơi khác (R28), nên đọc lại bản mới.
    onSettled: () => qc.invalidateQueries({ queryKey: ['board.get', { projectId }] }),
  });
}

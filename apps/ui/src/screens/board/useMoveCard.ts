// Chuyển thẻ và đổi thứ tự trong cột (F17 R9): menu và kéo thả cùng gọi một lệnh `board.card.move`.
import type { ApiInput, ApiOutput } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';

export function useMoveCard(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [saving, setSaving] = useState<readonly string[]>([]);
  const { mutateAsync } = useMutation({
    // Chuyển thêm thẻ khác lúc lệnh trước chưa xong thì chờ tới lượt, không bị bỏ qua.
    scope: { id: `board.card.move ${projectId}` },
    mutationFn: (input: ApiInput<'board.card.move'>) => engine.call('board.card.move', input),
    // Cả khi bị từ chối: thẻ có thể vừa đổi ở nơi khác (R28), nên đọc lại bản mới.
    onSettled: () => qc.invalidateQueries({ queryKey: ['board.get', { projectId }] }),
  });
  return {
    /** Thẻ đang chờ lệnh chuyển xong. */
    saving,
    /** `null` = chính thẻ này đang lưu: số bản trên màn hình là số cũ, gửi thêm chỉ bị trạm từ chối. */
    send(input: ApiInput<'board.card.move'>): Promise<ApiOutput<'board.card.move'>> | null {
      const { cardId } = input;
      if (saving.includes(cardId)) return null;
      setSaving((ids) => [...ids, cardId]);
      return mutateAsync(input).finally(() => setSaving((ids) => ids.filter((id) => id !== cardId)));
    },
  };
}

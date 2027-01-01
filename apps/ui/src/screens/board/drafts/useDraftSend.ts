// Tạo thẻ từ một danh sách nháp (F17 R45; T-17-88). Tiến độ nằm ở engine, nên đóng màn hay mở lại app vẫn đúng. App không tự tạo tiếp.
import type { ApiError, ApiOutput, DraftSend, DraftSource } from '@aidev/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { toApiError } from '../../../engine/transport.ts';
import { whileOpen } from '../../../engine/while-open.ts';
import { useBoardEvents } from '../useBoard.ts';
import type { DraftCards } from './draft-send-model.ts';

export interface DraftSendState {
  /** `null` = chưa tạo lần nào, hoặc chưa đọc xong. */
  send: DraftSend | null;
  /** Đã đọc được tiến độ; chưa đọc được thì chưa biết thẻ nào đã tạo. */
  ready: boolean;
  /** Đang gửi lệnh tạo và chưa có trả lời. */
  pending: boolean;
  /** Vì sao lần bấm gần nhất không chạy được, hoặc vì sao không đọc được tiến độ. */
  error: ApiError | null;
  create(cards: DraftCards): void;
}

export function useDraftSend(projectId: string, source: DraftSource): DraftSendState {
  const engine = useEngine();
  const qc = useQueryClient();
  useBoardEvents();
  const key = ['board.drafts.get', { projectId, source }] as const;
  const q = useQuery({ queryKey: key, ...whileOpen(() => engine.call('board.drafts.get', { projectId, source })) });
  // Bấm nhanh hai lần thì lần hai tới trước khi màn vẽ lại.
  const sending = useRef(false);
  const command = useMutation<ApiOutput<'board.drafts.create'>, unknown, DraftCards>({
    mutationFn: (cards) => engine.call('board.drafts.create', { projectId, source, cards, confirmed: true }),
    onSettled: () => {
      sending.current = false;
      // Đọc lại thay vì ghi câu trả lời vào: tin tiến độ có thể đã tới trước nó.
      return reread(qc, key);
    },
  });
  const failed = command.error ?? q.error;
  return {
    send: q.data?.send ?? null, ready: q.data !== undefined, pending: command.isPending, error: failed ? toApiError(failed) : null,
    create(cards) {
      if (sending.current) return;
      sending.current = true;
      command.mutate(cards);
    },
  };
}

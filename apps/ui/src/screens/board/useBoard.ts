// Đọc bảng việc qua Engine API (F17 §6). Topic `board` không có push ban đầu: đọc trước, rồi cập nhật theo event. Không poll.
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';

const STATUS_KEY = ['board.status', {}] as const;

/** Đọc lại mọi thứ dựng từ bảng; vắng `projectId` = mọi project. Có `cardId` thì bình luận và lịch sử chỉ đọc lại của thẻ đó. */
export const refreshBoard = (qc: QueryClient, projectId?: string, cardId: string | null = null) =>
  Promise.all(
    ['board.get', 'board.card', 'board.acceptPreview'].map((name) => {
      const input = name === 'board.card' && cardId !== null ? { projectId, cardId } : { projectId };
      return qc.invalidateQueries({ queryKey: projectId === undefined ? [name] : [name, input] });
    }),
  );

export function useBoardStatus() {
  const engine = useEngine();
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => engine.call('board.status', {}) });
}

/**
 * Mở bảng, hay từ màn khác quay lại (`active`), thì đọc lại và báo `opened`, kể cả khi còn bản cũ: engine ưu tiên nghe trực tiếp bảng
 * vừa mở (R24). Chỉ gọi ở một chỗ trong màn, vì mỗi lần gọi có cờ `opened` riêng.
 */
export function useBoard(projectId: string, active: boolean) {
  const engine = useEngine();
  const opened = useRef(true);
  const wasActive = useRef(active);
  const q = useQuery({
    queryKey: ['board.get', { projectId }],
    queryFn: async () => {
      const board = await engine.call('board.get', { projectId, opened: opened.current });
      opened.current = false;
      return board;
    },
    refetchOnMount: 'always',
  });
  const { refetch } = q;
  useEffect(() => {
    if (active && !wasActive.current) {
      opened.current = true;
      void refetch();
    }
    wasActive.current = active;
  }, [active, refetch]);
  return q;
}

/** Gọi một lần ở gốc màn. Nối, mất nối hay ghép project đều có thể đổi bảng nên đọc lại cả `board.get`. */
export function useBoardEvents(): void {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(
    () =>
      engine.subscribe('board', (events) => {
        for (const e of events) {
          if (e.type === 'changed') void refreshBoard(qc, e.projectId, e.cardId);
          if (e.type === 'status') {
            // Bỏ lần đọc đang chạy, để kết quả cũ không ghi đè trạng thái vừa nhận.
            void qc.cancelQueries({ queryKey: STATUS_KEY });
            qc.setQueryData(STATUS_KEY, e.status);
            void refreshBoard(qc);
          }
        }
      }),
    [engine, qc],
  );
}

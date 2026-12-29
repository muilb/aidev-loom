// Đọc bảng việc qua Engine API (F17 §6). Topic `board` không có push ban đầu: đọc trước, rồi cập nhật theo event. Không poll.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';

const STATUS_KEY = ['board.status', {}] as const;

export function useBoardStatus() {
  const engine = useEngine();
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => engine.call('board.status', {}) });
}

export function useBoard(projectId: string) {
  const engine = useEngine();
  return useQuery({ queryKey: ['board.get', { projectId }], queryFn: () => engine.call('board.get', { projectId }) });
}

/** Gọi một lần ở gốc màn. Nối, mất nối hay ghép project đều có thể đổi bảng nên đọc lại cả `board.get`. */
export function useBoardEvents(): void {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(
    () =>
      engine.subscribe('board', (events) => {
        for (const e of events) {
          if (e.type === 'changed') {
            void qc.invalidateQueries({ queryKey: ['board.get', { projectId: e.projectId }] });
            void qc.invalidateQueries({ queryKey: ['board.card', { projectId: e.projectId }] });
          }
          if (e.type === 'status') {
            // Bỏ lần đọc đang chạy, để kết quả cũ không ghi đè trạng thái vừa nhận.
            void qc.cancelQueries({ queryKey: STATUS_KEY });
            qc.setQueryData(STATUS_KEY, e.status);
            void qc.invalidateQueries({ queryKey: ['board.get'] });
            void qc.invalidateQueries({ queryKey: ['board.card'] });
          }
        }
      }),
    [engine, qc],
  );
}

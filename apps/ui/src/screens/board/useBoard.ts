// Đọc bảng việc qua Engine API (F17 §6). Topic `board` không có push ban đầu: đọc trước, rồi cập nhật theo event. Không poll.
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import type { EngineTransport } from '../../engine/transport.ts';
import { reread } from '../../engine/reread.ts';
import { useReturn } from '../../shell/useScreenReturn.ts';

const STATUS_KEY = ['board.status', {}] as const;
const MISSED = new Set(['board.status', 'board.get', 'board.drafts.get', 'board.notes']);

/**
 * Đọc lại mọi thứ dựng từ bảng; vắng `projectId` = mọi project. Có `cardId` thì bình luận và lịch sử chỉ đọc lại của thẻ đó. Nút của lệnh
 * vừa gửi khoá tới khi xong, nên góp ý trên PR đọc lại mà không chờ.
 */
export const refreshBoard = (qc: QueryClient, projectId?: string, cardId: string | null = null) => {
  void reread(qc, projectId === undefined ? ['pr.feedbackSummary'] : ['pr.feedbackSummary', { projectId }]);
  return Promise.all(
    ['board.get', 'board.card', 'board.acceptPreview'].map((name) => {
      const input = name === 'board.card' && cardId !== null ? { projectId, cardId } : { projectId };
      return reread(qc, projectId === undefined ? [name] : [name, input]);
    }),
  );
};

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
  const q = useQuery({
    queryKey: ['board.get', { projectId }],
    queryFn: async () => {
      const board = await engine.call('board.get', { projectId, opened: opened.current });
      opened.current = false;
      return board;
    },
    // Không dùng `whileOpen`: lần đọc mang cờ `opened`, bỏ dở giữa chừng thì engine đã nhận cờ rồi.
    refetchOnMount: 'always',
  });
  const { refetch } = q;
  useReturn(active, () => {
    opened.current = true;
    void refetch();
  });
  return q;
}

/**
 * Bảng chỉ dựng từ trạng thái nối và các thẻ máy này giữ: lý do chờ hay số tin chưa gửi đổi thì không đọc lại bảng. Một đợt tin có cả hai
 * loại thì đọc lại mọi bảng một lần. Kế hoạch và lần tạo thẻ không nằm trong bảng nên tin `plan`, `drafts` luôn được đọc, kể cả khi đi cùng đợt với tin mất kết nối.
 */
function listen(engine: EngineTransport, qc: QueryClient): () => void {
  let seen = '';
  const offPr = engine.subscribe('pr', (events) => {
    // Màn nhận việc cũng ghi commit cuối của PR (R23).
    for (const projectId of new Set(events.map((e) => e.projectId))) for (const name of ['pr.feedbackSummary', 'board.acceptPreview']) void reread(qc, [name, { projectId }]);
  });
  const offBoard = engine.subscribe('board', (events) => {
    for (const e of events) {
      if (e.type === 'notes') for (const name of ['board.notes', 'board.note.log']) void reread(qc, [name, { projectId: e.projectId }]);
      if (e.type === 'plan') void reread(qc, ['board.plan.get', { projectId: e.projectId }]);
      if (e.type === 'drafts') void reread(qc, ['board.drafts.get', { projectId: e.projectId, source: e.source }]);
    }
    const last = events.findLast((e) => e.type === 'status');
    if (last) {
      // Bỏ lần đọc đang chạy, để kết quả cũ không ghi đè trạng thái vừa nhận.
      void qc.cancelQueries({ queryKey: STATUS_KEY });
      qc.setQueryData(STATUS_KEY, last.status);
      const now = `${last.status.connection} ${last.status.held}`;
      const same = now === seen;
      seen = now;
      if (!same) return void refreshBoard(qc);
    }
    for (const e of events) if (e.type === 'changed') void refreshBoard(qc, e.projectId, e.cardId);
  });
  // Lúc không màn nào nghe thì tin đã trôi qua: bản đọc trước đó có thể cũ mà không ai biết.
  void reread(qc, { predicate: ({ queryKey, state }) => state.data !== undefined && MISSED.has(String(queryKey[0])) });
  return () => (offPr(), offBoard());
}

/** Các màn đang nghe, theo bộ nhớ đọc của cửa sổ: nhiều màn cùng mở thì vẫn chỉ nghe một lần. */
const listening = new WeakMap<QueryClient, { screens: number; stop: () => void }>();

/** Gọi một lần ở gốc màn. Nối, mất nối hay ghép project đều có thể đổi bảng nên đọc lại cả `board.get`. */
export function useBoardEvents(): void {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(() => {
    const shared = listening.get(qc) ?? { screens: 0, stop: listen(engine, qc) };
    shared.screens++;
    listening.set(qc, shared);
    return () => {
      if (--shared.screens > 0) return;
      shared.stop();
      listening.delete(qc);
    };
  }, [engine, qc]);
}

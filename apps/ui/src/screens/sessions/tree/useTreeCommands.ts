// Lệnh engine cho menu cây (F01 R8): đổi tên, ghim, lưu trữ, dừng, sao chép yêu cầu. Kết quả trạng thái về qua topic
// `sessions` (T-01-05), nên ở đây chỉ gọi lệnh + báo lỗi theo mã. Lưu trữ session đang chạy: huỷ rồi lưu trữ (AC-01-06).
import { TERMINAL_STATES, type ApiError, type SessionNode } from '@aidev/contracts';
import { useCallback, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

export interface TreeCommands {
  rename(node: SessionNode, title: string): Promise<void>;
  setPinned(node: SessionNode, pinned: boolean): Promise<void>;
  /** Huỷ trước nếu session chưa kết thúc, rồi lưu trữ. */
  archive(node: SessionNode): Promise<void>;
  stop(node: SessionNode): Promise<void>;
  copyRequest(node: SessionNode): Promise<void>;
  error: ApiError | null;
  clearError(): void;
}

export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export function useTreeCommands(clipboard: ClipboardLike | undefined = globalThis.navigator?.clipboard): TreeCommands {
  const engine = useEngine();
  const [error, setError] = useState<ApiError | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(toApiError(err));
    }
  }, []);

  return {
    error,
    clearError: () => setError(null),
    rename: (node, title) => run(() => engine.call('session.rename', { sessionId: node.id, title })),
    setPinned: (node, pinned) => run(() => engine.call('session.pin', { sessionId: node.id, pinned })),
    archive: (node) =>
      run(async () => {
        if (!TERMINAL_STATES.includes(node.state)) await engine.call('session.cancel', { sessionId: node.id });
        await engine.call('session.archive', { sessionId: node.id, archived: true });
      }),
    stop: (node) => run(() => engine.call('session.cancel', { sessionId: node.id })),
    copyRequest: (node) =>
      run(async () => {
        // Cây không mang yêu cầu (F01 §6): đọc từ `session.get`.
        const s = await engine.call('session.get', { sessionId: node.id });
        await clipboard?.writeText(s.request ?? s.title);
      }),
  };
}

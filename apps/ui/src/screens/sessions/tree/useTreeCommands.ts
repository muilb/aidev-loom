// Lệnh engine cho menu cây (F01 R8): đổi tên, ghim, lưu trữ, huỷ (`session.cancel`), sao chép yêu cầu / tên branch, mở PR. Kết quả trạng thái về qua topic
// `sessions` (T-01-05), nên ở đây chỉ gọi lệnh + báo lỗi theo mã. Lưu trữ session đang chạy: UI hỏi xác nhận rồi gọi một lệnh `session.archive` — engine tự huỷ
// trước rồi lưu trữ (AC-01-06, T-01-01), không có trạng thái nửa vời khi một trong hai lệnh lỗi.
import { ApiFailure, apiError, type ApiError, type SessionNode } from '@aidev/contracts';
import { useCallback, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type AidevBridge } from '../../../engine/transport.ts';

export interface TreeCommands {
  rename(node: SessionNode, title: string): Promise<void>;
  setPinned(node: SessionNode, pinned: boolean): Promise<void>;
  /** Lưu trữ (engine huỷ trước nếu session chưa kết thúc). */
  archive(node: SessionNode): Promise<void>;
  stop(node: SessionNode): Promise<void>;
  copyRequest(node: SessionNode): Promise<void>;
  /** Mở `prUrl` bằng trình duyệt mặc định (bridge desktop; main chỉ nhận `https://`). */
  openPr(node: SessionNode): Promise<void>;
  copyBranch(node: SessionNode): Promise<void>;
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
    archive: (node) => run(() => engine.call('session.archive', { sessionId: node.id, archived: true })),
    stop: (node) => run(() => engine.call('session.cancel', { sessionId: node.id })),
    copyRequest: (node) =>
      run(async () => {
        // Cây không mang yêu cầu (F01 §6): đọc từ `session.get`.
        const s = await engine.call('session.get', { sessionId: node.id });
        await clipboard?.writeText(s.request ?? s.title);
      }),
    openPr: (node) =>
      run(async () => {
        if (!node.prUrl) return;
        const shell = (globalThis as { aidev?: Partial<Pick<AidevBridge, 'shell'>> }).aidev?.shell;
        if (!shell) throw new ApiFailure(apiError('unsupported', 'Không có bridge desktop', { reason: 'no_shell' }));
        // Lỗi về dạng dữ liệu, không ném (transport.ts): bỏ qua `ok: false` là bấm mà không có gì xảy ra.
        const res = await shell.openExternal(node.prUrl);
        if (!res.ok) throw new ApiFailure(res.error);
      }),
    copyBranch: (node) =>
      run(async () => {
        if (node.branch) await clipboard?.writeText(node.branch);
      }),
  };
}

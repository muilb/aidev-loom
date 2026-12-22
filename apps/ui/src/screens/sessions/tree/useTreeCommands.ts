// Lệnh engine cho menu cây (F01 R8): đổi tên, ghim, lưu trữ, huỷ (`session.cancel`), chạy lại, sao chép yêu cầu / tên branch, mở PR, mở thư mục
// worktree. Kết quả trạng thái về qua topic
// `sessions` (T-01-05), nên ở đây chỉ gọi lệnh + báo lỗi theo mã. Lưu trữ session đang chạy: UI hỏi xác nhận rồi gọi một lệnh `session.archive` — engine tự huỷ
// trước rồi lưu trữ (AC-01-06, T-01-01), không có trạng thái nửa vời khi một trong hai lệnh lỗi.
import { ApiFailure, apiError, type ApiError, type SessionNode } from '@aidev/contracts';
import { useCallback, useState } from 'react';
import { rerunOptions, type OpenNewSessionOptions } from '../../../dialogs/new-session/index.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type AidevBridge } from '../../../engine/transport.ts';

export interface TreeCommands {
  rename(node: SessionNode, title: string): Promise<void>;
  setPinned(node: SessionNode, pinned: boolean): Promise<void>;
  /** Lưu trữ (engine huỷ trước nếu session chưa kết thúc). */
  archive(node: SessionNode): Promise<void>;
  stop(node: SessionNode): Promise<void>;
  copyRequest(node: SessionNode): Promise<void>;
  /** "Chạy lại" (Q6): đọc `session.get` rồi mở hộp thoại Session mới điền sẵn; không gọi lệnh nào khác của engine. */
  rerun(node: SessionNode, open: (opts: OpenNewSessionOptions) => void): Promise<void>;
  /** Mở thư mục worktree (bridge desktop; main tự lấy đường dẫn, worktree đã dọn → lỗi có `reason`). */
  openFolder(node: SessionNode): Promise<void>;
  /** Mở `prUrl` bằng trình duyệt mặc định (bridge desktop; main chỉ nhận `https://`). */
  openPr(node: SessionNode): Promise<void>;
  copyBranch(node: SessionNode): Promise<void>;
  error: ApiError | null;
  clearError(): void;
}

export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

type ShellBridge = Pick<AidevBridge, 'shell'>['shell'];

/** Gọi bridge desktop; bridge trả lỗi dạng dữ liệu, không ném (transport.ts): bỏ qua `ok: false` là bấm mà không có gì xảy ra. */
async function viaShell(fn: (shell: ShellBridge) => ReturnType<ShellBridge['openExternal']>): Promise<void> {
  const shell = (globalThis as { aidev?: Partial<Pick<AidevBridge, 'shell'>> }).aidev?.shell;
  if (!shell) throw new ApiFailure(apiError('unsupported', 'Không có bridge desktop', { reason: 'no_shell' }));
  const res = await fn(shell);
  if (!res.ok) throw new ApiFailure(res.error);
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
    rerun: (node, open) =>
      run(async () => {
        open(rerunOptions(await engine.call('session.get', { sessionId: node.id })));
      }),
    openPr: (node) =>
      run(async () => {
        const url = node.prUrl;
        if (url) await viaShell((s) => s.openExternal(url));
      }),
    openFolder: (node) => run(() => viaShell((s) => s.openSessionFolder(node.id))),
    copyBranch: (node) =>
      run(async () => {
        if (node.branch) await clipboard?.writeText(node.branch);
      }),
  };
}

// Gọi `window.aidev.shell` (T-01-12): mở link, mở thư mục worktree. Bridge trả lỗi dạng dữ liệu, không ném (transport.ts); bỏ qua
// `ok: false` là bấm mà không có gì xảy ra, nên đổi thành lỗi ném ở đây.
import { ApiFailure, apiError } from '@aidev/contracts';
import type { AidevBridge } from './transport.ts';

type ShellBridge = AidevBridge['shell'];

/** `undefined` = không chạy trong ứng dụng desktop. */
export const shellBridge = (): ShellBridge | undefined => (globalThis as { aidev?: Partial<Pick<AidevBridge, 'shell'>> }).aidev?.shell;

export async function viaShell(fn: (shell: ShellBridge) => ReturnType<ShellBridge['openExternal']>): Promise<void> {
  const shell = shellBridge();
  if (!shell) throw new ApiFailure(apiError('unsupported', 'Không có bridge desktop', { reason: 'no_shell' }));
  const res = await fn(shell);
  if (!res.ok) throw new ApiFailure(res.error);
}

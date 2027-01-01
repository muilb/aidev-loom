// Một lượt AI không thuộc session nào: thử model (F12 R6) và "Nhờ AI gom nhóm" (F15 R38). Không lưu phiên, có hạn giờ; Codex vẫn ghi file
// phiên thì xoá đúng file đó khi xong (F06 R17). Không ghi bảng nào: nơi gọi tự ghi token.
import { type AgentErrorCode, type AgentEvent, type AgentProvider, type AgentRunInput, turnUsage, type Usage4 } from '@aidev/contracts';

export interface OneTurnOptions {
  timeoutMs: number;
  now(): number;
  onError(err: unknown): void;
  /** Ngắt sớm. */
  signal?: AbortSignal | undefined;
  /** Mọi event của lượt, theo thứ tự provider phát. */
  onEvent?: ((e: AgentEvent) => void) | undefined;
}
/** `spent`: provider có báo token, kể cả khi lượt lỗi. */
export type OneTurn = { latencyMs: number; usage: Usage4; spent: boolean } & (
  | { ok: true; structured?: unknown }
  | { ok: false; code: AgentErrorCode; message: string }
);

/** Xoá file phiên của lượt. Provider báo xoá hỏng bằng số đếm, không ném lỗi; không có file nào (Claude không lưu phiên) thì không phải lỗi. */
async function dropSession(p: AgentProvider, id: string): Promise<void> {
  if (!p.sessionFilesSize || !p.deleteSessionFiles || (await p.sessionFilesSize([id])).bytes === 0) return;
  if ((await p.deleteSessionFiles([id])).deleted === 0) throw new Error(`provider ${p.manifest.id} không xoá được file phiên của một lượt không có session`);
}

export async function oneTurn(provider: AgentProvider, input: Omit<AgentRunInput, 'signal' | 'persistSession'>, { timeoutMs, now, onError, signal, onEvent }: OneTurnOptions): Promise<OneTurn> {
  const late = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([signal, late]) : late;
  const started = now();
  const usage: AgentEvent[] = [];
  let opened: string | undefined;
  const end = () => ({ latencyMs: Math.max(0, now() - started), usage: turnUsage(usage).total, spent: usage.length > 0 });
  // Provider nhận tín hiệu dừng thì chỉ biết là bị ngắt, không biết vì hết giờ.
  const failed = (code: AgentErrorCode, message: string): OneTurn => ({ ...end(), ok: false, code: signal?.aborted ? 'aborted' : late.aborted ? 'timeout' : code, message });
  try {
    for await (const e of provider.run({ ...input, persistSession: false, signal: stop })) {
      onEvent?.(e);
      if (e.type === 'provider_session' || e.type === 'done') opened = e.sdkSessionId;
      if (e.type === 'usage') usage.push(e);
      if (e.type === 'error') return failed(e.code, e.message);
      if (e.type === 'done') return { ...end(), ok: true, ...(e.structured === undefined ? {} : { structured: e.structured }) };
    }
    return failed('internal', 'provider kết thúc lượt mà không có done / error');
  } catch (err) {
    return failed('internal', err instanceof Error ? err.message : String(err));
  } finally {
    // Không chờ: lệnh xoá của Codex có thể chạy lâu, kết quả thì đã có.
    if (opened) void dropSession(provider, opened).catch(onError);
  }
}

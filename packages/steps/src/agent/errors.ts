// Lỗi của lượt agent (F06 R5, 02 §5): `transient` thử lại tối đa 2 lần (chờ 10 s, 30 s); `rate_limited` không fail —
// chờ `retryAfterMs` (không có thì 30 s → 60 s → 120 s…), tổng tối đa 10 phút rồi coi như `quota`; mã khác trả về
// nguyên để step `failed`. Mỗi lần chạy lại là một lượt riêng (một bản ghi `agent_turns`). Thời gian chờ nằm ngoài
// lượt nên không tính vào `budget.minutes` / `limits.timeoutMin`. Hết hạn mức, model không dùng được → dự phòng (R5b).
// Lượt có `outputSchema` mà đứt stream: chỉ thử lại một lần (F07 R3).
import type { CutOff } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';
import { unfinishedBlock } from './handoff.ts';

export const TRANSIENT_BACKOFF_MS = [10_000, 30_000] as const;
export const RATE_LIMIT_FIRST_MS = 30_000;
export const RATE_LIMIT_CAP_MS = 10 * 60_000;

/** Schema không thoả được cũng hiện ra như đứt stream (ADR-003), nên lượt có schema chỉ thử lại một lần. */
const STREAM_LOST = /\bstream disconnected\b|\breconnecting\b/i;

type Failed = Extract<AgentTurnResult, { ok: false }>;
type Ctx = Pick<StepContext, 'agents' | 'signal' | 'sleep'>;

/** Lượt không có kết quả vì lý do bên ngoài (F07 R3b): hết giờ, mất mạng (đã thử lại), tiến trình AI chết khi lượt đã bắt đầu. */
export const cutOffOf = (res: Failed): CutOff | undefined => (res.code === 'timeout' ? 'timeout' : res.code === 'transient' ? 'network' : res.died ? 'died' : undefined);

interface RetryState {
  /** Đã thử lại vì đứt stream trong lượt có schema. */
  lost: boolean;
  transient: number;
  rateWaited: number;
  rateBackoff: number;
}

/** Thời gian chờ trước lần chạy lại, hoặc `null` = không chạy lại (trả kết quả `res` — có thể đã đổi thành `quota`). */
function nextWait(res: Failed, st: RetryState, withSchema: boolean): { waitMs: number } | { final: Failed } {
  if (res.code === 'transient') {
    if (withSchema && STREAM_LOST.test(res.message)) {
      if (st.lost) return { final: res };
      st.lost = true;
    }
    const ms = TRANSIENT_BACKOFF_MS[st.transient];
    if (ms === undefined) return { final: res };
    st.transient++;
    return { waitMs: ms };
  }
  if (res.code !== 'rate_limited') return { final: res };
  const remaining = RATE_LIMIT_CAP_MS - st.rateWaited;
  let ms = res.retryAfterMs;
  if (ms === undefined) {
    ms = Math.min(st.rateBackoff, remaining);
    st.rateBackoff *= 2;
  }
  if (remaining <= 0 || ms > remaining) {
    return { final: { ...res, code: 'quota', message: `${res.message} — đã chờ giới hạn tốc độ quá 10 phút` } };
  }
  st.rateWaited += ms;
  return { waitMs: ms };
}

const newState = (transient: number): RetryState => ({ lost: false, transient, rateWaited: 0, rateBackoff: RATE_LIMIT_FIRST_MS });

/** File lượt này đã đổi trong worktree; vắng = bước không ghi file. */
export type LeftFiles = () => Promise<readonly string[]>;

/**
 * Yêu cầu cho agent dự phòng (F06 R5b), null = không chuyển; `no_image` = chỉ còn model không nhận ảnh của lượt (F18 R11). Chat không tự chuyển: người dùng đổi agent rồi tiếp tục (F04 R9b). Agent mới
 * mở phiên mới nên cần đủ đề bài (`freshPrompt`), kèm danh sách file agent trước đã đổi. Khối đó đứng SAU đề bài: slash command phải
 * đứng đầu message.
 */
async function fallbackRequest(ctx: Ctx, req: AgentTurnRequest, res: Failed, left: LeftFiles | undefined): Promise<AgentTurnRequest | 'no_image' | null> {
  if (req.continueSession || (res.code !== 'quota' && res.code !== 'model_unavailable')) return null;
  const to = await ctx.agents.fallback?.(req.role, res.code, !!req.attachments?.length);
  if (!to || to === 'no_image') return to ?? null;
  const files = (await left?.()) ?? [];
  const { resumeSessionId: _old, freshPrompt, userText: _shown, notes: _said, handoff: _noted, ...rest } = req;
  const prompt = freshPrompt ?? req.prompt;
  return { ...rest, prompt: files.length ? `${prompt}\n\n${unfinishedBlock(files)}` : prompt };
}

/**
 * Chạy một lượt agent kèm thử lại theo F06 R5 và dự phòng (R5b). Tin người dùng, lời báo và event bàn giao (R15) chỉ ghi ở lần chạy đầu.
 * `once`: lỗi thoáng qua chỉ thử lại một lần (F07 R3), chờ khoảng dài.
 */
export async function runTurnWithRetry(ctx: Ctx, req: AgentTurnRequest, left?: LeftFiles, once = false): Promise<AgentTurnResult> {
  const used = once ? TRANSIENT_BACKOFF_MS.length - 1 : 0;
  let st = newState(used);
  let attemptReq = req;
  for (;;) {
    const res = await ctx.agents.run(attemptReq);
    if (res.ok || ctx.signal.aborted) return res;
    const next = nextWait(res, st, attemptReq.outputSchema !== undefined);
    if ('final' in next) {
      const other = await fallbackRequest(ctx, attemptReq, next.final, left);
      if (!other || ctx.signal.aborted) return next.final;
      if (other === 'no_image') return { ...next.final, message: `${next.final.message} — các model dự phòng còn lại không nhận ảnh` };
      attemptReq = other;
      st = newState(used);
      continue;
    }
    if (res.code === 'rate_limited' && res.agent) ctx.agents.noteRateLimited(res.agent, next.waitMs);
    await ctx.sleep(next.waitMs, ctx.signal);
    if (ctx.signal.aborted) return res;
    const { userText: _shown, notes: _said, handoff: _noted, ...rest } = attemptReq;
    attemptReq = rest;
  }
}

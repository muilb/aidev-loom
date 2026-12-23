// Lỗi của lượt agent (F06 R5, 02 §5): `transient` thử lại tối đa 2 lần (chờ 10 s, 30 s); `rate_limited` không fail —
// chờ `retryAfterMs` (không có thì 30 s → 60 s → 120 s…), tổng tối đa 10 phút rồi coi như `quota`; mã khác trả về
// nguyên để step `failed`. Mỗi lần chạy lại là một lượt riêng (một bản ghi `agent_turns`). Thời gian chờ nằm ngoài
// lượt nên không tính vào `budget.minutes` / `limits.timeoutMin`.
import type { AgentTurnRequest, AgentTurnResult, StepContext } from '@aidev/kernel';

export const TRANSIENT_BACKOFF_MS = [10_000, 30_000] as const;
export const RATE_LIMIT_FIRST_MS = 30_000;
export const RATE_LIMIT_CAP_MS = 10 * 60_000;

type Failed = Extract<AgentTurnResult, { ok: false }>;
type Ctx = Pick<StepContext, 'agents' | 'signal' | 'sleep'>;

interface RetryState {
  transient: number;
  rateWaited: number;
  rateBackoff: number;
}

/** Thời gian chờ trước lần chạy lại, hoặc `null` = không chạy lại (trả kết quả `res` — có thể đã đổi thành `quota`). */
function nextWait(res: Failed, st: RetryState): { waitMs: number } | { final: Failed } {
  if (res.code === 'transient') {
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

/** Chạy một lượt agent kèm thử lại theo F06 R5. Tin người dùng và event bàn giao (R15) chỉ ghi ở lần chạy đầu. */
export async function runTurnWithRetry(ctx: Ctx, req: AgentTurnRequest): Promise<AgentTurnResult> {
  const st: RetryState = { transient: 0, rateWaited: 0, rateBackoff: RATE_LIMIT_FIRST_MS };
  let attemptReq = req;
  for (;;) {
    const res = await ctx.agents.run(attemptReq);
    if (res.ok || ctx.signal.aborted) return res;
    const next = nextWait(res, st);
    if ('final' in next) return next.final;
    if (res.code === 'rate_limited' && res.agent) ctx.agents.noteRateLimited(res.agent, next.waitMs);
    await ctx.sleep(next.waitMs, ctx.signal);
    if (ctx.signal.aborted) return res;
    const { userText: _shown, handoff: _noted, ...rest } = attemptReq;
    attemptReq = rest;
  }
}

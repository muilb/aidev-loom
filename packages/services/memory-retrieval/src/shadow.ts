// Chế độ shadow (F15 R29; T-15-11): chạy các chiến lược `shadow` trên cùng ngữ cảnh và cùng index với chiến lược `active`,
// chỉ để ghi `memory_usage` `mode: shadow` (so sánh, eval). Không đóng khối, không chèn vào prompt, không gọi Jev (chiến lược
// nhận `ctx` không có decider), không tốn token API. Tổng thời gian shadow của một bước > 200 ms → bỏ phần còn lại.
// `MemoryService.select` (T-15-10) gọi `runShadow` sau khi đã có khối của chiến lược `active`, và ghi các dòng trả về.
import type { IndexSet, MemoryStrategyId, MemoryUsageRecord, RetrievalContext, RetrievalStrategy, Selection, SelectionLevel, UnitLookup } from '@aidev/contracts';

/** Trần tổng thời gian shadow của một bước (R29, AC-15-10). */
export const SHADOW_BUDGET_MS = 200;

export interface ShadowRun {
  strategy: MemoryStrategyId;
  selection: Selection;
  ms: number;
}

/**
 * Chiến lược bị bỏ (`shadow_skipped`): `time` = chạy xong nhưng tổng đã quá trần (kết quả bỏ), hoặc chưa chạy vì đã hết trần;
 * `error` = ném lỗi (lỗi của shadow không làm hỏng bước, R29).
 */
export interface ShadowSkip {
  strategy: MemoryStrategyId;
  reason: 'time' | 'error';
}

export interface ShadowResult {
  runs: ShadowRun[];
  skipped: ShadowSkip[];
  ms: number;
}

/**
 * Chạy lần lượt các chiến lược shadow, theo thứ tự cấu hình. Chiến lược chạy đồng bộ nên không ngắt giữa chừng được: chiến
 * lược làm tổng vượt trần bị bỏ kết quả, các chiến lược sau không chạy. `now` tính bằng mili giây (test truyền đồng hồ giả).
 */
export function runShadow(
  strategies: readonly RetrievalStrategy[],
  ctx: RetrievalContext,
  indexes: IndexSet,
  budgetTokens: number,
  now: () => number = () => performance.now(),
): ShadowResult {
  const start = now();
  const runs: ShadowRun[] = [];
  const skipped: ShadowSkip[] = [];
  let over = false;
  for (const s of strategies) {
    if (over) {
      skipped.push({ strategy: s.id, reason: 'time' });
      continue;
    }
    const t0 = now();
    let selection: Selection | null = null;
    try {
      selection = s.retrieve(ctx, indexes, budgetTokens);
    } catch {
      skipped.push({ strategy: s.id, reason: 'error' });
    }
    const t1 = now();
    over = t1 - start > SHADOW_BUDGET_MS;
    if (selection === null) continue;
    if (over) skipped.push({ strategy: s.id, reason: 'time' });
    else runs.push({ strategy: s.id, selection, ms: t1 - t0 });
  }
  return { runs, skipped, ms: now() - start };
}

/** Token ước lượng của một unit ở một cấp chèn, cùng bộ đếm với `Packer` (R11); shadow chỉ ước lượng, không gọi API. */
export type TokenEstimate = (unitId: string, level: SelectionLevel) => number;

/**
 * Dòng `memory_usage` (R31) của một lần chạy shadow: mỗi unit được chọn một dòng `kind: injected`, `mode: shadow`. Unit không
 * còn trong index (không tra được) thì bỏ, vì không biết `scope` / `tier`.
 */
export function shadowUsage(run: ShadowRun, units: UnitLookup, tokens: TokenEstimate): MemoryUsageRecord[] {
  const out: MemoryUsageRecord[] = [];
  for (const it of run.selection.items) {
    const u = units(it.unitId);
    if (!u) continue;
    out.push({
      kind: 'injected',
      unitId: it.unitId,
      scope: u.scope,
      tier: u.tier,
      tokensEst: Math.max(0, Math.round(tokens(it.unitId, it.level))),
      decisionId: null,
      strategy: run.strategy,
      mode: 'shadow',
      level: it.level,
      score: it.score,
      signals: it.signals,
      reason: it.reason,
      bytesRead: null,
    });
  }
  return out;
}

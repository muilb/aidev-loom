// Bảng điểm quyết định built-in (F14 §4.4, R15, R22; ADR-010): ngưỡng + chế độ là hằng số trong code, đổi bằng ADR
// kèm báo cáo eval (R20). Phase 2 chỉ có nơi gọi `approval.scope_drift` (T-14-10); các điểm khác chưa có nơi gọi.
import type { BuiltinDecisionPoint, QuestionType } from '@aidev/contracts';

export type PointMode = 'active' | 'shadow';

export interface BuiltinPointSpec {
  phase: 2 | 3;
  type: QuestionType;
  /** null = chưa đặt (điểm `memory.*`, chưa có dataset): không bao giờ tự quyết, luôn theo hướng an toàn. */
  threshold: number | null;
  mode: PointMode;
  /** Hướng an toàn khi không chắc (R15): nhãn dùng làm kết quả, null = không có kết quả (không hiện / không gợi ý). */
  safeLabel: string | null;
  /** Thuộc ngân sách con `memoryCalls` (R19). */
  memory: boolean;
  /** Câu hỏi so hai đối tượng cùng vai trò → thứ tự chuẩn (E7). */
  pair: boolean;
  /** Chờ provider tối đa bấy nhiêu ms rồi coi như `timeout`: nơi gọi không được chờ lâu (F09 R10). Vắng → theo provider. */
  maxWaitMs?: number;
  /** Trần số lần hỏi theo phạm vi (F15 R28, R42). */
  maxCalls?: { per: 'step' | 'session'; n: number };
}

const memory = (type: QuestionType, safeLabel: string | null, maxCalls?: BuiltinPointSpec['maxCalls']): BuiltinPointSpec => ({
  phase: 3, type, threshold: null, mode: 'shadow', safeLabel, memory: true, pair: false, ...(maxCalls ? { maxCalls } : {}),
});

export const BUILTIN_POINTS: Readonly<Record<BuiltinDecisionPoint, BuiltinPointSpec>> = {
  'approval.scope_drift': { phase: 2, type: 'noul', threshold: 0.7, mode: 'active', safeLabel: null, memory: false, pair: false, maxWaitMs: 5000 },
  'review.finding_resolved': { phase: 3, type: 'noul', threshold: 0.9, mode: 'shadow', safeLabel: 'no', memory: false, pair: false },
  'review.same_finding': { phase: 3, type: 'noul', threshold: 0.85, mode: 'shadow', safeLabel: 'no', memory: false, pair: true },
  'workflow.route': { phase: 3, type: 'choice', threshold: 0.8, mode: 'active', safeLabel: null, memory: false, pair: false },
  'memory.relevant': memory('noul', null, { per: 'step', n: 3 }),
  'memory.worth_keeping': memory('noul', 'no'),
  'memory.same': memory('choice', 'new'),
  'memory.conflicts': memory('noul', 'no'),
  'memory.still_valid': memory('noul', 'no', { per: 'session', n: 3 }),
};

/** Dải hiển thị của `approval.scope_drift` (R13): p ≥ 0.7 → `drift`, p ≤ 0.3 → `in_scope`, ở giữa → không có gì. */
export const SCOPE_DRIFT_BANDS = { drift: 0.7, inScope: 0.3 } as const;

export function builtinPoint(point: string): BuiltinPointSpec | undefined {
  return Object.hasOwn(BUILTIN_POINTS, point) ? BUILTIN_POINTS[point as BuiltinDecisionPoint] : undefined;
}

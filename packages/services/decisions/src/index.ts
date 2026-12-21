// @aidev/service-decisions — Decider (F14): dựng state, bảng điểm built-in, điều phối 02 §5b.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 900 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
import type { KernelRouter } from '@aidev/kernel';

export { buildState, charsPerToken, estimateTokens, sha256Hex, CHARS_PER_TOKEN, STATE_TOKEN_LIMIT, TRUNCATED_MARK, type BuiltState } from './state.ts';
export { canonicalJson, canonicalPairParts, prepareQuestion, seededShuffle, type PrepareOptions, type PreparedQuestion } from './question.ts';
export { BUILTIN_POINTS, SCOPE_DRIFT_BANDS, builtinPoint, type BuiltinPointSpec, type PointMode } from './points.ts';
export {
  createDecisionGateway, type DecisionMemoKey, type DecisionPorts, type DecisionProjectAt, type DecisionSettings, type MemoHit,
} from './gateway.ts';
export { type EscalatedDecision, humanRecorder, type HumanRecorderPorts } from './human.ts';

/** Đăng ký handler của `service-decisions` lên router. Chưa có handler nào (khung rỗng, T-06-44). */
export function registerDecisionsHandlers(_router: KernelRouter): void {
  // Chưa có handler: `decisions.list`, `decisions.status`, `decision.test` do task F14 thêm.
}

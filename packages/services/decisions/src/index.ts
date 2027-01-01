// @aidev/service-decisions — Decider (F14): dựng state, bảng điểm built-in, điều phối 02 §5b.
// Khung do T-06-44 tạo (ADR-014 §2, §4: trần `size-check` 900 dòng, mức rủi ro 2). Task sau chỉ thêm code vào package này,
// không tạo lại khung; `engine-host` chỉ đăng ký handler khi task của feature chủ cần.
export { buildState, estimateTokens, sha256Hex, CHARS_PER_TOKEN, STATE_TOKEN_LIMIT, TRUNCATED_MARK, type BuiltState } from './state.ts';
export { canonicalJson, canonicalPairParts, labelsOf, prepareQuestion, providerQuestion, seededShuffle, type PrepareOptions, type PreparedQuestion } from './question.ts';
export { BUILTIN_POINTS, EVAL_POINTS, SCOPE_DRIFT_BANDS, builtinPoint, type BuiltinPointSpec, type EvalPointSpec, type PointMode } from './points.ts';
export {
  checkedAnswer, createDecisionGateway, type DecisionMemoKey, type DecisionPorts, type DecisionProjectAt, type DecisionSettings, decisionsOn, type MemoHit, probabilitiesOf, recordError,
} from './gateway.ts';
export { type EscalatedDecision, humanRecorder, type HumanRecorderPorts } from './human.ts';
export { type DecisionsApiPorts, type DecisionStateAt, registerDecisionsHandlers } from './handlers.ts';
export { EVAL_THRESHOLDS, type EvalExample, type EvalOptions, type EvalReport, type EvalThresholdRow, runDecisionEval } from './eval.ts';

// Contract decision provider + hàm thuần resolveDecision — 02 §5b, F14 R4/R5/R8, INV-15.
// Không gọi mạng ở đây: chỉ type + hàm thuần dùng chung cho kernel (Decider), provider và UI.
import type { AbortSignalLike, AuthStatus } from './common.ts';

export type QuestionType = 'noul' | 'choice' | 'score';

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: { true: string; false: string };
}
/** 1–255 phương án; giá trị là mô tả (null = không mô tả). */
export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string | null>;
}
/** 2–10 mức, thấp → cao; vị trí = giá trị. */
export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  criteria: string[];
}
export type Question = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export interface DecisionRequest {
  model: string;
  state: string | object;
  questions: Record<string, Question>;
}

export interface NoulAnswer {
  type: 'noul';
  /** P(đúng); không có confidence. */
  p: number;
}
export interface ChoiceAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}
export interface ScoreAnswer {
  type: 'score';
  /** Trung bình có trọng số theo xác suất, có thể lẻ (vd. 1.99). */
  score: number;
  /** Khoá là chỉ số mức dạng chuỗi ("0", "1", …). */
  probabilities: Record<string, number>;
  confidence: number;
}
export type Answer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export interface DecisionUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface DecisionResponse {
  /** Bản thực tế (vd. `jev-1.14.0`), có thể khác alias đã gửi. */
  model: string;
  answers: Record<string, Answer>;
  usage: DecisionUsage;
  latencyMs: number;
}

export interface DecisionManifest {
  id: string;
  displayName: string;
  questionTypes: QuestionType[];
  limits: { maxOptions: number; maxLevels: number; maxStateChars: number };
  auth: { envKeys: string[] };
  endpoints: string[];
}


export interface DecisionProvider {
  manifest: DecisionManifest;
  /** Không tốn token (Jev: GET /v1/models). */
  status(): Promise<AuthStatus>;
  ask(req: DecisionRequest, signal: AbortSignalLike): Promise<DecisionResponse>;
}

export const DECISION_ERROR_CODES = ['auth', 'invalid', 'too_large', 'rate_limited', 'overloaded', 'timeout', 'transient', 'internal'] as const;
export type DecisionErrorCode = (typeof DECISION_ERROR_CODES)[number];

/** Lỗi của decision provider. `message` không bao giờ chứa khoá hay nội dung state. */
export class DecisionError extends Error {
  readonly code: DecisionErrorCode;
  readonly status: number | undefined;
  constructor(code: DecisionErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'DecisionError';
    this.code = code;
    this.status = status;
  }
  /** F14 R8, E4: `rate_limited` / `overloaded` / `transient` được thử lại — trong provider, không ở Decider. */
  get retryable(): boolean {
    return this.code === 'rate_limited' || this.code === 'overloaded' || this.code === 'transient';
  }
}

export function isDecisionError(e: unknown): e is DecisionError {
  return e instanceof DecisionError;
}

// ───────────────────────── resolveDecision (02 §5b bước 6, F14 R4) ─────────────────────────

export const DEFAULT_THRESHOLD = 0.8;
export const DEFAULT_MIN_CONFIDENCE = 0.5;
export const OTHER_LABEL = 'other';
/**
 * Làm tròn tới 0,01, nửa lên (F14 R4, E8) trước khi so ngưỡng: tránh lỗi số thực (`1 − 0.8` ≠ `0.2`,
 * `0.795 × 100` = 79.4999…). Bản ghi quyết định lưu giá trị gốc; chỉ phép so dùng giá trị đã làm tròn.
 */
export function round2(x: number): number {
  return Math.floor(Number((x * 100).toFixed(6)) + 0.5) / 100;
}

export interface DecisionRule {
  /** `choice` / `noul`; mặc định 0.8. */
  threshold?: number;
  /** `score`; mặc định 0.5. */
  minConfidence?: number;
  /** Tập nhãn đã khai báo của `choice` (gồm `other` nếu có). Có → nhãn ngoài tập là không chắc (INV-15). */
  labels?: readonly string[];
  /** Nhãn dự phòng; mặc định `other`. */
  otherLabel?: string;
}

export type UncertainReason = 'below_threshold' | 'other' | 'unknown_label' | 'malformed';

export type Resolution =
  | { outcome: 'accept'; label: string; probability: number }
  | { outcome: 'uncertain'; reason: UncertainReason; label?: string; probability?: number };

function isProb(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;
}

function resolveChoice(a: ChoiceAnswer, rule: DecisionRule, threshold: number): Resolution {
  const p = a.probabilities[a.choice];
  if (rule.labels && !rule.labels.includes(a.choice)) return { outcome: 'uncertain', reason: 'unknown_label' };
  if (!isProb(p)) return { outcome: 'uncertain', reason: 'malformed', label: a.choice };
  if (a.choice === (rule.otherLabel ?? OTHER_LABEL)) return { outcome: 'uncertain', reason: 'other', label: a.choice, probability: p };
  if (round2(p) < round2(threshold)) return { outcome: 'uncertain', reason: 'below_threshold', label: a.choice, probability: p };
  return { outcome: 'accept', label: a.choice, probability: p };
}

function resolveNoul(a: NoulAnswer, threshold: number): Resolution {
  if (!isProb(a.p)) return { outcome: 'uncertain', reason: 'malformed' };
  if (round2(a.p) >= round2(threshold)) return { outcome: 'accept', label: 'yes', probability: a.p };
  if (round2(a.p) <= round2(1 - threshold)) return { outcome: 'accept', label: 'no', probability: 1 - a.p };
  return { outcome: 'uncertain', reason: 'below_threshold', probability: a.p };
}

function resolveScore(a: ScoreAnswer, minConfidence: number): Resolution {
  if (!isProb(a.confidence) || !Number.isFinite(a.score)) return { outcome: 'uncertain', reason: 'malformed' };
  const label = String(Math.round(a.score));
  const p = a.probabilities[label];
  if (round2(a.confidence) < round2(minConfidence)) return { outcome: 'uncertain', reason: 'below_threshold', label, probability: p ?? 0 };
  return { outcome: 'accept', label, probability: p ?? a.confidence };
}

/**
 * Áp quy tắc chấp nhận (F14 R4):
 * - `choice`: `probabilities[choice] ≥ threshold` và `choice ≠ other` (và thuộc `labels` nếu có).
 * - `noul`: `yes` khi `p ≥ threshold`, `no` khi `p ≤ 1 − threshold`, còn lại không chắc.
 * - `score`: chấp nhận khi `confidence ≥ minConfidence`; nhãn = mức làm tròn.
 * Xác suất, `confidence` và ngưỡng làm tròn 0,01 trước khi so (`round2`); mức dưới của `noul` là `round2(1 − threshold)`.
 * `probability` trả về là giá trị gốc; của `no` là `1 − p` (xác suất của nhãn được chọn).
 */
export function resolveDecision(answer: Answer, rule: DecisionRule = {}): Resolution {
  const threshold = rule.threshold ?? DEFAULT_THRESHOLD;
  switch (answer.type) {
    case 'choice':
      return resolveChoice(answer, rule, threshold);
    case 'noul':
      return resolveNoul(answer, threshold);
    case 'score':
      return resolveScore(answer, rule.minConfidence ?? DEFAULT_MIN_CONFIDENCE);
    default:
      return { outcome: 'uncertain', reason: 'malformed' };
  }
}

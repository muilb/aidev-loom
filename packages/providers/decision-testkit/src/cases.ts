// Dữ liệu chung của bộ test contract decision provider (02 §17): request chuẩn, bảng mã lỗi, biên ngưỡng.
import type { Answer, DecisionErrorCode, DecisionRequest, DecisionRule, Resolution } from '@aidev/contracts';

/**
 * Request chuẩn — trùng đúng request đã ghi fixture thật `typesafe-mixed-200` (S10), nên provider HTTP
 * phát lại được bằng fixture. State là dữ liệu tổng hợp.
 */
export const CONTRACT_REQUEST: DecisionRequest = {
  model: 'jev-latest',
  state: {
    channel: 'email',
    customer_tier: 'pro',
    message: 'Ticket #4411: I was charged twice for my subscription this month and nobody answers my emails. Fix this today!',
  },
  questions: {
    is_urgent: { type: 'noul', instructions: 'Is this message urgent?', criteria: { true: 'Needs action today', false: 'Can wait' } },
    department: {
      type: 'choice',
      instructions: 'Which team should handle this ticket?',
      criteria: { billing: 'Payments, invoices, refunds', tech: 'Bugs and outages', sales: null, other: 'None of the above' },
    },
    frustration: { type: 'score', instructions: 'How frustrated is the customer?', criteria: ['calm', 'annoyed', 'angry'] },
  },
};

/**
 * Chuỗi có trong state của CONTRACT_REQUEST. `422` của Jev chép lại `input` (= request) vào body lỗi; harness phải dựng
 * body lỗi giống thật như vậy, và message lỗi không bao giờ được chứa chuỗi này (F14 R8, ADR-010).
 */
export const STATE_MARKER = 'Ticket #4411';

/** Tình huống HTTP trung lập — mỗi provider tự quy về cơ chế của mình (fixture, kịch bản…). */
export type HttpCase = 401 | 403 | 400 | 413 | 415 | 422 | 429 | 529 | 503 | 500 | 502 | 'max_tokens';

/** 02 §5b / F14 R8: HTTP → DecisionError.code. */
export const EXPECTED_CODE: Record<HttpCase, DecisionErrorCode> = {
  401: 'auth',
  403: 'auth',
  400: 'invalid',
  413: 'too_large',
  max_tokens: 'too_large',
  415: 'invalid',
  422: 'invalid',
  429: 'rate_limited',
  529: 'overloaded',
  503: 'overloaded',
  500: 'transient',
  502: 'transient',
};

export const HTTP_CASES = Object.keys(EXPECTED_CODE).map((k) => (k === 'max_tokens' ? k : Number(k))) as HttpCase[];

/** F14 R8, E4: `rate_limited`, `overloaded`, `transient` được thử lại trong provider (tối đa 2 lần). */
export function isRetryableCase(c: HttpCase): boolean {
  const code = EXPECTED_CODE[c];
  return code === 'rate_limited' || code === 'overloaded' || code === 'transient';
}

/** F14 R8, NFR-11: timeout tổng của một lần hỏi, GỒM thử lại. */
export const TOTAL_TIMEOUT_MS = 15_000;
/** F14 R8, E4: số lần thử lại tối đa. */
export const MAX_RETRIES = 2;
/** F14 R8, ADR-010: message lỗi giữ tối đa 200 ký tự (đã che secret). */
export const MAX_ERROR_MESSAGE = 200;

/**
 * `request-id` của lỗi (F14 R8). `DecisionError` ở contracts chưa có trường này — khai tạm ở đây (đọc thuộc tính
 * `requestId` nếu có), chờ PR contracts thêm `DecisionError.requestId`.
 */
export function errorRequestId(e: unknown): string | undefined {
  const id = typeof e === 'object' && e !== null ? (e as { requestId?: unknown }).requestId : undefined;
  return typeof id === 'string' ? id : undefined;
}

export interface ResolveCase {
  name: string;
  answer: Answer;
  rule: DecisionRule;
  expect: Pick<Resolution, 'outcome'> & { label?: string; reason?: string };
}

const choice = (label: string, p: number, labels = ['a', 'b', 'other']): Answer => ({
  type: 'choice',
  choice: label,
  confidence: p,
  probabilities: Object.fromEntries(labels.map((l) => [l, l === label ? p : (1 - p) / (labels.length - 1)])),
});

/** Biên ngưỡng của resolveDecision (F14 R4, AC-14-01..03, AC-14-12). */
export const RESOLVE_CASES: ResolveCase[] = [
  { name: 'AC-14-01 choice 0.86 ≥ 0.85 → nhận', answer: choice('a', 0.86), rule: { threshold: 0.85 }, expect: { outcome: 'accept', label: 'a' } },
  { name: 'AC-14-01 choice 0.84 < 0.85 → không chắc', answer: choice('a', 0.84), rule: { threshold: 0.85 }, expect: { outcome: 'uncertain', reason: 'below_threshold' } },
  { name: 'choice đúng bằng ngưỡng 0.8 → nhận', answer: choice('b', 0.8), rule: {}, expect: { outcome: 'accept', label: 'b' } },
  { name: 'AC-14-02 choice other 0.95 → không chắc', answer: choice('other', 0.95), rule: { threshold: 0.8 }, expect: { outcome: 'uncertain', reason: 'other' } },
  { name: 'otherLabel tuỳ chỉnh', answer: choice('none', 0.99, ['a', 'none']), rule: { otherLabel: 'none' }, expect: { outcome: 'uncertain', reason: 'other' } },
  { name: 'INV-15 nhãn ngoài tập khai báo → không chắc', answer: choice('rm-rf', 0.99, ['rm-rf', 'a']), rule: { labels: ['a', 'b', 'other'] }, expect: { outcome: 'uncertain', reason: 'unknown_label' } },
  { name: 'AC-14-03 noul 0.5 @0.8 → không chắc', answer: { type: 'noul', p: 0.5 }, rule: { threshold: 0.8 }, expect: { outcome: 'uncertain', reason: 'below_threshold' } },
  { name: 'AC-14-03 noul 0.15 @0.8 → no', answer: { type: 'noul', p: 0.15 }, rule: { threshold: 0.8 }, expect: { outcome: 'accept', label: 'no' } },
  { name: 'noul đúng 0.2 @0.8 → no (không lỗi dấu phẩy động 1−0.8)', answer: { type: 'noul', p: 0.2 }, rule: { threshold: 0.8 }, expect: { outcome: 'accept', label: 'no' } },
  { name: 'noul 0.21 @0.8 → không chắc', answer: { type: 'noul', p: 0.21 }, rule: { threshold: 0.8 }, expect: { outcome: 'uncertain', reason: 'below_threshold' } },
  { name: 'noul đúng 0.8 @0.8 → yes', answer: { type: 'noul', p: 0.8 }, rule: { threshold: 0.8 }, expect: { outcome: 'accept', label: 'yes' } },
  { name: 'noul 0.79 @0.8 → không chắc', answer: { type: 'noul', p: 0.79 }, rule: { threshold: 0.8 }, expect: { outcome: 'uncertain', reason: 'below_threshold' } },
  { name: 'R13 scope_drift 0.7 @0.7 → yes', answer: { type: 'noul', p: 0.7 }, rule: { threshold: 0.7 }, expect: { outcome: 'accept', label: 'yes' } },
  { name: 'R13 scope_drift 0.3 @0.7 → no', answer: { type: 'noul', p: 0.3 }, rule: { threshold: 0.7 }, expect: { outcome: 'accept', label: 'no' } },
  { name: 'AC-14-12 same_finding 0.7 @0.85 → không chắc (không gộp)', answer: { type: 'noul', p: 0.7 }, rule: { threshold: 0.85 }, expect: { outcome: 'uncertain', reason: 'below_threshold' } },
  { name: 'noul NaN → không chắc', answer: { type: 'noul', p: Number.NaN }, rule: {}, expect: { outcome: 'uncertain', reason: 'malformed' } },
  { name: 'noul > 1 → không chắc', answer: { type: 'noul', p: 1.2 }, rule: {}, expect: { outcome: 'uncertain', reason: 'malformed' } },
  {
    name: 'score confidence 0.5 = minConfidence → nhận, nhãn = mức làm tròn',
    answer: { type: 'score', score: 1.6, confidence: 0.5, probabilities: { '0': 0.1, '1': 0.2, '2': 0.7 } },
    rule: {},
    expect: { outcome: 'accept', label: '2' },
  },
  {
    name: 'score confidence 0.49 < 0.5 → không chắc',
    answer: { type: 'score', score: 1.6, confidence: 0.49, probabilities: { '0': 0.1, '1': 0.2, '2': 0.7 } },
    rule: {},
    expect: { outcome: 'uncertain', reason: 'below_threshold' },
  },
];

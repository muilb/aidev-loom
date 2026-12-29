// Decision provider giả (01 §3, 02 §17): xác suất theo kịch bản (từng lần gọi) hoặc theo câu hỏi / nhãn.
// Cùng hành vi contract với decision-jev: kiểm nhãn thuộc tập khai báo (INV-15), thử lại `rate_limited` /
// `overloaded` / `transient` tối đa 2 lần, timeout tổng gồm thử lại (mặc định 15 s), không có khoá → `auth`,
// lỗi giữ status + `request-id` + message ≤ 200 ký tự (F14 R8).
import { DecisionError } from '@aidev/contracts';
import type {
  AbortSignalLike,
  Answer,
  AuthStatus,
  DecisionErrorCode,
  DecisionManifest,
  DecisionProvider,
  DecisionRequest,
  DecisionResponse,
  Question,
} from '@aidev/contracts';

/** Đặc tả một answer: rút gọn theo loại câu hỏi, hoặc Answer đầy đủ. */
export type FakeAnswerSpec = { p: number } | { label: string; p: number } | { score: number; confidence: number } | Answer;

export type FakeStep =
  | { answers?: Record<string, FakeAnswerSpec>; delayMs?: number; model?: string; usage?: { inputTokens: number; outputTokens: number } }
  | { error: DecisionErrorCode; message?: string; status?: number; requestId?: string; delayMs?: number }
  | { hang: true };

export interface FakeDecisionOptions {
  /** Kịch bản theo thứ tự lần gọi (lần thử lại cũng tính là một lần). Hết kịch bản → dùng `byQuestion` / mặc định. */
  script?: FakeStep[];
  /** Answer cố định theo khoá câu hỏi. */
  byQuestion?: Record<string, FakeAnswerSpec>;
  /** Trạng thái khoá; `missing` → mọi `ask` lỗi `auth` không "gọi" (02 §5b, AC-14-04). */
  auth?: AuthStatus['state'];
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export const FAKE_MANIFEST: DecisionManifest = {
  id: 'fake',
  displayName: 'Quyết định giả',
  questionTypes: ['noul', 'choice', 'score'],
  limits: { maxOptions: 255, maxLevels: 10, maxStateChars: 400_000 },
  auth: { envKeys: [] },
  endpoints: [],
};

function synthesize(key: string, q: Question, spec: FakeAnswerSpec | undefined): Answer {
  if (spec && 'type' in spec) return spec;
  if (q.type === 'noul') return { type: 'noul', p: spec && 'p' in spec ? spec.p : 0.5 };
  if (q.type === 'choice') {
    const labels = Object.keys(q.criteria);
    const label = spec && 'label' in spec ? spec.label : (labels[0] ?? '');
    const p = spec && 'p' in spec ? spec.p : 1 / Math.max(labels.length, 1);
    const rest = labels.length > 1 ? (1 - p) / (labels.length - 1) : 0;
    const probabilities = Object.fromEntries(labels.map((l) => [l, l === label ? p : rest]));
    return { type: 'choice', choice: label, probabilities, confidence: p };
  }
  const n = q.criteria.length;
  if (n === 0) throw new DecisionError('invalid', `score ${key} không có mức`);
  const score = spec && 'score' in spec ? spec.score : (n - 1) / 2;
  const confidence = spec && 'confidence' in spec ? spec.confidence : 0.5;
  const probabilities = Object.fromEntries(q.criteria.map((_, i) => [String(i), i === Math.round(score) ? 1 : 0]));
  return { type: 'score', score, confidence, probabilities };
}

/** INV-15: nhãn / mức ngoài tập khai báo → lỗi, không bao giờ trả ra ngoài. */
function assertDeclared(key: string, q: Question, a: Answer): void {
  if (a.type !== q.type) throw new DecisionError('internal', `${key}: sai loại answer`);
  if (a.type === 'choice' && q.type === 'choice') {
    const labels = Object.keys(q.criteria);
    if (!labels.includes(a.choice) || Object.keys(a.probabilities).some((l) => !labels.includes(l))) {
      throw new DecisionError('internal', `${key}: nhãn ngoài tập khai báo`);
    }
  }
  if (a.type === 'score' && q.type === 'score' && (a.score < 0 || a.score > q.criteria.length - 1)) {
    throw new DecisionError('internal', `${key}: score ngoài thang`);
  }
}

function wait(ms: number, signal: AbortSignalLike, deadline: number): Promise<'ok' | 'timeout' | 'aborted'> {
  const until = Math.min(Date.now() + ms, deadline);
  return new Promise((resolve) => {
    const tick = (): void => {
      if (signal.aborted) return resolve('aborted');
      if (Date.now() >= until) return resolve(until === deadline && Date.now() >= deadline ? 'timeout' : 'ok');
      setTimeout(tick, Math.min(10, Math.max(1, until - Date.now())));
    };
    tick();
  });
}

/** F14 R8, ADR-010: message lỗi tối đa 200 ký tự. */
export const MAX_ERROR_MESSAGE = 200;

/**
 * Lỗi của provider giả: `DecisionError` + `requestId` (F14 R8). Contracts chưa có `DecisionError.requestId` — khai tạm
 * ở đây, cùng tên thuộc tính mà `errorRequestId` của decision-testkit đọc.
 */
export function fakeError(step: Extract<FakeStep, { error: DecisionErrorCode }>): DecisionError & { requestId?: string } {
  const raw = step.message ?? `fake: ${step.error}`;
  const message = raw.length > MAX_ERROR_MESSAGE ? `${raw.slice(0, MAX_ERROR_MESSAGE - 1)}…` : raw;
  const err: DecisionError & { requestId?: string } = new DecisionError(step.error, message, step.status);
  if (step.requestId !== undefined) err.requestId = step.requestId;
  return err;
}

export class FakeDecisionProvider implements DecisionProvider {
  readonly manifest = FAKE_MANIFEST;
  readonly requests: DecisionRequest[] = [];
  readonly #o: FakeDecisionOptions;
  #cursor = 0;

  constructor(opts: FakeDecisionOptions = {}) {
    this.#o = opts;
  }

  /** Số lần `ask` được gọi (AC-14-05: Decider không gọi lại provider — thử lại nằm trong provider). */
  get asks(): number {
    return this.requests.length;
  }

  /** Số lần "gọi ra ngoài" (gồm thử lại). */
  get calls(): number {
    return this.#cursor;
  }

  async status(): Promise<AuthStatus> {
    return { state: this.#o.auth ?? 'ok' };
  }

  async ask(req: DecisionRequest, signal: AbortSignalLike): Promise<DecisionResponse> {
    if (this.#o.auth && this.#o.auth !== 'ok') throw new DecisionError('auth', `fake: khoá ${this.#o.auth}`);
    const started = Date.now();
    const deadline = started + (this.#o.timeoutMs ?? 15_000);
    const maxRetries = this.#o.maxRetries ?? 2;
    this.requests.push(req);
    for (let attempt = 0; ; attempt++) {
      const step = this.#o.script?.[this.#cursor] ?? {};
      this.#cursor++;
      const delay = 'hang' in step ? Number.POSITIVE_INFINITY : (step.delayMs ?? 0);
      const w = await wait(delay, signal, deadline);
      if (w === 'aborted') throw signal.reason;
      if (w === 'timeout') throw new DecisionError('timeout', 'fake: hết thời gian');
      if ('error' in step) {
        const err = fakeError(step);
        if (!err.retryable || attempt >= maxRetries) throw err;
        continue;
      }
      return this.#respond(req, step as Extract<FakeStep, { answers?: unknown }>, Date.now() - started);
    }
  }

  #respond(req: DecisionRequest, step: Extract<FakeStep, { answers?: unknown }>, latencyMs: number): DecisionResponse {
    const answers: Record<string, Answer> = {};
    for (const [key, q] of Object.entries(req.questions)) {
      const a = synthesize(key, q, step.answers?.[key] ?? this.#o.byQuestion?.[key]);
      assertDeclared(key, q, a);
      answers[key] = a;
    }
    return { model: step.model ?? this.#o.model ?? 'fake-1', answers, usage: step.usage ?? { inputTokens: 0, outputTokens: 0 }, latencyMs };
  }
}

export function createFakeDecisionProvider(opts: FakeDecisionOptions = {}): FakeDecisionProvider {
  return new FakeDecisionProvider(opts);
}

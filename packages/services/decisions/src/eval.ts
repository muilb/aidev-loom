// Lõi eval (F14 R20, AC-14-15, T-14-12): chạy dataset có nhãn của một điểm built-in qua provider rồi áp `resolveDecision` ở từng
// ngưỡng. Mỗi ví dụ đúng một lần `ask`, các ngưỡng tính trên cùng câu trả lời. Chỉ đọc và đo: không session, không bản ghi, không
// ngân sách, không đổi ngưỡng. Lỗi và báo cáo chỉ có số dòng, mã, số đếm; không có nội dung dataset hay message của provider.
import {
  type AbortSignalLike, type Answer, type DecisionErrorCode, type DecisionProvider, DecisionRecordSchema, type DecisionStatePart, type Question, resolveDecision,
} from '@aidev/contracts';
import { checkedAnswer, probabilitiesOf, recordError } from './gateway.ts';
import { builtinPoint, type PointMode } from './points.ts';
import { labelsOf, prepareQuestion } from './question.ts';
import { buildState } from './state.ts';

/** Các ngưỡng của báo cáo (AC-14-15). */
export const EVAL_THRESHOLDS = [0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95] as const;
/** Số request chạy cùng lúc. */
export const EVAL_CONCURRENCY = 4;

export interface EvalExample {
  /** Dòng trong file, tính từ 1. */
  line: number;
  expected: string;
  state: DecisionStatePart[];
}

export interface EvalThresholdRow {
  threshold: number;
  /** Số câu Jev tự quyết, và số câu đúng trong đó. */
  decided: number;
  correct: number;
  /** Dòng tự quyết mà sai. */
  wrongLines: number[];
}

export interface EvalReport {
  point: string;
  /** Model provider trả về (bản thực tế, R3). */
  models: string[];
  /** Ngưỡng và chế độ đang đặt trong code. */
  current: { threshold: number | null; mode: PointMode };
  total: number;
  answered: number;
  /** Chưa gửi: dừng sớm vì khoá sai / thiếu. */
  skipped: number;
  truncated: number;
  errors: { line: number; code: DecisionErrorCode; status: number | null }[];
  thresholds: EvalThresholdRow[];
  /** 10 khoảng 0,1 theo xác suất của nhãn cao nhất; `correct` = nhãn cao nhất đúng. */
  histogram: { from: number; n: number; correct: number }[];
  /** ms, hạng gần nhất, chỉ tính câu có trả lời; null = không câu nào. */
  latency: { p50: number | null; p95: number | null };
  usage: { inputTokens: number; outputTokens: number };
}

export interface EvalOptions {
  point: string;
  question: Question;
  examples: readonly EvalExample[];
  provider: DecisionProvider;
  model: string;
  maxStateChars: number;
  now(): number;
  signal: AbortSignalLike;
}

type Done = { ex: EvalExample; answer: Answer; ms: number };

/** Nhãn có xác suất cao nhất. */
const topOf = (a: Answer): [string, number] => Object.entries(probabilitiesOf(a)).reduce((x, y) => (y[1] > x[1] ? y : x), ['', 0]);
const rank = (sorted: readonly number[], q: number): number | null => sorted[Math.ceil(q * sorted.length) - 1] ?? null;

export async function runDecisionEval(o: EvalOptions): Promise<EvalReport> {
  const spec = builtinPoint(o.point);
  const done: Done[] = [];
  const errors: EvalReport['errors'] = [];
  const models = new Set<string>();
  const usage = { inputTokens: 0, outputTokens: 0 };
  let truncated = 0;
  let next = 0;
  let stop = false;

  const one = async (ex: EvalExample): Promise<void> => {
    // Seed = số dòng: thứ tự phương án vẫn đổi giữa các câu (R6) mà chạy lại thì như cũ.
    const { question } = prepareQuestion(o.question, { seed: ex.line });
    const state = buildState(ex.state, o.maxStateChars);
    if (state.truncated) truncated++;
    const started = o.now();
    try {
      const res = await o.provider.ask({ model: o.model, state: state.text, questions: { eval: question } }, o.signal);
      const ms = Math.max(0, Math.round(o.now() - started));
      models.add(res.model.slice(0, 200));
      const used = DecisionRecordSchema.shape.usage.safeParse(res.usage).data;
      usage.inputTokens += used?.inputTokens ?? 0;
      usage.outputTokens += used?.outputTokens ?? 0;
      done.push({ ex, answer: checkedAnswer(question, res.answers['eval']), ms });
    } catch (e) {
      if (o.signal.aborted) throw o.signal.reason;
      const { code, status } = recordError(e);
      errors.push({ line: ex.line, code, status });
      if (code === 'auth') stop = true; // khoá sai thì mọi câu sau cũng sai: không gửi thêm
    }
  };
  const worker = async (): Promise<void> => {
    for (let ex = o.examples[next++]; ex && !stop && !o.signal.aborted; ex = o.examples[next++]) await one(ex);
  };
  await Promise.all(Array.from({ length: EVAL_CONCURRENCY }, worker));
  if (o.signal.aborted) throw o.signal.reason;

  done.sort((a, b) => a.ex.line - b.ex.line);
  const labels = labelsOf(o.question);
  const latencies = done.map((d) => d.ms).sort((a, b) => a - b);
  const histogram = Array.from({ length: 10 }, (_, i) => ({ from: i / 10, n: 0, correct: 0 }));
  for (const { ex, answer } of done) {
    const [label, p] = topOf(answer);
    const bin = histogram[Math.min(9, Math.floor(p * 10 + 1e-9))];
    if (!bin) continue;
    bin.n++;
    if (label === ex.expected) bin.correct++;
  }
  return {
    point: o.point, models: [...models].sort(), current: { threshold: spec?.threshold ?? null, mode: spec?.mode ?? 'shadow' },
    total: o.examples.length, answered: done.length, skipped: o.examples.length - done.length - errors.length, truncated,
    errors: errors.sort((a, b) => a.line - b.line),
    thresholds: EVAL_THRESHOLDS.map((threshold) => {
      const decided = done.flatMap(({ ex, answer }) => {
        const r = resolveDecision(answer, { threshold, labels });
        return r.outcome === 'accept' ? [{ line: ex.line, ok: r.label === ex.expected }] : [];
      });
      const wrongLines = decided.filter((d) => !d.ok).map((d) => d.line);
      return { threshold, decided: decided.length, correct: decided.length - wrongLines.length, wrongLines };
    }),
    histogram, latency: { p50: rank(latencies, 0.5), p95: rank(latencies, 0.95) }, usage,
  };
}

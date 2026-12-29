// T-14-12 (F14 R20, AC-14-15): phần lõi eval mà test CLI không giữ chặt được: độ trễ p50 / p95 với đồng hồ giả, `choice` có `other`,
// câu lỗi không lẫn vào số liệu.
import { DecisionError, type DecisionProvider, type Question } from '@aidev/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type EvalExample, EVAL_POINTS, runDecisionEval } from '../src/index.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const manifest = { id: 'x', displayName: 'x', questionTypes: [], limits: { maxOptions: 1, maxLevels: 1, maxStateChars: 1 }, auth: { envKeys: [] }, endpoints: [] };
const ROUTE = EVAL_POINTS['workflow.route']?.question as Extract<Question, { type: 'choice' }>;

describe('runDecisionEval (T-14-12)', () => {
  it('AC-14-15: p50 / p95 theo hạng gần nhất; `other` không bao giờ là tự quyết; câu lỗi chỉ nằm ở phần lỗi; phương án được xáo', async () => {
    const orders = new Set<string>();
    // Câu n trả lời sau n × 10 ms: chat 0.9, riêng câu 20 là `other` 0.9; câu 21 lỗi sau 5 giây.
    const provider: DecisionProvider = {
      manifest, status: () => Promise.resolve({ state: 'ok' }),
      async ask(req) {
        const n = Number(/câu (\d+)/.exec(req.state as string)?.[1]);
        const labels = Object.keys((req.questions['eval'] as typeof ROUTE).criteria);
        orders.add(labels.join());
        await new Promise((r) => setTimeout(r, n === 21 ? 5000 : n * 10));
        if (n === 21) throw new DecisionError('overloaded', 'quá tải', 529);
        const choice = n === 20 ? 'other' : 'chat';
        return {
          model: 'jev-x', latencyMs: 0, usage: { inputTokens: 3, outputTokens: 1 },
          answers: { eval: { type: 'choice', choice, confidence: 0.9, probabilities: Object.fromEntries(labels.map((l) => [l, l === choice ? 0.9 : 0.02])) } },
        };
      },
    };
    const examples = Array.from({ length: 21 }, (_, i): EvalExample => ({ line: i + 1, expected: i === 0 ? 'docs' : 'chat', state: [{ title: 'Request', text: `câu ${i + 1}` }] }));
    const running = runDecisionEval({
      point: 'workflow.route', question: ROUTE, examples, provider, model: 'jev-x', maxStateChars: 1000, now: () => Date.now(), signal: new AbortController().signal,
    });
    await vi.runAllTimersAsync();
    const r = await running;
    expect(r).toMatchObject({
      models: ['jev-x'], current: { threshold: 0.8, mode: 'active' }, total: 21, answered: 20, skipped: 0, truncated: 0,
      errors: [{ line: 21, code: 'overloaded', status: 529 }], latency: { p50: 100, p95: 190 }, usage: { inputTokens: 60, outputTokens: 20 },
    });
    expect(r.thresholds.map((t) => [t.threshold, t.decided, t.correct, t.wrongLines])).toEqual([
      ...[0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9].map((t) => [t, 19, 18, [1]]), [0.95, 0, 0, []],
    ]);
    expect(r.histogram.filter((b) => b.n > 0)).toEqual([{ from: 0.9, n: 20, correct: 18 }]);
    expect(orders.size).toBeGreaterThan(1);
  });
});

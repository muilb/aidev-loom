// Bước `decide` (T-14-08, F14 R16, R17) + bộ test contract step type (02 §4): cổng giả; lõi + `service-decisions` + `service-review`
// thật ở `engine-host/test/decide-step.test.ts`.
import {
  DecideOutputSchema, type DecideWith, type DecisionAsk, type DecisionOutcome, DecisionApprovalPayloadSchema, type StepWaiting,
} from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STEP_TYPES, decideStep } from '../src/index.ts';
import { NO_GATEWAYS } from './helpers/gateways.ts';

const DEC = '01JFDEC0000000000000000001';
const WAIT: StepWaiting = { status: 'waiting', waitFor: 'input', token: 'T1' };
const CHOICE = { type: 'choice', instructions: 'What kind of change?', options: { bugfix: 'Fixes', feature: null, docs: null } };
const withOf = (over: Record<string, unknown> = {}) => ({ state: 'Task: sửa README', question: CHOICE, on_uncertain: 'human', ...over });
const answer = { type: 'choice', choice: 'docs', confidence: 0.9, probabilities: { bugfix: 0.05, feature: 0.03, docs: 0.9, other: 0.02 } } as const;
const decided: DecisionOutcome = { kind: 'decided', label: 'docs', source: 'jev', decisionId: DEC, answer };

function setup(raw: Record<string, unknown>, ask: (r: DecisionAsk, s: AbortSignal) => Promise<DecisionOutcome>, signal = new AbortController().signal) {
  const asks: DecisionAsk[] = [];
  const inputs: { question: string; schema: unknown; kind?: string; payload?: unknown }[] = [];
  const ctx: StepContext<DecideWith> = {
    ...NO_GATEWAYS,
    decide: { ...NO_GATEWAYS.decide, ask: (r, s) => (asks.push(r), ask(r, s as AbortSignal)) },
    human: { ...NO_GATEWAYS.human, requestInput: (r) => (inputs.push(r), WAIT) },
    config: decideStep.parseConfig(raw),
    step: { id: 'triage', uses: 'decide' } as unknown as StepContext['step'],
    session: { id: 'S', seq: 1, title: 't', request: 'r', params: {}, iteration: 1, projectId: 'P' },
    project: null, stepRunId: 'R', attempt: 1, iteration: 1, cause: 'start', turn: { index: 1, input: null },
    agents: { run: () => Promise.reject(new Error('không gọi agent')), noteRateLimited: () => {} },
    signal, sleep: () => Promise.resolve(),
  };
  return { ctx, asks, inputs };
}
const run = async (raw: Record<string, unknown>, o: DecisionOutcome) => {
  const s = setup(raw, () => Promise.resolve(o));
  return { ...s, result: await decideStep.run(s.ctx) };
};

describe('steps/decide (T-14-08)', () => {
  it('đăng ký, resume được, không ghi workspace', () => {
    expect(BUILTIN_STEP_TYPES.find((t) => t.id === 'decide')).toBe(decideStep);
    expect(decideStep.defaults).toMatchObject({ resumable: true, writes: false });
  });

  it('AC-14-09, R17: threshold 0.5 → lỗi; nhãn sai mẫu, trùng other, default không phải nhãn, khoá lạ → lỗi', () => {
    expect(decideStep.parseConfig(withOf({ threshold: 0.6 }))).toMatchObject({ threshold: 0.6 });
    const bad = [
      { threshold: 0.5 }, { threshold: 1 }, { on_uncertain: { default: 'la' } }, { on_uncertain: undefined }, { approve: true },
      { question: { ...CHOICE, options: { 'Có Dấu': null, b: null } } }, { question: { ...CHOICE, options: { other: null, b: null } } },
      { question: { ...CHOICE, options: { a: null } } },
    ];
    for (const over of bad) expect(() => decideStep.parseConfig(withOf(over)), JSON.stringify(over)).toThrow();
  });

  it('AC-14-01 (step): câu hỏi, ngưỡng, nhãn, on_uncertain đi đúng; state là dữ liệu không tin cậy; output R16', async () => {
    const { result, asks, inputs } = await run(withOf({ threshold: 0.85 }), decided);
    expect(asks).toEqual([{
      point: 'step:triage', state: [{ title: 'State', text: 'Task: sửa README', untrusted: true }],
      question: { type: 'choice', instructions: CHOICE.instructions, criteria: CHOICE.options },
      rule: { threshold: 0.85, labels: ['bugfix', 'feature', 'docs', 'other'] }, onUncertain: 'human',
    }]);
    expect(result).toEqual({
      status: 'passed', output: { label: 'docs', probability: 0.9, probabilities: answer.probabilities, confidence: 0.9, source: 'jev', decisionId: DEC },
    });
    expect(inputs).toEqual([]);
  });

  it('R6: other: false → không có nhãn other trong rule', async () => {
    const { asks } = await run(withOf({ question: { ...CHOICE, other: false } }), decided);
    expect(asks[0]?.rule.labels).toEqual(['bugfix', 'feature', 'docs']);
    expect(asks[0]?.question).not.toHaveProperty('other');
  });

  it('noul, score: output theo loại câu hỏi, đúng schema', async () => {
    const noul = await run(withOf({ question: { type: 'noul', instructions: 'Q?', criteria: { true: 't', false: 'f' } } }), {
      kind: 'decided', label: 'no', source: 'memo', decisionId: DEC, answer: { type: 'noul', p: 0.25 },
    });
    expect(noul.asks[0]?.question).toEqual({ type: 'noul', instructions: 'Q?', criteria: { true: 't', false: 'f' } });
    expect(noul.result).toEqual({ status: 'passed', output: { label: 'no', probability: 0.75, probabilities: { yes: 0.25, no: 0.75 }, source: 'memo', decisionId: DEC } });
    const score = await run(withOf({ question: { type: 'score', instructions: 'Q?', levels: ['lo', 'hi'] }, min_confidence: 0.7 }), {
      kind: 'decided', label: '1', source: 'jev', decisionId: DEC, answer: { type: 'score', score: 0.9, confidence: 0.8, probabilities: { 0: 0.1, 1: 0.9 } },
    });
    expect(score.asks[0]).toMatchObject({ question: { criteria: ['lo', 'hi'] }, rule: { minConfidence: 0.7 } });
    expect(score.result).toEqual({ status: 'passed', output: { label: '1', probability: 0.9, probabilities: { 0: 0.1, 1: 0.9 }, confidence: 0.8, score: 0.9, source: 'jev', decisionId: DEC } });
    for (const r of [noul.result, score.result]) DecideOutputSchema.parse((r as { output: unknown }).output);
  });

  it('on_uncertain default: nhãn mặc định; không có câu trả lời → probability null', async () => {
    const raw = withOf({ on_uncertain: { default: 'feature' } });
    const off = await run(raw, { kind: 'decided', label: 'feature', source: 'default', cause: 'disabled', decisionId: DEC });
    expect(off.asks[0]?.onUncertain).toEqual({ default: 'feature' });
    expect(off.result).toEqual({ status: 'passed', output: { label: 'feature', probability: null, probabilities: {}, source: 'default', decisionId: DEC } });
    const low = await run(raw, { kind: 'decided', label: 'feature', source: 'default', cause: 'uncertain', decisionId: DEC, answer });
    expect(low.result).toMatchObject({ output: { label: 'feature', probability: 0.03, source: 'default' } });
  });

  it('AC-14-03 (step): fail → failed decision_uncertain, không hỏi người', async () => {
    const { result, inputs } = await run(withOf({ on_uncertain: 'fail' }), { kind: 'failed', reason: 'decision_uncertain', cause: 'uncertain', decisionId: DEC });
    expect(result).toMatchObject({ status: 'failed', reason: 'decision_uncertain', findings: [] });
    expect(inputs).toEqual([]);
  });

  it('AC-14-01 (step), F09 R11: human → thẻ decision với enum phương án, xác suất làm gợi ý, không chọn sẵn; bước không ghi decisions', async () => {
    const hints = { bugfix: 0.4, feature: 0.1, docs: 0.45, other: 0.05 };
    const { result, inputs } = await run(withOf(), { kind: 'escalate_human', cause: 'uncertain', hints, pendingId: DEC });
    expect(result).toEqual(WAIT);
    const options = ['bugfix', 'feature', 'docs', 'other'].map((label) => ({ label, probability: hints[label as keyof typeof hints] }));
    expect(inputs).toEqual([{
      kind: 'decision', question: CHOICE.instructions, schema: { choice: { type: 'enum', values: ['bugfix', 'feature', 'docs', 'other'] } },
      payload: { decisionId: DEC, point: 'step:triage', options },
    }]);
    DecisionApprovalPayloadSchema.parse({ ...(inputs[0]?.payload as object), kind: 'decision', title: 't', question: 'q', expiresAt: null });
  });

  it('R22: shadow / tắt / lỗi (không có hints) → mọi xác suất null; noul có hai phương án', async () => {
    const { inputs } = await run(withOf({ question: { type: 'noul', instructions: 'Q?' } }), { kind: 'escalate_human', cause: 'shadow', pendingId: DEC });
    expect(inputs[0]?.payload).toEqual({ decisionId: DEC, point: 'step:triage', options: [{ label: 'yes', probability: null }, { label: 'no', probability: null }] });
    expect(JSON.stringify(inputs)).not.toContain('shadow');
  });

  it('contract: huỷ trước hoặc trong lúc hỏi → failed interrupted ngay; tín hiệu huỷ đi tới cổng; lỗi khác ném ra', async () => {
    const before = new AbortController();
    before.abort();
    const a = setup(withOf(), () => Promise.resolve(decided), before.signal);
    expect(await decideStep.run(a.ctx)).toMatchObject({ status: 'failed', reason: 'interrupted' });
    expect(a.asks).toEqual([]);
    const during = new AbortController();
    const b = setup(withOf(), (_r, s) => new Promise((_ok, no) => s.addEventListener('abort', () => no(s.reason as Error), { once: true })), during.signal);
    const pending = decideStep.run(b.ctx);
    during.abort(new Error('hết giờ'));
    expect(await pending).toMatchObject({ status: 'failed', reason: 'interrupted' });
    const c = setup(withOf(), () => Promise.reject(new Error('lỗi lập trình')));
    await expect(decideStep.run(c.ctx)).rejects.toThrow('lỗi lập trình');
  });
});

import { describe, expect, it } from 'vitest';
import { DecisionError, isDecisionError, resolveDecision, round2 } from '../src/index.ts';

describe('resolveDecision (02 §5b, F14 R4)', () => {
  it('choice: nhận theo probabilities[choice], không theo confidence', () => {
    const r = resolveDecision({ type: 'choice', choice: 'a', confidence: 0.99, probabilities: { a: 0.7, b: 0.3 } }, { threshold: 0.8 });
    expect(r).toEqual({ outcome: 'uncertain', reason: 'below_threshold', label: 'a', probability: 0.7 });
  });
  it('INV-15: nhãn không thuộc labels → không chắc, không trả nhãn', () => {
    const r = resolveDecision({ type: 'choice', choice: 'x', confidence: 1, probabilities: { x: 1 } }, { labels: ['a', 'other'] });
    expect(r).toEqual({ outcome: 'uncertain', reason: 'unknown_label' });
  });
  it('noul no: probability là xác suất của nhãn được chọn (1 − p)', () => {
    const r = resolveDecision({ type: 'noul', p: 0.1 });
    expect(r.outcome === 'accept' && r.label).toBe('no');
    expect(r.outcome === 'accept' && r.probability).toBeCloseTo(0.9);
  });
  it('mặc định ngưỡng 0.8', () => {
    expect(resolveDecision({ type: 'noul', p: 0.8 }).outcome).toBe('accept');
    expect(resolveDecision({ type: 'noul', p: 0.79 }).outcome).toBe('uncertain');
  });
});

describe('DecisionError', () => {
  it('F14 E4: rate_limited / overloaded / transient được thử lại, mã khác thì không', () => {
    expect(new DecisionError('rate_limited', 'x').retryable).toBe(true);
    expect(new DecisionError('overloaded', 'x').retryable).toBe(true);
    expect(new DecisionError('transient', 'x', 502).retryable).toBe(true);
    for (const c of ['auth', 'invalid', 'too_large', 'timeout', 'internal'] as const) expect(new DecisionError(c, 'x').retryable).toBe(false);
    expect(new DecisionError('auth', 'x').retryable).toBe(false);
    expect(isDecisionError(new DecisionError('timeout', 'x', 0))).toBe(true);
    expect(isDecisionError(new Error('x'))).toBe(false);
  });
});

describe('so ngưỡng có làm tròn 0,01 (F14 R4, E8)', () => {
  // Gắn AC-14-24 vào tên test khi spec F14 (PR #5) có trên branch này — trace-check báo ID lạ nếu gắn sớm.
  it('F14 E8: noul 0.8, p = 0.2000000001 → no; p = 0.795 → 0.80 → yes; choice 0.845 @0.85 → nhận', () => {
    expect(resolveDecision({ type: 'noul', p: 0.2000000001 }, { threshold: 0.8 })).toMatchObject({ outcome: 'accept', label: 'no' });
    expect(resolveDecision({ type: 'noul', p: 0.795 }, { threshold: 0.8 })).toMatchObject({ outcome: 'accept', label: 'yes', probability: 0.795 });
    const r = resolveDecision({ type: 'choice', choice: 'a', confidence: 0.9, probabilities: { a: 0.845, b: 0.155 } }, { threshold: 0.85 });
    expect(r).toEqual({ outcome: 'accept', label: 'a', probability: 0.845 });
    expect(resolveDecision({ type: 'noul', p: 0.794 }, { threshold: 0.8 }).outcome).toBe('uncertain');
  });

  it('round2 làm tròn nửa lên, không lỗi số thực', () => {
    expect([0.795, 0.845, 0.2000000001, 1 - 0.8, 0.005, 0.004999, 1, 0].map(round2)).toEqual([0.8, 0.85, 0.2, 0.2, 0.01, 0, 1, 0]);
  });

  it('score: confidence làm tròn trước khi so minConfidence', () => {
    const a = { type: 'score' as const, score: 2, confidence: 0.495, probabilities: { '2': 0.6 } };
    expect(resolveDecision(a).outcome).toBe('accept');
  });
});

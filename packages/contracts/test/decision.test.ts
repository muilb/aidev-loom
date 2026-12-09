import { describe, expect, it } from 'vitest';
import { DecisionError, isDecisionError, resolveDecision } from '../src/index.ts';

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
  it('chỉ rate_limited / overloaded được thử lại', () => {
    expect(new DecisionError('rate_limited', 'x').retryable).toBe(true);
    expect(new DecisionError('overloaded', 'x').retryable).toBe(true);
    expect(new DecisionError('auth', 'x').retryable).toBe(false);
    expect(isDecisionError(new DecisionError('timeout', 'x', 0))).toBe(true);
    expect(isDecisionError(new Error('x'))).toBe(false);
  });
});

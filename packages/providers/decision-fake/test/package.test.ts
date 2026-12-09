import { describe, expect, it } from 'vitest';
import { resolveDecision } from '@aidev/contracts';
import { CONTRACT_REQUEST, describeDecisionProviderContract, EXPECTED_CODE } from '@aidev/decision-testkit';
import type { ContractStep, DecisionHarness } from '@aidev/decision-testkit';
import { createFakeDecisionProvider, PACKAGE_NAME } from '../src/index.ts';
import type { FakeStep } from '../src/index.ts';

const sig = (): AbortSignal => new AbortController().signal;

function toFake(s: ContractStep): FakeStep {
  if (s.kind === 'answer') return { answers: { is_urgent: { p: 0.92 }, department: { label: 'billing', p: 0.97 }, frustration: { score: 2, confidence: 0.9 } } };
  if (s.kind === 'foreign_label') return { answers: { department: { label: 'legal', p: 0.99 } } };
  if (s.kind === 'hang') return { hang: true };
  return { error: EXPECTED_CODE[s.case] };
}

const fakeHarness: DecisionHarness = {
  create(steps, opts) {
    const p = createFakeDecisionProvider({ script: steps.map(toFake), timeoutMs: opts.timeoutMs, auth: opts.withKey === false ? 'missing' : 'ok' });
    return { provider: p, calls: () => p.calls };
  },
};

describe('@aidev/decision-fake', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@aidev/decision-fake');
  });

  it('xác suất theo câu hỏi (byQuestion) → resolveDecision ra nhãn mong đợi', async () => {
    const p = createFakeDecisionProvider({ byQuestion: { department: { label: 'tech', p: 0.86 }, is_urgent: { p: 0.15 } } });
    const res = await p.ask(CONTRACT_REQUEST, sig());
    const dept = res.answers['department'];
    expect(dept && resolveDecision(dept, { threshold: 0.85 })).toMatchObject({ outcome: 'accept', label: 'tech' });
    const urgent = res.answers['is_urgent'];
    expect(urgent && resolveDecision(urgent, { threshold: 0.8 })).toMatchObject({ outcome: 'accept', label: 'no' });
    expect(p.requests).toHaveLength(1);
  });

  it('mặc định không cấu hình → không chắc (đi hướng an toàn)', async () => {
    const res = await createFakeDecisionProvider().ask(CONTRACT_REQUEST, sig());
    for (const a of Object.values(res.answers)) {
      if (a.type !== 'score') expect(resolveDecision(a).outcome).toBe('uncertain');
    }
  });

  it('kịch bản theo lần gọi: lần 1 khác lần 2', async () => {
    const p = createFakeDecisionProvider({ script: [{ answers: { is_urgent: { p: 0.9 } } }, { answers: { is_urgent: { p: 0.1 } } }] });
    const a = await p.ask(CONTRACT_REQUEST, sig());
    const b = await p.ask(CONTRACT_REQUEST, sig());
    expect(a.answers['is_urgent']).toEqual({ type: 'noul', p: 0.9 });
    expect(b.answers['is_urgent']).toEqual({ type: 'noul', p: 0.1 });
  });
});

describeDecisionProviderContract('decision-fake', fakeHarness);

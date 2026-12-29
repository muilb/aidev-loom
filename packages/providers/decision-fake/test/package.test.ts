import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDecision } from '@aidev/contracts';
import { CONTRACT_REQUEST, describeDecisionProviderContract, EXPECTED_CODE, TOTAL_TIMEOUT_MS } from '@aidev/decision-testkit';
import type { ContractStep, DecisionHarness } from '@aidev/decision-testkit';
import { createFakeDecisionProvider, PACKAGE_NAME } from '../src/index.ts';
import type { FakeStep } from '../src/index.ts';

const sig = (): AbortSignal => new AbortController().signal;

function toFake(s: ContractStep): FakeStep {
  if (s.kind === 'answer') {
    return { delayMs: s.delayMs, answers: { is_urgent: { p: 0.92 }, department: { label: 'billing', p: 0.97 }, frustration: { score: 2, confidence: 0.9 } } };
  }
  if (s.kind === 'foreign_label') return { answers: { department: { label: 'legal', p: 0.99 } } };
  if (s.kind === 'hang') return { hang: true };
  const status = s.case === 'max_tokens' ? 400 : s.case;
  return { error: EXPECTED_CODE[s.case], status, requestId: s.requestId, message: s.message, delayMs: s.delayMs };
}

const fakeHarness: DecisionHarness = {
  create(steps, opts) {
    const p = createFakeDecisionProvider({ script: steps.map(toFake), timeoutMs: opts.timeoutMs, auth: opts.withKey === false ? 'missing' : 'ok' });
    return { provider: p, calls: () => p.calls };
  },
};

describe('@aidev/decision-fake', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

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

  it('AC-14-05 đếm riêng lần ask (Decider gọi) và lần gọi ra ngoài (gồm thử lại)', async () => {
    const p = createFakeDecisionProvider({ script: [{ error: 'rate_limited', status: 429 }, { error: 'rate_limited', status: 429 }, {}] });
    await p.ask(CONTRACT_REQUEST, sig());
    expect(p.asks).toBe(1);
    expect(p.calls).toBe(3);
  });

  it('kịch bản là dữ liệu JSON thuần (dùng được cho kịch bản CLI)', async () => {
    const script = JSON.parse(JSON.stringify([{ error: 'transient', status: 502, requestId: 'req_1' }, { answers: { is_urgent: { p: 0.95 } } }])) as FakeStep[];
    const p = createFakeDecisionProvider({ script });
    expect((await p.ask(CONTRACT_REQUEST, sig())).answers['is_urgent']).toEqual({ type: 'noul', p: 0.95 });
    expect(p.calls).toBe(2);
  });

  it('NFR-11 timeout mặc định 15 s, gồm thử lại', async () => {
    vi.useFakeTimers();
    const p = createFakeDecisionProvider({ script: [{ error: 'overloaded', status: 503, delayMs: 10_000 }, { hang: true }] });
    let result: string | undefined;
    void p.ask(CONTRACT_REQUEST, sig()).then(
      () => (result = 'ok'),
      (e: { code?: string }) => (result = e.code),
    );
    await vi.advanceTimersByTimeAsync(TOTAL_TIMEOUT_MS - 100);
    expect(p.calls).toBe(2);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(result).toBe('timeout');
  });
});

describeDecisionProviderContract('decision-fake', fakeHarness);

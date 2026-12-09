// Bộ test contract dùng chung cho mọi DecisionProvider (02 §17 "Quyết định"): map lỗi, timeout, thử lại,
// nhãn luôn thuộc tập khai báo (INV-15), biên ngưỡng resolveDecision. Chạy offline.
import { describe, expect, it } from 'vitest';
import { isDecisionError, resolveDecision } from '@aidev/contracts';
import type { Answer, DecisionProvider, DecisionRequest } from '@aidev/contracts';
import { CONTRACT_REQUEST, EXPECTED_CODE, isRetryableCase, RESOLVE_CASES } from './cases.ts';
import type { HttpCase } from './cases.ts';

/** Một lần "gọi" của provider dưới test. */
export type ContractStep =
  | { kind: 'answer' } // trả lời đúng CONTRACT_REQUEST (fixture thật / kịch bản)
  | { kind: 'foreign_label' } // trả nhãn `choice` ngoài tập khai báo
  | { kind: 'http'; case: HttpCase }
  | { kind: 'hang' };

export interface HarnessInstance {
  provider: DecisionProvider;
  /** Số lần gọi ra ngoài (gồm thử lại). */
  calls(): number;
}

export interface DecisionHarness {
  create(steps: ContractStep[], opts: { timeoutMs: number; withKey?: boolean }): HarnessInstance;
  /** Chuỗi khoá giả harness dùng — kiểm không lọt vào message lỗi. */
  secret?: string;
}

const signal = (): AbortSignal => new AbortController().signal;

async function failure(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('mong đợi lỗi nhưng thành công');
}

function declared(req: DecisionRequest, key: string): string[] {
  const q = req.questions[key];
  if (!q) return [];
  if (q.type === 'choice') return Object.keys(q.criteria);
  if (q.type === 'score') return q.criteria.map((_, i) => String(i));
  return ['yes', 'no'];
}

function checkAnswer(key: string, a: Answer): void {
  const labels = declared(CONTRACT_REQUEST, key);
  expect(a.type).toBe(CONTRACT_REQUEST.questions[key]?.type);
  if (a.type === 'noul') expect(a.p).toBeGreaterThanOrEqual(0);
  if (a.type === 'noul') expect(a.p).toBeLessThanOrEqual(1);
  if (a.type === 'choice') expect(labels).toContain(a.choice);
  if (a.type !== 'noul') {
    for (const [l, p] of Object.entries(a.probabilities)) {
      expect(labels).toContain(l);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  }
  const r = resolveDecision(a, { threshold: 0.6, labels: a.type === 'choice' ? labels : undefined });
  if (r.outcome === 'accept') expect(labels).toContain(r.label);
}

function successCases(name: string, h: DecisionHarness): void {
  it(`${name}: manifest khai báo đủ loại câu hỏi và giới hạn 02 §5b`, () => {
    const { provider } = h.create([], { timeoutMs: 1000 });
    expect(provider.manifest.questionTypes).toEqual(expect.arrayContaining(['noul', 'choice', 'score']));
    expect(provider.manifest.limits.maxOptions).toBe(255);
    expect(provider.manifest.limits.maxLevels).toBe(10);
  });
  it(`${name}: INV-15 answer hợp lệ, nhãn thuộc tập khai báo`, async () => {
    const res = await h.create([{ kind: 'answer' }], { timeoutMs: 2000 }).provider.ask(CONTRACT_REQUEST, signal());
    expect(Object.keys(res.answers).sort()).toEqual(Object.keys(CONTRACT_REQUEST.questions).sort());
    for (const [k, a] of Object.entries(res.answers)) checkAnswer(k, a);
    expect(res.model).toBeTruthy();
    expect(res.usage.inputTokens).toBeGreaterThanOrEqual(0);
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
  });
  it(`${name}: INV-15 nhãn ngoài tập khai báo không bao giờ lọt ra`, async () => {
    const e = await failure(h.create([{ kind: 'foreign_label' }], { timeoutMs: 2000 }).provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && e.code).toBe('internal');
  });
  it(`${name}: AC-14-04 không có khoá → status missing, ask lỗi auth, không gọi ra ngoài`, async () => {
    const inst = h.create([{ kind: 'answer' }], { timeoutMs: 1000, withKey: false });
    expect((await inst.provider.status()).state).toBe('missing');
    const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && e.code).toBe('auth');
    expect(inst.calls()).toBe(0);
  });
}

function errorCases(name: string, h: DecisionHarness): void {
  for (const c of Object.keys(EXPECTED_CODE).map((k) => (k === 'max_tokens' ? k : (Number(k) as HttpCase))) as HttpCase[]) {
    it(`${name}: HTTP ${c} → ${EXPECTED_CODE[c]}`, async () => {
      const steps: ContractStep[] = [1, 2, 3].map(() => ({ kind: 'http', case: c }));
      const inst = h.create(steps, { timeoutMs: 5000 });
      const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
      expect(isDecisionError(e) && e.code).toBe(EXPECTED_CODE[c]);
      expect(inst.calls()).toBe(isRetryableCase(c) ? 3 : 1);
      if (h.secret && e instanceof Error) expect(e.message).not.toContain(h.secret);
    });
  }
  it(`${name}: AC-14-05 429 hai lần rồi 200 → thành công trong timeout`, async () => {
    const inst = h.create([{ kind: 'http', case: 429 }, { kind: 'http', case: 429 }, { kind: 'answer' }], { timeoutMs: 5000 });
    const t0 = Date.now();
    const res = await inst.provider.ask(CONTRACT_REQUEST, signal());
    expect(Object.keys(res.answers)).toHaveLength(3);
    expect(inst.calls()).toBe(3);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
  it(`${name}: 529 rồi 200 → thành công`, async () => {
    const inst = h.create([{ kind: 'http', case: 529 }, { kind: 'answer' }], { timeoutMs: 5000 });
    await inst.provider.ask(CONTRACT_REQUEST, signal());
    expect(inst.calls()).toBe(2);
  });
  it(`${name}: NFR-11 treo → timeout đúng hạn (gồm thử lại)`, async () => {
    const t0 = Date.now();
    const e = await failure(h.create([{ kind: 'hang' }], { timeoutMs: 200 }).provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && e.code).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it(`${name}: 429 rồi treo → timeout tổng, không kéo dài theo số lần thử`, async () => {
    const t0 = Date.now();
    const inst = h.create([{ kind: 'http', case: 429 }, { kind: 'hang' }, { kind: 'hang' }], { timeoutMs: 300 });
    const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && ['timeout', 'rate_limited'].includes(e.code)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it(`${name}: caller huỷ → dừng, không treo`, async () => {
    const ac = new AbortController();
    const p = h.create([{ kind: 'hang' }], { timeoutMs: 10_000 }).provider.ask(CONTRACT_REQUEST, ac.signal);
    setTimeout(() => ac.abort(new Error('huỷ')), 20);
    const e = await failure(p);
    expect(e).toBeInstanceOf(Error);
  });
}

/** Chạy bộ contract cho một provider. Gọi trong file test của provider. */
export function describeDecisionProviderContract(name: string, harness: DecisionHarness): void {
  describe(`decision contract — ${name}`, () => {
    successCases(name, harness);
    errorCases(name, harness);
  });
}

/** Biên ngưỡng resolveDecision (hàm thuần trong contracts). */
export function describeResolveDecision(): void {
  describe('resolveDecision — biên ngưỡng (F14 R4)', () => {
    for (const c of RESOLVE_CASES) {
      it(c.name, () => {
        const r = resolveDecision(c.answer, c.rule);
        expect(r.outcome).toBe(c.expect.outcome);
        if (c.expect.label) expect(r.outcome === 'accept' && r.label).toBe(c.expect.label);
        if (c.expect.reason) expect(r.outcome === 'uncertain' && r.reason).toBe(c.expect.reason);
      });
    }
  });
}

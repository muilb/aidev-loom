// Bộ test contract dùng chung cho mọi DecisionProvider (02 §17 "Quyết định"): map lỗi R8, thử lại trong provider
// (E4), timeout tổng gồm thử lại, message lỗi ngắn không chứa body / khoá, `request-id`, nhãn luôn thuộc tập khai báo
// (INV-15), biên ngưỡng resolveDecision. Chạy offline.
import { describe, expect, it } from 'vitest';
import { isDecisionError, resolveDecision } from '@aidev/contracts';
import type { Answer, DecisionProvider, DecisionRequest } from '@aidev/contracts';
import {
  CONTRACT_REQUEST,
  errorRequestId,
  EXPECTED_CODE,
  HTTP_CASES,
  isRetryableCase,
  MAX_ERROR_MESSAGE,
  MAX_RETRIES,
  RESOLVE_CASES,
  STATE_MARKER,
  TOTAL_TIMEOUT_MS,
} from './cases.ts';
import type { HttpCase } from './cases.ts';

/**
 * Một lần "gọi" của provider dưới test.
 * - `http`: trả lỗi HTTP như dịch vụ thật — header `request-id` = `requestId`; body giống thật (`422` chép lại
 *   `input` = request, tức có STATE_MARKER); `message` (nếu có) là thông điệp lỗi API trả về.
 * - `delayMs`: trả lời sau bấy nhiêu ms (tôn trọng huỷ).
 */
export type ContractStep =
  | { kind: 'answer'; delayMs?: number } // trả lời đúng CONTRACT_REQUEST (fixture thật / kịch bản)
  | { kind: 'foreign_label' } // trả nhãn `choice` ngoài tập khai báo
  | { kind: 'http'; case: HttpCase; requestId: string; message?: string; delayMs?: number }
  | { kind: 'hang' };

export interface HarnessInstance {
  provider: DecisionProvider;
  /** Số lần gọi ra ngoài (gồm thử lại). */
  calls(): number;
}

/** Phần contract một provider có thể khai "chưa làm" (kèm lý do / task) — chạy thành `it.todo`, không bị bỏ quên. */
export type ContractFeature = 'request-id' | 'message-limit';

export interface DecisionHarness {
  /** `timeoutMs` bỏ trống → provider dùng mặc định của nó (phải là 15 s). */
  create(steps: ContractStep[], opts: { timeoutMs?: number; withKey?: boolean }): HarnessInstance;
  /** Chuỗi khoá giả harness dùng — kiểm không lọt vào message lỗi. */
  secret?: string;
  pending?: Partial<Record<ContractFeature, string>>;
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

/** `it` hoặc `it.todo` nếu harness khai phần này chưa làm. */
function itFeature(h: DecisionHarness, feature: ContractFeature, title: string, fn: () => Promise<void>): void {
  const why = h.pending?.[feature];
  if (why) it.todo(`${title} — chưa làm: ${why}`);
  else it(title, fn);
}

const httpStep = (c: HttpCase, i: number, extra: { message?: string; delayMs?: number } = {}): ContractStep => ({
  kind: 'http',
  case: c,
  requestId: `req_contract_${c}_${i}`,
  ...extra,
});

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

/** AC-14-21: mỗi mã HTTP → đúng `code`, đúng số lần gọi; message không chứa body (`input` của 422) hay khoá. */
function errorMapCases(name: string, h: DecisionHarness): void {
  for (const c of HTTP_CASES) {
    it(`${name}: AC-14-21 HTTP ${c} → ${EXPECTED_CODE[c]}${isRetryableCase(c) ? ` (thử lại ${MAX_RETRIES} lần)` : ''}`, async () => {
      const inst = h.create([0, 1, 2, 3].map((i) => httpStep(c, i)), { timeoutMs: 5000 });
      const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
      expect(isDecisionError(e) && e.code).toBe(EXPECTED_CODE[c]);
      expect(isDecisionError(e) && e.status).toBe(c === 'max_tokens' ? 400 : c);
      expect(inst.calls()).toBe(isRetryableCase(c) ? MAX_RETRIES + 1 : 1);
      const msg = e instanceof Error ? e.message : '';
      expect(msg).not.toContain(STATE_MARKER);
      if (h.secret) expect(msg).not.toContain(h.secret);
    });
  }
  itFeature(h, 'request-id', `${name}: R8 lỗi giữ request-id của lần gọi cuối`, async () => {
    for (const c of [422, 503] as const) {
      const inst = h.create([0, 1, 2].map((i) => httpStep(c, i)), { timeoutMs: 5000 });
      const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
      expect(errorRequestId(e)).toBe(`req_contract_${c}_${inst.calls() - 1}`);
    }
  });
  itFeature(h, 'message-limit', `${name}: R8 message ≤ ${MAX_ERROR_MESSAGE} ký tự, đã che khoá`, async () => {
    const message = `boom ${h.secret ?? ''} ${'x'.repeat(1000)} ${h.secret ?? ''}`;
    for (const c of [400, 500] as const) {
      const steps = [0, 1, 2, 3].map((i) => httpStep(c, i, { message }));
      const e = await failure(h.create(steps, { timeoutMs: 5000 }).provider.ask(CONTRACT_REQUEST, signal()));
      const msg = e instanceof Error ? e.message : '';
      expect(msg.length).toBeGreaterThan(0);
      expect(msg.length).toBeLessThanOrEqual(MAX_ERROR_MESSAGE);
      if (h.secret) expect(msg).not.toContain(h.secret);
    }
  });
}

/** E4: thử lại `rate_limited` / `overloaded` / `transient` nằm trong provider. */
function retryCases(name: string, h: DecisionHarness): void {
  it(`${name}: AC-14-05 429 hai lần rồi 200 → thành công, ≤ 15 s với timeout mặc định`, async () => {
    const inst = h.create([httpStep(429, 0), httpStep(429, 1), { kind: 'answer' }], {});
    const t0 = Date.now();
    const res = await inst.provider.ask(CONTRACT_REQUEST, signal());
    expect(Object.keys(res.answers)).toHaveLength(3);
    expect(inst.calls()).toBe(3);
    expect(Date.now() - t0).toBeLessThan(TOTAL_TIMEOUT_MS);
  });
  for (const c of [529, 503, 500, 502] as const) {
    it(`${name}: ${c} rồi 200 → thành công sau 1 lần thử lại`, async () => {
      const inst = h.create([httpStep(c, 0), { kind: 'answer' }], { timeoutMs: 5000 });
      await inst.provider.ask(CONTRACT_REQUEST, signal());
      expect(inst.calls()).toBe(2);
    });
  }
  it(`${name}: transient hai lần rồi 200 → thành công`, async () => {
    const inst = h.create([httpStep(502, 0), httpStep(500, 1), { kind: 'answer' }], { timeoutMs: 5000 });
    await inst.provider.ask(CONTRACT_REQUEST, signal());
    expect(inst.calls()).toBe(3);
  });
}

function timeoutCases(name: string, h: DecisionHarness): void {
  it(`${name}: NFR-11 treo → timeout đúng hạn`, async () => {
    const t0 = Date.now();
    const e = await failure(h.create([{ kind: 'hang' }], { timeoutMs: 200 }).provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && e.code).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it(`${name}: R8 timeout tính tổng gồm thử lại, không theo từng lần gọi`, async () => {
    // Mỗi lần gọi 250 ms < timeout 400 ms; timeout theo từng lần sẽ thành công sau ≈ 750 ms.
    const steps: ContractStep[] = [httpStep(529, 0, { delayMs: 250 }), httpStep(529, 1, { delayMs: 250 }), { kind: 'answer', delayMs: 250 }];
    const inst = h.create(steps, { timeoutMs: 400 });
    const t0 = Date.now();
    const e = await failure(inst.provider.ask(CONTRACT_REQUEST, signal()));
    expect(isDecisionError(e) && ['timeout', 'overloaded'].includes(e.code)).toBe(true);
    expect(Date.now() - t0).toBeLessThan(400 + 300);
    expect(inst.calls()).toBeLessThanOrEqual(2);
  });
  it(`${name}: 429 rồi treo → timeout tổng, không kéo dài theo số lần thử`, async () => {
    const t0 = Date.now();
    const inst = h.create([httpStep(429, 0), { kind: 'hang' }, { kind: 'hang' }], { timeoutMs: 300 });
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
    errorMapCases(name, harness);
    retryCases(name, harness);
    timeoutCases(name, harness);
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

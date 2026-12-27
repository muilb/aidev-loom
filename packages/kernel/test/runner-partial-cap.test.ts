// T-04-34 (F03 R4c, 02 §11 `PARTIAL_TEXT_LIMITS.maxChars`): khối vượt trần thì ngừng NHẬN thêm chữ thô, không chỉ ngừng đẩy —
// chuỗi thô giữ trong bộ nhớ không lớn mãi, và bộ che không phải chạy lại trên chuỗi dài hơn trần (góp ý review #650).
import { PARTIAL_TEXT_LIMITS } from '@aidev/contracts';
import type * as Contracts from '@aidev/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ maxInput: 0, calls: 0 }));
vi.mock('@aidev/contracts', async (importOriginal) => {
  const actual = await importOriginal<typeof Contracts>();
  return {
    ...actual,
    redactStablePrefix: (raw: string) => {
      seen.calls += 1;
      seen.maxInput = Math.max(seen.maxInput, raw.length);
      return actual.redactStablePrefix(raw);
    },
  };
});

const { partialTextStream } = await import('../src/runner/partial.ts');

describe('kernel/runner — chữ dở: trần maxChars ở chỗ nhận', () => {
  afterEach(() => vi.useRealTimers());

  it(`khối dài hơn ${PARTIAL_TEXT_LIMITS.maxChars} chữ → chữ thô không vượt trần; khối đầy thì không che lại nữa; khối mới nhận bình thường`, () => {
    vi.useFakeTimers();
    const published: unknown[] = [];
    const s = partialTextStream({ stepRunId: 'sr1', turn: 1, publish: (e) => published.push(e) });
    const word = 'chữ '.repeat(1000);
    const rounds = Math.ceil(PARTIAL_TEXT_LIMITS.maxChars / word.length) + 20;
    for (let i = 0; i < rounds; i++) {
      s.onPartialText({ type: 'delta', text: word });
      vi.advanceTimersByTime(PARTIAL_TEXT_LIMITS.flushMs);
    }
    expect(seen.maxInput).toBeLessThanOrEqual(PARTIAL_TEXT_LIMITS.maxChars);
    // Sau khi đầy: thêm chữ không đặt nhịp mới, bộ che không chạy thêm lần nào.
    const callsWhenFull = seen.calls;
    for (let i = 0; i < 5; i++) {
      s.onPartialText({ type: 'delta', text: word });
      vi.advanceTimersByTime(PARTIAL_TEXT_LIMITS.flushMs);
    }
    expect(seen.calls).toBe(callsWhenFull);
    // Khối kế tiếp (sau `discard`) bắt đầu lại từ đầu.
    s.onPartialText({ type: 'discard' });
    const before = published.length;
    s.onPartialText({ type: 'delta', text: 'khối mới ' });
    vi.advanceTimersByTime(PARTIAL_TEXT_LIMITS.flushMs);
    expect(published.length).toBe(before + 1);
  });
});

// T-07-18: hỏi Jev hai finding có phải là một không (F07 R5). Phép gộp: findings/test/merge; trên engine: engine-host/test/review-jev.
import type { DecisionAsk, DecisionOutcome, Finding, ReviewMerge } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { samePairs } from '../src/review/same.ts';

const f = (message: string, o: Partial<Finding> = {}): Finding => ({ source: 'review', file: 'a.ts', line: 1, severity: 'major', message, reporter: 'soat#1', ...o });
const YES: DecisionOutcome = { kind: 'decided', label: 'yes', source: 'jev', decisionId: 'D' };
const no = (cause: 'shadow' | 'uncertain' | 'disabled'): DecisionOutcome => ({ kind: 'decided', label: 'no', source: 'default', decisionId: 'D', cause });

function setup(findings: Finding[], unsure: ReviewMerge['unsure'], reply: () => DecisionOutcome) {
  const asked: DecisionAsk[] = [];
  const ctx = { signal: new AbortController().signal, decide: { ask: (a: DecisionAsk) => (asked.push(a), Promise.resolve(reply())) } } as unknown as Parameters<typeof samePairs>[0];
  return { asked, run: (left = 10) => samePairs(ctx, { findings, unsure }, left, (r) => (r === 'soat#1' ? 'claude' : 'codex')) };
}

describe('review.same_finding (T-07-18)', () => {
  it('Jev được quyết và thấy là một → trả cặp đó; mỗi cặp một câu, có `pair` để đặt thứ tự chuẩn', async () => {
    const t = setup([f('null check'), f('missing null guard', { reporter: 'soat#2', line: 4 })], [[0, 1]], () => YES);
    expect(await t.run()).toEqual([[0, 1]]);
    const text = (reviewer: string, line: number, message: string) => JSON.stringify({ reviewer, file: 'a.ts', line, severity: 'major', message }, null, 2);
    const [a, b] = [text('claude', 1, 'null check'), text('codex', 4, 'missing null guard')];
    expect(t.asked).toMatchObject([{ point: 'review.same_finding', onUncertain: 'safe', pair: [a, b], state: [{ title: 'Finding A', text: a, untrusted: true }, { title: 'Finding B', text: b, untrusted: true }] }]);
  });

  it('chỉ ghi lại, không chắc → không cặp nào; Jev tắt → thôi sau câu đầu', async () => {
    const three = [f('a'), f('b'), f('c')];
    for (const [cause, asks] of [['shadow', 2], ['uncertain', 2], ['disabled', 1]] as const) {
      const t = setup(three, [[0, 1], [1, 2]], () => no(cause));
      expect(await t.run()).toEqual([]);
      expect(t.asked).toHaveLength(asks);
    }
  });

  it('Q-F07-3: chỉ dùng số câu còn lại của vòng, cặp có finding nặng hỏi trước', async () => {
    const t = setup([f('a', { severity: 'minor' }), f('b', { severity: 'minor' }), f('c', { severity: 'critical' })], [[0, 1], [1, 2]], () => YES);
    expect(await t.run(1)).toEqual([[1, 2]]);
    expect(await t.run(0)).toEqual([]);
    expect(t.asked).toHaveLength(1);
  });
});

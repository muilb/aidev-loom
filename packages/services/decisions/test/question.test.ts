// T-14-04: chuẩn bị câu hỏi (F14 R6, E7, R18) — `other`, xáo có seed, thứ tự chuẩn câu hỏi cặp, question_hash.
import { OTHER_LABEL, type ChoiceQuestion, type DecisionStatePart, type Question } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { buildState, canonicalPairParts, prepareQuestion, seededShuffle } from '../src/index.ts';

const choice: ChoiceQuestion = {
  type: 'choice',
  instructions: 'What kind of change does this task require?',
  criteria: { bugfix: 'Fixes behaviour', feature: 'Adds behaviour', docs: 'Docs only', refactor: null, test: 'Tests only', chore: null },
};
const keys = (q: Question): string[] => Object.keys((q as ChoiceQuestion).criteria);

describe('service-decisions — câu hỏi (T-14-04)', () => {
  it('R6: choice luôn có `other` trừ khi tắt; `other` có sẵn không bị thêm lần hai', () => {
    expect(keys(prepareQuestion(choice, { seed: 1 }).question)).toContain(OTHER_LABEL);
    expect(keys(prepareQuestion(choice, { seed: 1 }).question)).toHaveLength(7);
    expect(keys(prepareQuestion(choice, { seed: 1, other: false }).question)).not.toContain(OTHER_LABEL);
    const withOther = { ...choice, criteria: { ...choice.criteria, other: 'x' } };
    expect(keys(prepareQuestion(withOther, { seed: 1 }).question)).toHaveLength(7);
  });

  it('AC-14-14: thứ tự phương án khác nhau giữa hai lần gọi, seed trả về để ghi bản ghi; cùng seed → cùng thứ tự', () => {
    const a = prepareQuestion(choice, { seed: 11 });
    const b = prepareQuestion(choice, { seed: 12 });
    expect(a.seed).toBe(11);
    expect(b.seed).toBe(12);
    expect(keys(a.question)).not.toEqual(keys(b.question));
    expect(keys(prepareQuestion(choice, { seed: 11 }).question)).toEqual(keys(a.question));
    expect([...keys(a.question)].sort()).toEqual([...keys(b.question)].sort());
    // mô tả đi cùng nhãn
    expect((a.question as ChoiceQuestion).criteria.bugfix).toBe('Fixes behaviour');
  });

  it('AC-14-14: không truyền seed → seed ngẫu nhiên là số nguyên, các lần gọi cho nhiều thứ tự khác nhau', () => {
    const runs = Array.from({ length: 8 }, () => prepareQuestion(choice));
    for (const r of runs) expect(Number.isInteger(r.seed)).toBe(true);
    expect(new Set(runs.map((r) => keys(r.question).join(','))).size).toBeGreaterThan(1);
  });

  it('seededShuffle: hoán vị, không đổi mảng gốc', () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = seededShuffle(src, 42);
    expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...out].sort()).toEqual(src);
    expect(out).not.toEqual(src);
  });

  it('R18: question_hash không phụ thuộc thứ tự xáo / thứ tự khai báo; đổi nội dung hay bật/tắt other → đổi hash', () => {
    const h = prepareQuestion(choice, { seed: 1 }).questionHash;
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(prepareQuestion(choice, { seed: 2 }).questionHash).toBe(h);
    const reordered: ChoiceQuestion = { ...choice, criteria: Object.fromEntries(Object.entries(choice.criteria).reverse()) };
    expect(prepareQuestion(reordered, { seed: 3 }).questionHash).toBe(h);
    expect(prepareQuestion(choice, { seed: 1, other: false }).questionHash).not.toBe(h);
    expect(prepareQuestion({ ...choice, instructions: 'Other?' }, { seed: 1 }).questionHash).not.toBe(h);
  });

  it('noul / score không xáo, seed null; mức score giữ thứ tự (vị trí = giá trị)', () => {
    const noul: Question = { type: 'noul', instructions: 'Is it in scope?' };
    expect(prepareQuestion(noul)).toMatchObject({ question: noul, seed: null });
    const score: Question = { type: 'score', instructions: 'Risk?', criteria: ['low', 'mid', 'high'] };
    const p = prepareQuestion(score);
    expect(p.question).toEqual(score);
    expect(p.seed).toBeNull();
    expect(prepareQuestion({ ...score, criteria: ['high', 'mid', 'low'] }).questionHash).not.toBe(p.questionHash);
  });

  it('E7: câu hỏi cặp không xáo — phương án theo thứ tự chuẩn, seed null', () => {
    const p = prepareQuestion(choice, { pair: true, seed: 99 });
    expect(p.seed).toBeNull();
    expect(keys(p.question)).toEqual([...keys(p.question)].sort());
  });

  it('AC-14-23 (một phần: thứ tự chuẩn): hỏi cặp (A, B) rồi (B, A) → state và câu hỏi giống hệt nhau, cùng hash', () => {
    const findingA = 'src/login.ts:10 loop never ends';
    const findingB = 'src/login.ts:12 retry without backoff';
    const shared: DecisionStatePart = { title: 'Task', text: 'Fix login loop' };
    const ab = canonicalPairParts([shared, { title: 'Finding 1', text: findingA, untrusted: true }, { title: 'Finding 2', text: findingB }], ['fa', 'fb']);
    const ba = canonicalPairParts([shared, { title: 'Finding 1', text: findingB }, { title: 'Finding 2', text: findingA, untrusted: true }], ['fb', 'fa']);
    expect(ba).toEqual(ab);
    expect(buildState(ba).hash).toBe(buildState(ab).hash);
    const q: Question = { type: 'noul', instructions: 'Do these two findings describe the same issue?' };
    expect(prepareQuestion(q, { pair: true }).questionHash).toBe(prepareQuestion(q, { pair: true }).questionHash);
    // thứ tự chuẩn: id nhỏ hơn đứng trước, không đổi mảng gốc
    expect(ab[1]?.text).toBe(findingA);
  });
});

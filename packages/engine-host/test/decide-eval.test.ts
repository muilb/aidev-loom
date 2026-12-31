// T-14-12 (F14 R5, R20; ADR-010): eval đo đúng câu mà sản phẩm hỏi, và đọc được mọi dataset có nhãn trong repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DecisionAsk } from '@aidev/contracts';
import { EVAL_POINTS } from '@aidev/service-decisions';
import { samePairs, scopeDriftOf, stillOpen } from '@aidev/steps';
import { describe, expect, it } from 'vitest';
import { parseEvalDataset } from '../src/decide-eval.ts';

const EVALS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../evals/decisions');

describe('dataset eval (T-14-12)', () => {
  it('AC-14-15: câu hỏi và state của approval.scope_drift trùng với bước approval gửi', async () => {
    let asked: DecisionAsk | undefined;
    const ctx = {
      checks: { scopeDiff: () => Promise.resolve('+diff') }, workspace: { baseSha: 'a' }, session: { title: 'việc', request: null }, stepRunId: 'r',
      signal: new AbortController().signal,
      decide: { ask: (a: DecisionAsk) => ((asked = a), Promise.resolve({ kind: 'failed' })) },
    };
    await scopeDriftOf(ctx as unknown as Parameters<typeof scopeDriftOf>[0], 'b');
    expect(asked?.question).toEqual(EVAL_POINTS['approval.scope_drift']?.question);
    const [example] = parseEvalDataset('approval.scope_drift', JSON.stringify({ expected: true, state: { diff: '+diff', task: 'việc' } }));
    expect(example?.state).toEqual(asked?.state);
  });

  it('AC-14-15: câu hỏi và state của review.finding_resolved trùng với bước review gửi', async () => {
    const asked: DecisionAsk[] = [];
    const ctx = {
      session: { title: 'việc', request: null }, signal: new AbortController().signal,
      decide: { ask: (a: DecisionAsk) => (asked.push(a), Promise.resolve({ kind: 'failed' })) },
    };
    const finding = { file: 'a.ts', line: 1, severity: 'major', message: 'lỗi' } as const;
    const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b';
    await stillOpen(ctx as unknown as Parameters<typeof stillOpen>[0], [{ id: 'F1', source: 'review', ...finding }], { text: diff, truncated: false });
    expect(asked[0]?.question).toEqual(EVAL_POINTS['review.finding_resolved']?.question);
    const [example] = parseEvalDataset('review.finding_resolved', JSON.stringify({ expected: true, state: { task: 'việc', finding, diff } }));
    expect(example?.state).toEqual(asked[0]?.state);
  });

  it('AC-14-15: câu hỏi và state của review.same_finding trùng với bước review gửi', async () => {
    const asked: DecisionAsk[] = [];
    const ctx = { signal: new AbortController().signal, decide: { ask: (a: DecisionAsk) => (asked.push(a), Promise.resolve({ kind: 'failed' })) } };
    const [a, b] = [{ file: 'a.ts', line: 1, severity: 'major', message: 'lỗi' }, { file: 'a.ts', line: 4, severity: 'minor', message: 'khác lời' }] as const;
    await samePairs(ctx as unknown as Parameters<typeof samePairs>[0], { findings: [{ source: 'review', ...a }, { source: 'review', ...b }], unsure: [[0, 1]] }, 1, () => 'claude');
    expect(asked[0]?.question).toEqual(EVAL_POINTS['review.same_finding']?.question);
    const [example] = parseEvalDataset('review.same_finding', JSON.stringify({ expected: true, state: { finding_a: { reviewer: 'claude', ...a }, finding_b: { reviewer: 'claude', ...b } } }));
    expect(example?.state).toEqual(asked[0]?.state);
  });

  it('AC-14-15: mọi file evals/decisions/<point>.jsonl đọc được, đủ dòng', () => {
    const files = fs.readdirSync(EVALS).filter((f) => f.endsWith('.jsonl'));
    expect(files.map((f) => f.replace('.jsonl', '')).sort()).toEqual(Object.keys(EVAL_POINTS).sort());
    for (const f of files) {
      const text = fs.readFileSync(path.join(EVALS, f), 'utf8');
      expect(parseEvalDataset(f.replace('.jsonl', ''), text), f).toHaveLength(text.trim().split('\n').length);
    }
  });
});

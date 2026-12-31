// T-07-17: hỏi Jev finding đã xử lý chưa trước vòng review sau (F07 R9). Chế độ, ngưỡng, ngân sách thật: service-decisions; trên engine:
// engine-host/test/review-scenario.
import type { DecisionAsk, DecisionOutcome, EscalateCause, Finding } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { askYes } from '../src/review/ask-yes.ts';
import { filePatch, REVIEW_ASKS, stillOpen } from '../src/review/resolved.ts';

const patch = (file: string, body = '-cũ\n+mới'): string => `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${body}\n`;
const diff = (...files: string[]) => ({ text: `M x (+1 -1)\n\n${files.map((f) => patch(f)).join('')}`, truncated: false });
const finding = (id: string, o: Partial<Finding> = {}): Finding => ({ id, source: 'review', file: 'a.ts', line: 1, severity: 'major', message: `lỗi ${id}`, ...o });
const YES: DecisionOutcome = { kind: 'decided', label: 'yes', source: 'jev', decisionId: 'D' };
const safe = (cause: EscalateCause): DecisionOutcome => ({ kind: 'decided', label: 'no', source: 'default', decisionId: 'D', cause });

function setup(reply: (a: DecisionAsk, i: number) => DecisionOutcome | Promise<DecisionOutcome>) {
  const asked: DecisionAsk[] = [];
  const ctx = {
    session: { title: 'Nút Gửi', request: 'Sửa lề' }, signal: new AbortController().signal,
    decide: { ask: async (a: DecisionAsk) => reply(a, asked.push(a) - 1) },
  } as unknown as Parameters<typeof stillOpen>[0];
  return { ctx, asked };
}
const ids = (fs: readonly Finding[]) => fs.map((f) => f.id);

describe('review.finding_resolved (T-07-17)', () => {
  it('AC-07-08: Jev được quyết và thấy đã xử lý → bỏ khỏi finding đang mở; state gồm yêu cầu, finding, patch của đúng file', async () => {
    const t = setup((a) => (a.subject?.id === 'F1' ? YES : safe('uncertain')));
    const r = await stillOpen(t.ctx, [finding('F1'), finding('F2', { file: 'b.ts' })], diff('a.ts', 'b.ts'));
    expect([ids(r.open), r.left]).toEqual([['F2'], REVIEW_ASKS - 2]);
    expect(t.asked[0]).toMatchObject({ point: 'review.finding_resolved', subject: { type: 'finding', id: 'F1' }, onUncertain: 'safe' });
    expect(t.asked[0]?.state).toEqual([
      { title: 'Task', text: 'Nút Gửi\n\nSửa lề' },
      { title: 'Finding', text: JSON.stringify({ file: 'a.ts', line: 1, severity: 'major', message: 'lỗi F1' }, null, 2), untrusted: true },
      { title: 'Diff', text: patch('a.ts').trimEnd(), untrusted: true },
    ]);
  });

  it('shadow hay không chắc → giữ mọi finding, thứ tự như cũ', async () => {
    const all = [finding('F1', { severity: 'info' }), finding('F2')];
    for (const reply of [() => safe('shadow'), () => safe('uncertain')]) {
      const t = setup(reply);
      expect(ids((await stillOpen(t.ctx, all, diff('a.ts'))).open)).toEqual(['F1', 'F2']);
      expect(t.asked).toHaveLength(2);
    }
  });

  it('AC-07-09: Jev tắt, hết lượt của session, lỗi hay hết giờ → thôi sau câu đầu, giữ mọi finding, vòng này không hỏi gì nữa', async () => {
    const replies = [...(['disabled', 'budget', 'error', 'timeout'] as const).map((cause) => () => safe(cause)), () => Promise.reject(new Error('hỏng'))];
    for (const reply of replies) {
      const t = setup(reply);
      expect(await stillOpen(t.ctx, [finding('F1'), finding('F2')], diff('a.ts'))).toMatchObject({ open: [{ id: 'F1' }, { id: 'F2' }], left: 0 });
      expect(t.asked).toHaveLength(1);
    }
  });

  it('Q-F07-3: tối đa 10 câu mỗi vòng, finding nặng trước; phần còn lại coi như không chắc', async () => {
    const t = setup(() => YES);
    const many = [...Array.from({ length: 11 }, (_, i) => finding(`M${i}`, { severity: 'minor' })), finding('C', { severity: 'critical' })];
    const r = await stillOpen(t.ctx, many, diff('a.ts'));
    expect(t.asked.map((a) => a.subject?.id)).toEqual(['C', ...Array.from({ length: 9 }, (_, i) => `M${i}`)]);
    expect([ids(r.open), r.left]).toEqual([['M9', 'M10'], 0]);
  });

  it('không hỏi: vòng đầu, finding không gắn file, file không đổi trong vòng, phần patch có thể đã bị cắt', async () => {
    const t = setup(() => YES);
    expect(ids((await stillOpen(t.ctx, [finding('F1')], null)).open)).toEqual(['F1']);
    expect(ids((await stillOpen(t.ctx, [finding('F1', { file: null, line: null }), finding('F2', { file: 'c.ts' })], diff('a.ts'))).open)).toEqual(['F1', 'F2']);
    expect(ids((await stillOpen(t.ctx, [finding('F1')], { ...diff('b.ts', 'a.ts'), truncated: true })).open)).toEqual(['F1']);
    expect(t.asked).toEqual([]);
  });

  it('bước bị huỷ trong lúc hỏi câu đầu → không hỏi tiếp', async () => {
    const stop = new AbortController();
    const t = setup(() => (stop.abort(), Promise.reject(new Error('huỷ'))));
    const ask = { point: 'review.finding_resolved', state: [], question: { type: 'noul', instructions: '?' } } as const;
    expect((await askYes({ ...t.ctx, signal: stop.signal }, [ask, ask])).yes).toEqual([false, false]);
    expect(t.asked).toHaveLength(1);
  });
});

describe('filePatch', () => {
  it('đúng tên file, không nhầm file có tên chứa nó; theo cả tên cũ khi đổi tên; dòng trong code giống tiêu đề không đánh lừa', () => {
    const renamed = 'diff --git a/old.ts b/new.ts\nsimilarity index 90%\nrename from old.ts\nrename to new.ts\n--- a/old.ts\n+++ b/new.ts\n@@ -1 +1 @@\n-x\n+y\n';
    const fooled = patch('z.ts', '-- a/a.ts\n+++ b/a.ts');
    const d = { text: `list\n\n${fooled}${patch('src/a.ts')}${patch('a.ts')}${renamed}`, truncated: false };
    expect(filePatch(d, 'a.ts')).toBe(patch('a.ts').trimEnd());
    expect(filePatch(d, 'old.ts')).toBe(renamed.trimEnd());
    expect(filePatch(d, 'new.ts')).toBe(renamed.trimEnd());
    expect(filePatch(d, '.\\src\\a.ts')).toBe(patch('src/a.ts').trimEnd());
    expect(filePatch(d, 'c.ts')).toBeNull();
    expect(filePatch({ text: 'M a.ts (+1 -1)', truncated: false }, 'a.ts')).toBeNull();
  });
});

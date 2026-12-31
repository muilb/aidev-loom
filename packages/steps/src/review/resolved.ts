// Điểm Jev `review.finding_resolved` (F07 R9, T-07-17): trước vòng review sau, hỏi từng finding còn mở xem
// thay đổi của vòng đã xử lý nó chưa. Kết quả chỉ bớt finding khỏi prompt; reviewer vẫn là người chốt
// (02 §10.3). Mọi trường hợp không chắc → giữ trong prompt.
import { type Finding, FINDING_SEVERITIES, type Question } from '@aidev/contracts';
import { normalizeFile, type StepContext } from '@aidev/kernel';
import { askYes, type YesAsk } from './ask-yes.ts';
import type { ReviewDiff } from './prompt.ts';

/** Số lần hỏi Jev tối đa của một vòng review, tính chung mọi loại câu (Q-F07-3). */
export const REVIEW_ASKS = 10;
/** Đúng câu đã đo ở spike S10: ngưỡng 0,9 của ADR-010 chỉ có nghĩa với câu này. */
const RESOLVED_QUESTION: Question = {
  type: 'noul',
  instructions: 'Does the new diff resolve this review finding?',
  criteria: {
    true: 'The problem described by the finding is fixed by the diff',
    false: 'The problem is still present: the diff does not touch it, or the fix is wrong or incomplete',
  },
};

/** 0 = nặng nhất: câu về finding nặng được hỏi trước. */
export const rank = (f: Finding): number => FINDING_SEVERITIES.indexOf(f.severity);

type Asker = Pick<StepContext<unknown>, 'decide' | 'session' | 'signal'>;

/**
 * Phần patch của đúng file `path` (tên trước hoặc sau khi đổi tên); tên viết kiểu nào cũng được, cùng luật với
 * fingerprint. `null` = vòng này không đổi file, hoặc phần đó có thể đã bị cắt.
 */
export function filePatch(diff: ReviewDiff, path: string): string | null {
  const parts = diff.text.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '));
  const file = normalizeFile(path);
  const at = parts.findIndex((p) => {
    const head = p.split(/^@@ /m, 1)[0]?.split('\n').map((l) => l.replace(/\t$/, '')) ?? [];
    return head.includes(`+++ b/${file}`) || head.includes(`--- a/${file}`);
  });
  const found = parts[at];
  return found === undefined || (diff.truncated && at === parts.length - 1) ? null : found.trimEnd();
}

/**
 * Hỏi về finding nặng trước, tối đa `REVIEW_ASKS`. Finding không gắn với file, hay file không đổi trong vòng, thì
 * không hỏi: không có gì để xem. `open`: finding còn phải đưa vào prompt; `left`: số lần còn được hỏi trong vòng này.
 */
export async function stillOpen(
  ctx: Asker, findings: readonly Finding[], roundDiff: ReviewDiff | null,
): Promise<{ open: readonly Finding[]; left: number }> {
  if (roundDiff === null) return { open: findings, left: REVIEW_ASKS };
  const task = [ctx.session.title, ctx.session.request ?? ''].filter((s) => s !== '').join('\n\n');
  const asks = [...findings].sort((a, b) => rank(a) - rank(b)).flatMap((f): { id: string; ask: YesAsk }[] => {
    const patch = f.id === undefined || f.file === null ? null : filePatch(roundDiff, f.file);
    if (f.id === undefined || patch === null) return [];
    const { file, line, severity, message } = f;
    return [{ id: f.id, ask: {
      point: 'review.finding_resolved', question: RESOLVED_QUESTION, subject: { type: 'finding', id: f.id },
      state: [
        { title: 'Task', text: task },
        { title: 'Finding', text: JSON.stringify({ file, line, severity, message }, null, 2), untrusted: true },
        { title: 'Diff', text: patch, untrusted: true },
      ],
    } }];
  }).slice(0, REVIEW_ASKS);
  const { yes, open } = await askYes(ctx, asks.map((a) => a.ask));
  const done = new Set(asks.filter((_, i) => yes[i]).map((a) => a.id));
  return { open: findings.filter((f) => f.id === undefined || !done.has(f.id)), left: open ? REVIEW_ASKS - asks.length : 0 };
}

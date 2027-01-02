// Góp ý PR giả đúng schema `PrFeedbackView` (engine giả, dev + test; T-10-40); engine thật: `service-pr-feedback` (T-10-36).
import { type ApiOutput, type ApiParsedInput, isNewFeedback, type PrFeedbackEntry, type PrFeedbackItem, type PrFeedbackView, type SessionDetail } from '@aidev/contracts';

export const FAKE_PR = 'https://github.example/acme/web/pull/7';
const T0 = Date.UTC(2026, 11, 29, 2);

export function fakeEntry(n: number, item: Partial<PrFeedbackItem> = {}, given: PrFeedbackEntry['given'] = null): PrFeedbackEntry {
  const base = { id: `C_${n}`, contentHash: String(n).padStart(64, '0'), kind: 'comment', author: 'binh', bot: false, prAuthor: false, body: `Góp ý ${n}`, createdAt: T0 + n * 60_000, url: `${FAKE_PR}#c${n}`, resolved: false } as const;
  return { item: { ...base, ...item }, given };
}

const at = (path: string, line: number, outdated = false) => ({ kind: 'line', at: { path, line, diffHunk: '@@ -10,2 +10,3 @@\n const email = form.email;\n+if (!email) return;', outdated, threadId: `T_${line}` } }) as const;

export function fakePrFeedback(latestSessionId: string, patch: Partial<PrFeedbackView> = {}): PrFeedbackView {
  return {
    prUrl: FAKE_PR, latestSessionId, request: 'Thêm validate email', readAt: T0, error: null, foreign: null, runningSessionId: null, rounds: 0,
    reading: { state: 'open', branch: 'aidev/dev/1-validate-email', headSha: 'b'.repeat(40), fork: false, changedAt: T0, approved: 0, changesRequested: 1, hasOlder: false },
    entries: [
      fakeEntry(1, { kind: 'review', reviewState: 'changes_requested', body: 'Thiếu trường hợp email rỗng.' }),
      fakeEntry(2, { ...at('src/form.ts', 12), body: 'Nên báo lỗi thay vì return im lặng.\n<img src="https://example.test/a.png">' }),
      fakeEntry(3, { author: 'chi', body: 'Thêm test cho **tên miền** tiếng Nhật.' }),
      fakeEntry(4, { author: 'lint-bot', bot: true, body: 'Dòng 12 dài quá 120 ký tự.' }),
      fakeEntry(5, { ...at('src/mail.ts', 30, true), author: 'chi', body: 'Đổi tên hàm cho rõ.' }, { sessionId: latestSessionId, changed: false }),
    ],
    target: { newPrReason: null, blockContinue: null, blockNewPr: null },
    ...patch,
  };
}

export interface PrFeedbackHandlerHost {
  handle<N extends 'pr.feedback' | 'pr.feedbackSummary' | 'pr.feedback.refresh' | 'pr.feedback.start'>(name: N, fn: (input: ApiParsedInput<N>) => ApiOutput<N>): void;
}

/** Giao xong thì PR có một session đang sửa, như engine thật. Trả hàm đổi dữ liệu cho test. */
export function registerFakePrFeedback(engine: PrFeedbackHandlerHost, session: SessionDetail, patch: Partial<PrFeedbackView> = {}) {
  let view = fakePrFeedback(session.id, patch);
  const set = (p: Partial<PrFeedbackView>) => void (view = { ...view, ...p });
  engine.handle('pr.feedback', ({ sessionId }) => (sessionId === session.id ? view : null));
  engine.handle('pr.feedbackSummary', () => {
    const { prUrl, latestSessionId, reading, entries, runningSessionId } = view;
    return { items: [{ prUrl, latestSessionId, state: reading?.state ?? null, newCount: entries.filter(isNewFeedback).length, approved: reading?.approved ?? 0, changesRequested: reading?.changesRequested ?? 0, runningSessionId }] };
  });
  engine.handle('pr.feedback.refresh', () => view);
  engine.handle('pr.feedback.start', () => (set({ runningSessionId: session.id, rounds: view.rounds + 1 }), { session }));
  return set;
}

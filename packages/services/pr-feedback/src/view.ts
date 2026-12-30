// `pr.feedback`, `pr.feedbackSummary` (F10 R11–R14; T-10-36): ghép lần đọc đã lưu, góp ý đã giao và các session đã đẩy lên PR. Không
// gọi mạng. PR lấy từ kết quả bước `git.pr`, không lấy từ chữ nào khác (R11).
import {
  type ApiOutput, type Db, isNewFeedback, type PrFeedbackEntry, type PrFeedbackTarget, type PrFeedbackView, PrUrlInputSchema, TERMINAL_STATES,
} from '@aidev/contracts';
import { prSessions, readSessionRow, requireSessionRow, type SessionRow, sessionsWithPr } from '@aidev/kernel';
import type { PrRef, PrStore, PrWatch } from './store.ts';

/** `watch` null = chưa đọc PR này lần nào. */
export type PrTargetPort = (pr: PrRef & { watch: PrWatch | null; runningSessionId: string | null }) => PrFeedbackTarget | Promise<PrFeedbackTarget>;
type Summary = ApiOutput<'pr.feedbackSummary'>['items'][number];

const MAX_ROWS = 500;

export function createPrViews(db: Db, { store, target }: { store: PrStore; target: PrTargetPort }) {
  /** Session sửa chưa kết thúc của PR; mỗi PR có tối đa một (R14). */
  const running = (prUrl: string): string | null =>
    store.fixSessions(prUrl).find((id) => {
      const s = readSessionRow(db, id);
      return s !== undefined && !TERMINAL_STATES.includes(s.state);
    }) ?? null;

  /** PR của session, kèm session đẩy gần nhất lên đó; null = session không có PR do máy này tạo. */
  function prOf(sessionId: string): PrRef | null {
    const { projectId } = requireSessionRow(db, sessionId);
    const prUrl = PrUrlInputSchema.safeParse(sessionsWithPr(db, [sessionId])[0]?.prUrl).data;
    if (prUrl === undefined || projectId === null) return null;
    return { prUrl, projectId, sessionId: prSessions(db, projectId).find((s) => s.prUrl === prUrl)?.id ?? sessionId };
  }

  /** Session gốc của các lần sửa: yêu cầu của session sửa đã gồm góp ý lần trước, dùng lại thì góp ý cũ lặp mãi. */
  function origin(sessionId: string): SessionRow {
    let s = requireSessionRow(db, sessionId);
    while (s.parentId !== null && store.isFix(s.id)) {
      const parent = readSessionRow(db, s.parentId);
      if (!parent) break;
      s = parent;
    }
    return s;
  }

  function entries(watch: PrWatch | null): PrFeedbackEntry[] {
    if (!watch?.reading) return [];
    const given = store.given(watch.prUrl);
    return watch.reading.items.map((item) => {
      const g = given.get(item.id);
      return { item, given: g ? { sessionId: g.sessionId, changed: g.contentHash !== item.contentHash } : null };
    });
  }

  return {
    prOf, origin, running,
    async feedback(sessionId: string): Promise<PrFeedbackView | null> {
      const pr = prOf(sessionId);
      if (!pr) return null;
      const watch = store.get(pr.prUrl);
      const runningSessionId = running(pr.prUrl);
      const { items: _items, ...reading } = watch?.reading ?? { items: [] };
      return {
        prUrl: pr.prUrl, latestSessionId: pr.sessionId, request: origin(pr.sessionId).request ?? '',
        reading: 'state' in reading ? reading : null, entries: entries(watch), readAt: watch?.readAt ?? null, error: watch?.error ?? null, foreign: watch?.foreign ?? null,
        target: await target({ ...pr, watch, runningSessionId }), runningSessionId, rounds: store.fixSessions(pr.prUrl).length,
      };
    },
    /** Mỗi PR một dòng; PR chưa đọc lần nào đứng đầu, rồi PR mới đổi. */
    summary(projectId: string): Summary[] {
      const latest = new Map<string, string>();
      for (const { id, prUrl } of prSessions(db, projectId)) {
        const url = PrUrlInputSchema.safeParse(prUrl).data;
        if (url !== undefined && !latest.has(url)) latest.set(url, id);
      }
      return [...latest].slice(0, MAX_ROWS).map(([prUrl, latestSessionId]) => {
        const watch = store.get(prUrl);
        const r = watch?.reading;
        return {
          at: r?.changedAt ?? Infinity,
          row: {
            prUrl, latestSessionId, state: r?.state ?? null,
            // PR đã gộp hay đã đóng thì không còn gì để giao.
            newCount: r?.state === 'open' ? entries(watch).filter(isNewFeedback).length : 0,
            approved: r?.approved ?? 0, changesRequested: r?.changesRequested ?? 0, runningSessionId: running(prUrl),
          },
        };
      }).sort((a, b) => (a.at === b.at ? 0 : b.at - a.at)).map((x) => x.row);
    },
  };
}
export type PrViews = ReturnType<typeof createPrViews>;

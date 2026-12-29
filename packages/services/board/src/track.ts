// Theo dõi session của thẻ máy này đang giữ (F17 R18, R19, R20, R27; T-17-30): sau mỗi lần session đổi, đọc lại từ DB rồi báo lên thẻ.
import { ApiFailure, type CardBlockCode } from '@aidev/contracts';
import { type KernelServices, readSessionProgress } from '@aidev/kernel';
import type { ClaimLink, Links } from './links.ts';
import type { Outbox } from './outbox.ts';
import { type SessionReport, sessionReport } from './session-report.ts';

const WATCHED = new Set(['session_state', 'step_started', 'step_finished']);
/** Tiến độ của việc tự làm; cũng là tin hỏi trạm mã giữ còn hiệu lực không, vì trạm không ghi bình luận cho tin rỗng. */
const NO_PROGRESS = { step: null, waitingApproval: false, branch: null, commit: null, checks: null, blocked: null };

export function createTrack({ db, bus }: Pick<KernelServices, 'db' | 'bus'>, links: Links, outbox: Outbox, needsLink: (projectId: string, cardId: string) => void) {
  /** Mã giữ → tin đã xếp hàng gần nhất: nhiều event liền nhau thường không đổi gì trên thẻ. */
  const told = new Map<string, string>();

  function read(sessionId: string): SessionReport | null {
    const facts = readSessionProgress(db, sessionId);
    return facts && sessionReport(facts);
  }

  /** Tin không hợp lệ với trạm thì báo "bị chặn" thay cho nó, để thẻ không đứng im mà không ai biết. */
  function send(claim: { cardId: string; claimToken: string }, r: SessionReport): void {
    try {
      outbox.enqueue<typeof r.name>(r.name, { ...claim, ...r.input });
    } catch (err) {
      if (!(err instanceof ApiFailure)) throw err;
      outbox.enqueue('card.progress', { ...claim, ...NO_PROGRESS, blocked: 'report_invalid' satisfies CardBlockCode });
    }
  }

  function report(link: ClaimLink, again = false): void {
    // Kết quả đang chờ gửi: tin nào sau đó cũng tới trạm bằng mã giữ đã hết hiệu lực.
    if (outbox.ending(link.cardId)) return;
    const r = (link.sessionId !== null && read(link.sessionId)) || { name: 'card.progress' as const, input: NO_PROGRESS, needsPrLink: false };
    const body = JSON.stringify(r);
    if (!again && told.get(link.token) === body) return;
    send({ cardId: link.cardId, claimToken: link.token }, r);
    for (const token of told.keys()) if (!links.ofToken(token)) told.delete(token);
    told.set(link.token, body);
    if (r.name === 'card.progress' && r.needsPrLink) needsLink(link.projectId, link.cardId);
  }

  function follow(sessionId: string): void {
    const link = links.ofSession(sessionId);
    if (link) report(link);
  }

  const stop = bus.subscribe((events) => {
    const ids = new Set(events.filter((e) => WATCHED.has(e.type)).map((e) => e.sessionId));
    for (const id of ids) if (id !== null) follow(id);
  });

  return {
    stop, follow,
    /** Mở lại app: báo phần đã đổi mà lần trước chưa kịp xếp hàng. */
    resume: (): void => links.opened().filter((l) => l.sessionId !== null).forEach((l) => report(l)),
    /** Bảng cho thấy thẻ không còn do máy này giữ. Bản sao có thể cũ hơn lần giữ, nên hỏi trạm bằng mã giữ thay vì tự kết luận. */
    recheck: (link: ClaimLink): void => report(link, true),
    needsPrLink(sessionId: string): boolean {
      const r = read(sessionId);
      return r?.name === 'card.progress' && r.needsPrLink;
    },
    /** Nhánh, commit và kết quả check để gửi kèm link PR người dùng dán. */
    work(sessionId: string | null) {
      const { branch, commit, checks } = (sessionId !== null && read(sessionId)?.input) || NO_PROGRESS;
      return { branch, commit, checks };
    },
  };
}
export type Track = ReturnType<typeof createTrack>;

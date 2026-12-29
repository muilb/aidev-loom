// Xin trạm giữ thẻ (F17 R15, INV-24). Ghi mã lệnh trước khi gửi: app tắt hay mất mạng giữa chừng thì lần nối sau gửi lại đúng mã đó, trạm
// trả lại mã giữ cũ. Session đã kịp tạo thì nối lại với thẻ, chưa thì trả thẻ về "Sẵn sàng".
import { createHash } from 'node:crypto';
import type { ApiInput } from '@aidev/contracts';
import { newId, sessionsSince } from '@aidev/kernel';
import { undelivered } from '@aidev/service-station-link';
import { claimed, type Send } from './edits.ts';
import { IS_CLAIM, type Links } from './links.ts';
import type { Outbox } from './outbox.ts';
import type { BoardServices } from './ports.ts';

/** Không thẻ nào có số bản này: lệnh cũ chưa tới trạm thì trạm từ chối, không giữ thẻ mới. */
const NO_REV = Number.MAX_SAFE_INTEGER;

export interface Claim {
  token: string;
  /** Đã ghi xong kết quả của lần xin này. Gọi trong transaction ghi kết quả. */
  settle(): void;
}
interface Asked {
  /** Mã lệnh đã gửi trạm. */
  id: string;
  projectId: string;
  cardId: string;
  at: number;
  /** Dấu của yêu cầu sẽ giao cho agent; rỗng = việc tự làm, không có session. */
  mark: string;
}
const markOf = (request: string): string => createHash('sha256').update(request).digest('hex');

/** Lần xin chưa xong là dòng `board_link` có `asking_mark`, khoá theo mã lệnh; dòng này luôn đã đóng nên không phải một lần giữ. */
export function createClaims({ db, events, now }: BoardServices, links: Links, outbox: Outbox, send: Send, follow: (sessionId: string) => void) {
  /** Lần xin mà app đang chạy tự lo; `recover` không đụng tới. */
  const active = new Set<string>();
  const unfinished = (): Asked[] =>
    db.prepare(`SELECT claim_token AS id, project_id AS projectId, card_id AS cardId, created_at AS at, asking_mark AS mark FROM board_link WHERE NOT ${IS_CLAIM}`)
      .all<Asked>().filter((a) => !active.has(a.id));

  function settle(a: Asked): void {
    active.delete(a.id);
    db.prepare('DELETE FROM board_link WHERE claim_token = ?').run(a.id);
  }

  /** Session đã tạo cho lần xin này mà chưa kịp ghi vào lần giữ. */
  const madeSession = ({ projectId, at, mark }: Asked): string | undefined =>
    sessionsSince(db, projectId, at).find((s) => markOf(s.request) === mark && !links.hasSession(s.id))?.id;

  /** Trạm từ chối thì xong; chưa rõ kết quả thì để lại cho lần nối sau. */
  async function ask(asked: Asked, expectedRev: number): Promise<string> {
    const { id, cardId } = asked;
    active.add(id);
    try {
      return claimed(await send('card.claim', { cardId, expectedRev }, id));
    } catch (err) {
      if (undelivered(err)) active.delete(id);
      else settle(asked);
      throw err;
    }
  }

  function finish(asked: Asked, token: string): void {
    const { id, projectId, cardId } = asked;
    try {
      const sessionId = madeSession(asked);
      events.transact((emit) => {
        settle(asked);
        if (sessionId !== undefined) {
          if (!links.ofToken(token)) links.open({ token, projectId, cardId });
          links.started(token, sessionId);
          return emit({ type: 'board_card_claimed', actor: 'system', payload: { projectId, cardId, sessionId } });
        }
        outbox.enqueue('card.release', { cardId, claimToken: token, reason: 'App tắt trước khi tạo session' });
        links.released({ token, projectId, cardId, sessionId: null }, 'session_not_created');
      });
      // Session đã chạy tiếp từ lúc mở app, trước khi biết nó thuộc thẻ này.
      if (sessionId !== undefined) follow(sessionId);
    } finally {
      active.delete(id);
    }
  }

  /** Kiểm trong lúc giữ lần xin cũ, để `recover` không chen vào trả thẻ. */
  async function checked(again: Asked | undefined, check: () => Promise<void>): Promise<void> {
    if (again) active.add(again.id);
    try {
      await check();
    } catch (err) {
      if (again) active.delete(again.id);
      throw err;
    }
  }

  return {
    /** `check`: việc phải kiểm ngay trước khi xin; ném lỗi thì không xin. */
    async take({ projectId, cardId, expectedRev }: ApiInput<'board.card.start'>, request: string | null, check = (): Promise<void> => Promise.resolve()): Promise<Claim> {
      events.assertWritable();
      // Bấm lại sau lần chưa rõ kết quả: dùng lại mã cũ để nhận lại đúng lần giữ đó.
      const mark = request === null ? '' : markOf(request);
      const again = unfinished().find((a) => a.cardId === cardId && a.mark === mark);
      await checked(again, check);
      const asked = again ?? { id: newId(), projectId, cardId, at: now(), mark };
      if (!again) db.prepare('INSERT INTO board_link (claim_token, asking_mark, project_id, card_id, attempt, created_at, closed_at) VALUES (?, ?, ?, ?, 1, ?, ?)').run(asked.id, mark, projectId, cardId, asked.at, asked.at);
      return { token: await ask(asked, expectedRev), settle: () => settle(asked) };
    },

    /** Vừa hỏi trạm được: gỡ những lần xin còn dang dở. */
    async recover(): Promise<void> {
      await Promise.all(unfinished().map((a) => ask(a, NO_REV).then((token) => finish(a, token)).catch(() => undefined)));
    },
  };
}
export type Claims = ReturnType<typeof createClaims>;

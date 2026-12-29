// Xin trạm giữ thẻ (F17 R15, INV-24). Ghi mã lệnh trước khi gửi: app tắt hay mất mạng giữa chừng thì lần nối sau gửi lại đúng mã đó, trạm
// trả lại mã giữ cũ, và thẻ được trả về "Sẵn sàng" thay vì kẹt ở máy này.
import type { ApiInput } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { claimed, type Send } from './edits.ts';
import { IS_CLAIM, type Links, PENDING } from './links.ts';
import type { Outbox } from './outbox.ts';
import type { BoardServices } from './ports.ts';
import { undelivered } from './problems.ts';

/** Không thẻ nào có số bản này: lệnh cũ chưa tới trạm thì trạm từ chối, không giữ thẻ mới. */
const NO_REV = Number.MAX_SAFE_INTEGER;

export interface Claim {
  token: string;
  /** Đã ghi xong kết quả của lần xin này. Gọi trong transaction ghi kết quả. */
  settle(): void;
}
interface Asked {
  id: string;
  projectId: string;
  cardId: string;
}

/** Lần xin chưa xong là dòng `board_link` có khoá `pending:<mã lệnh>`; dòng này luôn đã đóng nên không phải một lần giữ. */
export function createClaims({ db, events, now }: BoardServices, links: Links, outbox: Outbox, send: Send) {
  /** Lần xin mà app đang chạy tự lo; `recover` không đụng tới. */
  const active = new Set<string>();
  const unfinished = (): Asked[] =>
    db.prepare(`SELECT substr(claim_token, ${PENDING.length + 1}) AS id, project_id AS projectId, card_id AS cardId FROM board_link WHERE NOT ${IS_CLAIM}`)
      .all<Asked>().filter((a) => !active.has(a.id));

  function settle(id: string): void {
    active.delete(id);
    db.prepare('DELETE FROM board_link WHERE claim_token = ?').run(PENDING + id);
  }

  /** Trạm từ chối thì xong; chưa rõ kết quả thì để lại cho lần nối sau. */
  async function ask({ id, cardId }: Asked, expectedRev: number): Promise<string> {
    active.add(id);
    try {
      return claimed(await send('card.claim', { cardId, expectedRev }, id));
    } catch (err) {
      if (undelivered(err)) active.delete(id);
      else settle(id);
      throw err;
    }
  }

  function giveBack({ id, projectId, cardId }: Asked, token: string): void {
    try {
      events.transact(() => {
        outbox.enqueue('card.release', { cardId, claimToken: token, reason: 'App dừng trước khi bắt đầu xong' });
        links.released({ token, projectId, cardId, sessionId: null }, 'session_not_created');
        settle(id);
      });
    } finally {
      active.delete(id);
    }
  }

  return {
    async take({ projectId, cardId, expectedRev }: ApiInput<'board.card.start'>): Promise<Claim> {
      events.assertWritable();
      // Bấm lại sau lần chưa rõ kết quả: dùng lại mã cũ để nhận lại đúng lần giữ đó.
      const again = unfinished().find((a) => a.cardId === cardId);
      const asked = again ?? { id: newId(), projectId, cardId };
      if (!again) db.prepare('INSERT INTO board_link (claim_token, project_id, card_id, attempt, created_at, closed_at) VALUES (?, ?, ?, 1, ?, ?)').run(PENDING + asked.id, projectId, cardId, now(), now());
      return { token: await ask(asked, expectedRev), settle: () => settle(asked.id) };
    },

    /** Vừa hỏi trạm được: gỡ những lần xin còn dang dở. */
    async recover(): Promise<void> {
      await Promise.all(unfinished().map((a) => ask(a, NO_REV).then((token) => giveBack(a, token)).catch(() => undefined)));
    },
  };
}
export type Claims = ReturnType<typeof createClaims>;

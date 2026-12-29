// Hàng chờ gửi tiến độ và kết quả (F17 R18, R25; AC-17-10). Nằm trong `aidev.db` nên còn sau khi tắt app. Mỗi thẻ gửi đúng thứ tự;
// trạm bỏ qua lệnh đã nhận nhờ `command_id`, nên gửi lại bao nhiêu lần cũng được.
import { ApiFailure, type StationCommandInput } from '@aidev/contracts';
import { newId } from '@aidev/kernel';
import { RETRY_MS } from './changes.ts';
import type { ClaimLink, Links } from './links.ts';
import { outgoing, type OutgoingCommand, storedCommand } from './outgoing.ts';
import type { BoardServices } from './ports.ts';

/** Mỗi thẻ báo tiến độ tối đa một lần trong chừng này (R18). */
export const PROGRESS_MS = 5000;
/** Lỗi của đường nối: giữ nguyên hàng chờ, gửi tiếp khi hỏi trạm được. */
const NOT_CONNECTED = new Set(['station_offline', 'station_version', 'not_joined', 'cert_changed', 'cert_not_confirmed']);
/** Lệnh gắn với mã giữ; lệnh sprint, project và lệnh người dùng bấm không đi qua đây. */
export type QueuedName = 'card.progress' | 'card.submit' | 'card.release';
type QueuedInput<N extends QueuedName> = StationCommandInput<N> & { claimToken: string };

interface Row {
  seq: number;
  commandId: string;
  cardId: string;
  body: string;
  tries: number;
}
export type LostBy = 'claim_expired' | 'card_cancelled';
interface Hooks {
  send(commandId: string, command: OutgoingCommand): Promise<unknown>;
  /** Số tin còn chờ vừa đổi. */
  onChange(): void;
  /** Vì sao mã giữ hết hiệu lực, theo bảng máy này đang thấy. */
  lostBy(link: ClaimLink): LostBy;
  /** Mã giữ của thẻ đã hết hiệu lực (R27): trạm ghi kết quả thành bình luận. */
  onExpired(projectId: string, cardId: string, cause: LostBy): void;
}

const isProgress = (body: string): boolean => (JSON.parse(body) as { name: string }).name === 'card.progress';
const tokenOf = (body: string): string => (JSON.parse(body) as { input: { claimToken: string } }).input.claimToken;
const ROW = 'seq, command_id AS commandId, card_id AS cardId, body_json AS body, tries';

function createQueue({ db, now }: Pick<BoardServices, 'db' | 'now'>) {
  const count = (): number => db.prepare('SELECT count(*) AS n FROM board_outbox').get<{ n: number }>()?.n ?? 0;
  let told = count();
  return {
    count,
    /** Kết quả hoặc lần trả thẻ đang chờ gửi. */
    ending: (cardId: string): boolean =>
      db.prepare('SELECT body_json AS body FROM board_outbox WHERE card_id = ?').all<{ body: string }>(cardId).some((r) => !isProgress(r.body)),
    /** Số tin khác lần hỏi trước. */
    changed: (): boolean => told !== (told = count()),
    /** Tin đầu của mỗi thẻ. */
    heads: (): Row[] =>
      db.prepare(`SELECT ${ROW} FROM board_outbox WHERE seq IN (SELECT min(seq) FROM board_outbox GROUP BY card_id) ORDER BY seq`).all<Row>(),
    /** Ghi trước khi gửi: tin đã thử có thể đã tới trạm, nên không được đổi nội dung của nó nữa. */
    tried: (row: Row): void => void db.prepare('UPDATE board_outbox SET tries = tries + 1 WHERE seq = ?').run(row.seq),
    failed: (row: Row, reason: string): void => void db.prepare('UPDATE board_outbox SET last_error = ? WHERE seq = ?').run(reason, row.seq),
    remove: (row: Row): void => void db.prepare('DELETE FROM board_outbox WHERE seq = ?').run(row.seq),
    /** Tiến độ mới thay tiến độ chưa gửi lần nào của cùng thẻ. */
    put(cardId: string, body: string): void {
      const last = db.prepare(`SELECT ${ROW} FROM board_outbox WHERE card_id = ? ORDER BY seq DESC LIMIT 1`).get<Row>(cardId);
      if (last?.tries === 0 && isProgress(last.body) && isProgress(body)) db.prepare('UPDATE board_outbox SET body_json = ? WHERE seq = ?').run(body, last.seq);
      else db.prepare('INSERT INTO board_outbox (command_id, card_id, body_json, created_at) VALUES (?, ?, ?, ?)').run(newId(), cardId, body, now());
    },
  };
}

export function createOutbox(services: Pick<BoardServices, 'db' | 'now'>, links: Links, hooks: Hooks) {
  const queue = createQueue(services);
  /** Thẻ → lúc sớm nhất được gửi tin kế tiếp. */
  const progressAt = new Map<string, number>();
  const retryAt = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let closed = false;

  /** Tin đầu của mỗi thẻ; tin nào chưa tới lượt thì hẹn giờ. */
  function next(): Row | undefined {
    const heads = queue.heads();
    const waits = heads.map((r) => Math.max(retryAt.get(r.cardId) ?? 0, isProgress(r.body) ? (progressAt.get(r.cardId) ?? 0) : 0) - services.now());
    const at = waits.findIndex((w) => w <= 0);
    if (at < 0 && heads.length > 0) wake(Math.min(...waits));
    return heads[at];
  }

  /** `false` = đang không nối được, dừng cả hàng. */
  async function deliver(row: Row): Promise<boolean> {
    queue.tried(row);
    if (isProgress(row.body)) progressAt.set(row.cardId, services.now() + PROGRESS_MS);
    try {
      const command = storedCommand(row.body);
      await hooks.send(row.commandId, command);
      if (command.name !== 'card.progress') links.close(tokenOf(row.body));
      queue.remove(row);
      if (queue.changed()) hooks.onChange();
    } catch (err) {
      return !closed && failed(row, err);
    }
    return true;
  }

  function failed(row: Row, err: unknown): boolean {
    const { code, reason = code } = err instanceof ApiFailure ? err.error : { code: 'internal' };
    if (NOT_CONNECTED.has(reason) || code === 'internal') {
      queue.failed(row, reason);
      if (code === 'internal') retryAt.set(row.cardId, services.now() + (RETRY_MS[Math.min(row.tries, RETRY_MS.length - 1)] ?? 0));
      return code === 'internal';
    }
    const link = reason === 'claim_expired' ? links.ofToken(tokenOf(row.body)) : undefined;
    const cause = link ? hooks.lostBy(link) : 'claim_expired';
    if (link) links.released(link, cause);
    // Trạm đã xem và từ chối: gửi lại cũng vậy, nên bỏ để không chặn các tin sau.
    queue.remove(row);
    if (queue.changed()) hooks.onChange();
    if (link) hooks.onExpired(link.projectId, link.cardId, cause);
    return true;
  }

  async function pump(): Promise<void> {
    if (running || closed) return;
    running = true;
    try {
      if (queue.changed()) hooks.onChange();
      for (let row = next(); row && (await deliver(row)); row = next());
    } finally {
      running = false;
    }
  }

  function wake(delay = 0): void {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(() => void pump().catch(() => wake(RETRY_MS.at(-1))), delay);
    timer.unref();
  }

  return {
    /** Gọi trong transaction của thay đổi mà tin này báo; chỉ gửi sau khi transaction xong. */
    enqueue<N extends QueuedName>(name: N, input: QueuedInput<N>): void {
      queue.put(input.cardId, JSON.stringify({ name, input: outgoing(name, input).input }));
      wake();
    },
    wake: () => wake(),
    count: queue.count, ending: queue.ending,
    close: (): void => ((closed = true), clearTimeout(timer)),
  };
}
export type Outbox = ReturnType<typeof createOutbox>;

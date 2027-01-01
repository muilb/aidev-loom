// Hàng chờ gửi ghi nhớ (F17 R25, R50; AC-17-64), tách khỏi hàng chờ của thẻ để không chặn tiến độ. Nằm trong `aidev.db` nên còn sau khi tắt app;
// trạm bỏ qua `command_id` đã nhận và nhận cùng `noteId` là cùng một ghi nhớ, nên gửi lại bao nhiêu lần cũng chỉ có một bản.
import { ApiFailure, type STATION_NOTE_ERRORS, type StationNote, type StationNoteCommandInput, type StationNoteReply } from '@aidev/contracts';
import { type KernelRouter, newId } from '@aidev/kernel';
import { disconnected, outgoingNote, type OutgoingNote, RETRY_MS, undelivered } from '@aidev/service-station-link';

type Input = StationNoteCommandInput<'note.add'>;
type Refusal = (typeof STATION_NOTE_ERRORS)[number];
interface Row { seq: number; commandId: string; noteId: string; byUser: 0 | 1; tries: number }

export interface NoteOutboxHooks {
  /** Hỏi ngay trước khi gửi: ghi nhớ này còn được rời máy không. Ném lỗi = chưa biết, lát nữa hỏi lại. */
  allowed(noteId: string, byUser: boolean): Promise<boolean>;
  /** `null` = trạm cũ chưa nhận ghi nhớ: giữ nguyên hàng chờ. */
  send(commandId: string, command: OutgoingNote): Promise<StationNoteReply | null>;
  /** Trạm đã có ghi nhớ này. Gọi trong transaction bỏ lệnh khỏi hàng chờ. */
  onSent(noteId: string, byUser: boolean, onStation: StationNote | undefined): void;
  /** Trạm đã xem và không nhận; ghi nhớ vẫn còn ở máy. */
  onRefused(noteId: string, code: Refusal): void;
  /** Số ghi nhớ còn chờ, hay việc trạm cần cập nhật, vừa đổi. */
  onChange(): void;
}

const ROW = 'seq, command_id AS commandId, note_id AS noteId, by_user AS byUser, tries';

function createQueue({ db, now }: Pick<KernelRouter['services'], 'db' | 'now'>) {
  return {
    count: (): number => db.prepare('SELECT count(DISTINCT note_id) AS n FROM board_note_outbox').get<{ n: number }>()?.n ?? 0,
    /** Lệnh đầu của mỗi ghi nhớ. */
    heads: (): Row[] => db.prepare(`SELECT ${ROW} FROM board_note_outbox WHERE seq IN (SELECT min(seq) FROM board_note_outbox GROUP BY note_id) ORDER BY seq`).all<Row>(),
    /** Ghi trước khi gửi: lệnh đã thử có thể đã tới trạm, nên không được đổi nội dung của nó nữa. Trả chữ mới nhất; undefined = lệnh vừa bị huỷ. */
    take: (row: Row) => db.prepare('UPDATE board_note_outbox SET tries = tries + 1 WHERE seq = ? RETURNING input_json AS input, by_user AS byUser').get<{ input: string; byUser: 0 | 1 }>(row.seq),
    failed: (row: Row, reason: string): void => void db.prepare('UPDATE board_note_outbox SET last_error = ? WHERE seq = ?').run(reason, row.seq),
    /** `false` = lệnh đã bị huỷ trong lúc gửi. */
    remove: (row: Row): boolean => db.prepare('DELETE FROM board_note_outbox WHERE seq = ?').run(row.seq).changes > 0,
    has: (noteId: string): boolean => db.prepare('SELECT 1 AS x FROM board_note_outbox WHERE note_id = ?').get(noteId) !== undefined,
    /** Chữ mới thay chữ chưa gửi lần nào của cùng ghi nhớ. Người dùng đã bấm thì mọi lệnh đang chờ của nó là do người dùng. */
    put(noteId: string, input: string, byUser: boolean): void {
      if (byUser) db.prepare('UPDATE board_note_outbox SET by_user = 1 WHERE note_id = ?').run(noteId);
      const changed = db.prepare('UPDATE board_note_outbox SET input_json = ? WHERE note_id = ? AND tries = 0').run(input, noteId).changes;
      if (changed === 0) db.prepare('INSERT INTO board_note_outbox (command_id, note_id, input_json, by_user, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), noteId, input, byUser ? 1 : 0, now());
    },
    /** Lệnh này không được gửi nữa. Người dùng vừa bấm trong lúc hỏi thì giữ lại, hỏi lại theo ý người dùng. */
    drop: (row: Row): void => void db.prepare('DELETE FROM board_note_outbox WHERE note_id = ? AND by_user <= ?').run(row.noteId, row.byUser),
    /** Huỷ mọi lệnh của ghi nhớ, kể cả lệnh đã thử gửi: chữ cũ không được lên trạm nữa. Lần thử trước đã tới trạm thì bản đó ở lại trạm. */
    forget: (noteId: string): void => void db.prepare('DELETE FROM board_note_outbox WHERE note_id = ?').run(noteId),
  };
}

/** Gửi một lệnh và ghi lại kết quả. `stop`: đang không gửi được gì; `later`: trạm cũ, lát nữa hỏi lại. */
function createDelivery(services: Pick<KernelRouter['services'], 'db' | 'now'>, queue: ReturnType<typeof createQueue>, hooks: NoteOutboxHooks) {
  const retryAt = new Map<string, number>();

  function postpone(row: Row): 'next' {
    retryAt.set(row.noteId, services.now() + (RETRY_MS[Math.min(row.tries, RETRY_MS.length - 1)] ?? 0));
    return 'next';
  }
  function refused(row: Row, code: Refusal): 'next' {
    services.db.tx(() => queue.remove(row) && hooks.onRefused(row.noteId, code));
    return 'next';
  }
  function failed(row: Row, err: unknown): 'next' | 'stop' {
    const { code, reason = code } = err instanceof ApiFailure ? err.error : { code: 'internal' as const };
    // Trạm từ chối lệnh vì nội dung sai dạng: gửi lại cũng vậy.
    if (!undelivered(err)) return refused(row, 'invalid_input');
    queue.failed(row, reason);
    // Mất nối: giữ nguyên hàng chờ, gửi tiếp khi nối lại được. Lỗi khác thì thử lại thưa dần, ghi nhớ khác vẫn đi.
    if (disconnected(err)) return 'stop';
    return postpone(row);
  }
  return {
    /** Còn bao lâu nữa tới lượt ghi nhớ này. */
    wait: (row: Row): number => (retryAt.get(row.noteId) ?? 0) - services.now(),
    async send(row: Row, closed: () => boolean): Promise<'next' | 'stop' | 'later'> {
      const allowed = await hooks.allowed(row.noteId, row.byUser === 1).catch(() => null);
      if (closed()) return 'stop';
      // Chưa biết thì hỏi lại ở nhịp thưa nhất, không gửi.
      if (allowed === null) return postpone({ ...row, tries: RETRY_MS.length });
      if (!allowed) return queue.drop(row), 'next';
      const taken = queue.take(row);
      if (taken === undefined) return 'next';
      let command: OutgoingNote;
      try {
        command = outgoingNote('note.add', JSON.parse(taken.input) as Input);
      } catch {
        return refused(row, 'invalid_input');
      }
      try {
        const reply = await hooks.send(row.commandId, command);
        if (closed()) return 'stop';
        if (reply === null) return 'later';
        if (!reply.ok) return refused(row, reply.error.code);
        services.db.tx(() => (queue.remove(row), hooks.onSent(row.noteId, taken.byUser === 1, reply.notes[0])));
        retryAt.delete(row.noteId);
        return 'next';
      } catch (err) {
        return closed() ? 'stop' : failed(row, err);
      }
    },
  };
}

export function createNoteOutbox(services: Pick<KernelRouter['services'], 'db' | 'now'>, hooks: NoteOutboxHooks) {
  const queue = createQueue(services);
  const delivery = createDelivery(services, queue, hooks);
  let told = '';
  let stationOld = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let closed = false;

  function tell(): void {
    const state = `${queue.count()} ${stationOld}`;
    if (told !== (told = state)) hooks.onChange();
  }
  /** Lệnh tới lượt; chưa có cái nào tới lượt thì hẹn giờ. */
  function next(): Row | undefined {
    tell();
    const heads = queue.heads();
    const waits = heads.map(delivery.wait);
    const at = waits.findIndex((w) => w <= 0);
    if (at < 0 && heads.length > 0) wake(Math.min(...waits));
    return heads[at];
  }
  async function pump(): Promise<void> {
    if (running || closed) return;
    running = true;
    try {
      for (let row = next(); row; row = next()) {
        const result = await delivery.send(row, () => closed);
        if (result !== 'stop') stationOld = result === 'later';
        if (result === 'later') wake(RETRY_MS.at(-1));
        if (result !== 'next') break;
      }
    } finally {
      running = false;
      if (!closed) tell();
    }
  }
  function wake(delay = 0): void {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(() => void pump().catch(() => wake(RETRY_MS.at(-1))), delay);
    timer.unref();
  }

  return {
    /** Gọi trong transaction ghi ghi nhớ; chỉ gửi sau khi transaction xong. Chữ sai khuôn hay quá dài sau khi che → ném `invalid_input`. */
    enqueue(input: Input, byUser = false): void {
      queue.put(input.noteId, JSON.stringify(outgoingNote('note.add', input).input), byUser);
      wake();
    },
    forget: queue.forget,
    has: queue.has,
    /** Vừa nối lại được, hoặc trạm vừa được cập nhật. */
    wake: () => wake(),
    /** Số ghi nhớ còn chờ, và trạm có cần cập nhật không. */
    state: () => ({ waiting: queue.count(), stationOld }),
    close: (): void => ((closed = true), clearTimeout(timer)),
  };
}
export type NoteOutbox = ReturnType<typeof createNoteOutbox>;

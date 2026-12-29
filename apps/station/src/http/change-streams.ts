// Đẩy thay đổi cho app đang nghe (plan F17 §5.1): Server-Sent Events, mỗi thay đổi một dòng `data:`, 20 giây một nhịp để biết còn nối.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from '@aidev/adapter-store';
import { authenticate } from '../access/auth.ts';
import { toStationChange } from '../board/view.ts';
import { appendChange, type ChangedItem, readChangedSince } from '../store/changes.ts';
import { readCard } from '../store/cards.ts';
import { takeContactChanges } from '../store/claims.ts';
import { HttpRefusal } from './replies.ts';

const BEAT_MS = 20_000;
/** Số luồng nghe cùng lúc: của một máy (mỗi project đang mở trong app một luồng), và của cả trạm. */
export const STREAM_LIMITS = { device: 8, station: 200 } as const;
/** App không đọc gì suốt chừng này thì cắt; nó tự nối lại và nhận tiếp từ số cuối đã đọc. */
const STALLED_MS = 60_000;
/** Hệ điều hành dò máy còn đó không, để máy bị rút mạng đột ngột không tính là còn nối mãi. */
const KEEP_ALIVE_MS = 60_000;

interface Stream {
  req: IncomingMessage;
  res: ServerResponse;
  projectId: string;
  deviceId: string;
  /** Số thay đổi cuối đã gửi. */
  after: number;
}
interface OpenStream extends Stream {
  /** Đã đọc từ DB mà chưa gửi. */
  queue: ChangedItem[];
  /** Lúc bộ đệm đầy; `null` = đang gửi được. */
  fullSince: number | null;
}

/** "Mất liên lạc" xảy ra khi không có lệnh nào, nên trạm tự ghi một dòng để app khác nhận được (R26). Người và máy là của bên giữ thẻ. */
export function recordContactChanges(db: Db, now: number): void {
  db.tx(() => {
    for (const { cardId, memberId, deviceId, lost } of takeContactChanges(db, now)) {
      const projectId = readCard(db, cardId)?.projectId;
      if (projectId) appendChange(db, { memberId, deviceId }, now, { kind: 'card', projectId, cardId, action: lost ? 'card.lost' : 'card.found' });
    }
  });
}

export class ChangeStreams {
  readonly #streams = new Set<OpenStream>();
  readonly #db: Db;
  readonly #onError: (error: unknown) => void;
  readonly #clock: () => number;
  readonly #timer: NodeJS.Timeout;

  constructor(db: Db, onError: (error: unknown) => void, clock: () => number = Date.now) {
    this.#db = db;
    this.#onError = onError;
    this.#clock = clock;
    this.#timer = setInterval(() => this.beat(), BEAT_MS);
    this.#timer.unref();
  }

  /** Bắt đầu gửi từ sau `after`. Khoá máy đã được kiểm. Quá giới hạn thì từ chối; app tự thử lại sau, với khoảng chờ tăng dần. */
  open(from: Stream): void {
    const mine = [...this.#streams].filter((s) => s.deviceId === from.deviceId);
    // App chỉ nghe mỗi project một luồng, nên luồng cũ là của lần nối trước.
    const replaced = mine.filter((s) => s.projectId === from.projectId);
    if (mine.length - replaced.length >= STREAM_LIMITS.device || this.#streams.size - replaced.length >= STREAM_LIMITS.station) throw new HttpRefusal('too_many_attempts');
    for (const old of replaced) {
      this.#streams.delete(old);
      old.res.destroy();
    }
    const stream: OpenStream = { ...from, queue: [], fullSince: null };
    stream.req.socket.setKeepAlive(true, KEEP_ALIVE_MS);
    stream.res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
    stream.res.write(':\n\n');
    stream.res.on('close', () => this.#streams.delete(stream));
    this.#streams.add(stream);
    this.#guard(() => this.#send(stream));
  }

  /** Gửi mọi thay đổi mới cho các app đang nghe. */
  push(): void {
    for (const stream of this.#streams) this.#guard(() => this.#send(stream));
  }

  /** Một nhịp: ghi nhận các máy còn nối, rồi báo máy nào vừa mất liên lạc. Cũng là lúc nhận ra thay đổi do dòng lệnh ghi. */
  beat(): void {
    for (const stream of this.#streams) {
      if (!this.#allowed(stream)) continue;
      if (stream.fullSince === null) stream.res.write(':\n\n');
      else if (this.#clock() - stream.fullSince > STALLED_MS) stream.res.destroy();
    }
    this.#guard(() => recordContactChanges(this.#db, this.#clock()));
    this.push();
  }

  close(): void {
    clearInterval(this.#timer);
    for (const { res } of this.#streams) res.destroy();
  }

  /** Kiểm lại khoá trước mỗi lần gửi: máy vừa bị thu hồi không nhận thêm gì (AC-17-17). App nối lại thì nhận lỗi `revoked`. */
  #allowed({ req, res }: Stream): boolean {
    try {
      authenticate(this.#db, req, this.#clock());
      return !res.destroyed;
    } catch (e) {
      if (!(e instanceof HttpRefusal)) this.#onError(e);
      res.destroy();
      return false;
    }
  }

  /** Gửi tới khi bộ đệm đầy, chờ app đọc rồi gửi tiếp: phần lỡ lớn tới đâu cũng tới nơi, trạm không giữ hết trong bộ nhớ. */
  #send(stream: OpenStream): void {
    if (stream.fullSince !== null) return;
    if (stream.queue.length === 0) stream.queue = readChangedSince(this.#db, stream.projectId, stream.after).reverse();
    if (stream.queue.length === 0 || !this.#allowed(stream)) return;
    for (let item = stream.queue.pop(); item; item = stream.queue.pop()) {
      const change = toStationChange(this.#db, item, this.#clock());
      stream.after = item.seq;
      if (!change || stream.res.write(`data: ${JSON.stringify(change)}\n\n`)) continue;
      stream.fullSince = this.#clock();
      stream.res.once('drain', () => {
        stream.fullSince = null;
        this.#guard(() => this.#send(stream));
      });
      return;
    }
  }

  /** Lỗi khi đẩy cho một app không được làm hỏng câu trả lời của lệnh, hay luồng của app khác. */
  #guard(run: () => void): void {
    try {
      run();
    } catch (e) {
      this.#onError(e);
    }
  }
}

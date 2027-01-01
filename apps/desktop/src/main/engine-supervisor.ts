// Giữ engine chạy suốt đời app (01 §2 ý 2, F16 R29, T-04-35): engine thoát / `fatal` mà main không yêu cầu dừng → báo
// `EngineConnection` cho mọi cửa sổ, chờ rồi mở engine mới; hết lượt thì chờ người bấm "Thử lại". Cài đúng `EngineLink`
// nên mọi chỗ đang giữ `engine` không đổi. Topic đã đăng ký được gắn lại lên engine mới ngay khi mở, trước `ready`
// (02 §11 "Mất kết nối engine"). Mỗi lần mở lại: tiến trình cũ đã thoát hẳn rồi mới mở cái mới; buộc dừng rồi mà nó vẫn
// sống thì không mở, chờ "Thử lại". Nên không bao giờ có hai engine cùng chạy (cùng DB, cùng khoá audit). Không import
// electron: `spawn` được tiêm vào (test bằng link giả).
import type { ApiInput, ApiName, ApiOutput, AuditKeyring, EngineConnection, Topic, TopicEvent } from '@aidev/contracts';
import type { EngineEnd, EngineLink, EngineReady } from './engine-link.ts';
import type { Log } from './log.ts';

export interface RestartPolicy {
  /** Thời gian chờ trước lần mở lại thứ 1, 2, 3…; hết danh sách = thôi, chờ `restart()`. */
  delaysMs: readonly number[];
  /** Engine chạy được ít nhất chừng này sau `ready` rồi mới chết → không tính là chết liên tiếp. */
  stableMs: number;
}

/** F16 R29: 1 s / 3 s / 10 s, tối đa 3 lần liên tiếp; chạy đủ 60 s thì bộ đếm về 0. */
export const DEFAULT_RESTART_POLICY: RestartPolicy = { delaysMs: [1000, 3000, 10_000], stableMs: 60_000 };

export interface EngineSupervisorOptions {
  /** Mở một engine mới (fork + init với keyring hiện tại). */
  spawn(): EngineLink;
  log: Log;
  policy?: RestartPolicy;
  now?: () => number;
}

export interface EngineSupervisor extends EngineLink {
  connection(): EngineConnection;
  /** Nghe mỗi lần `connection()` đổi; trả hàm huỷ. */
  onConnection(cb: (c: EngineConnection) => void): () => void;
  /** Nút "Thử lại": chỉ khi `down` và đã thôi tự mở lại. `false` = không làm gì. */
  restart(): boolean;
}

interface Registration {
  topic: Topic;
  cb: (events: unknown[]) => void;
  off: () => void;
}

class EngineSupervisorImpl implements EngineSupervisor {
  private link!: EngineLink;
  private conn!: EngineConnection;
  private generation = 0;
  /** Số lần chết liên tiếp (F16 R29). */
  private failures = 0;
  private readyAt: number | null = null;
  /** Giữ qua các lần mở lại engine: engine mở lại thì không còn biết lần nâng trước (F16 R32). */
  private oldDataNotKeptAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopping = false;
  private readonly registrations = new Set<Registration>();
  private readonly listeners = new Set<(c: EngineConnection) => void>();
  private readonly opts: EngineSupervisorOptions;
  private readonly policy: RestartPolicy;
  private readonly now: () => number;

  constructor(opts: EngineSupervisorOptions) {
    this.opts = opts;
    this.policy = opts.policy ?? DEFAULT_RESTART_POLICY;
    this.now = opts.now ?? Date.now;
    this.open();
  }

  /** `ready` / `closed` của engine hiện tại. */
  get ready(): EngineLink['ready'] {
    return this.link.ready;
  }
  get copying(): EngineLink['copying'] {
    return this.link.copying;
  }

  get closed(): EngineLink['closed'] {
    return this.link.closed;
  }

  state(): ReturnType<EngineLink['state']> {
    return this.link.state();
  }

  audit(): ReturnType<EngineLink['audit']> {
    return this.link.audit();
  }

  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>> {
    return this.link.call(name, input);
  }

  /** Đăng ký bền: còn hiệu lực qua các lần mở lại engine, tới khi gọi hàm huỷ. */
  subscribe<T extends Topic>(topic: T, onEvents: (events: TopicEvent<T>[]) => void): () => void {
    const cb = onEvents as (events: unknown[]) => void;
    const reg: Registration = { topic, cb, off: this.link.subscribe(topic, cb) };
    this.registrations.add(reg);
    return () => {
      if (this.registrations.delete(reg)) reg.off();
    };
  }

  setKeyring(keyring: AuditKeyring | null, confirmReset?: string, timeoutMs?: number): ReturnType<EngineLink['setKeyring']> {
    return this.link.setKeyring(keyring, confirmReset, timeoutMs);
  }

  terminate(): Promise<boolean> {
    return this.link.terminate();
  }

  async stop(timeoutMs?: number): Promise<void> {
    this.stopping = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.link.stop(timeoutMs);
    this.emit({ state: 'stopped', generation: this.generation });
  }

  connection(): EngineConnection {
    return this.conn;
  }

  onConnection(cb: (c: EngineConnection) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  restart(): boolean {
    if (this.stopping || this.conn.state !== 'down' || this.conn.restarting) return false;
    this.failures = 0;
    this.opts.log('engine:restart', { generation: this.generation + 1, manual: true });
    // Báo ngay "đang chạy lại" (bấm Thử lại lần nữa không mở thêm engine) trong lúc chờ tiến trình cũ thoát.
    this.emit({ ...this.conn, restarting: true });
    void this.reopen();
    return true;
  }

  /**
   * Chờ tiến trình cũ thoát hẳn rồi mới mở engine mới. Tiến trình cũ không dừng được, hay fork hỏng (đều hiếm) → thôi tự
   * mở lại, chờ "Thử lại".
   */
  private async reopen(): Promise<void> {
    const exited = await this.link.terminate();
    if (this.stopping) return;
    if (!exited) {
      this.opts.log('engine:restart-blocked', { generation: this.generation });
      return this.giveUp();
    }
    try {
      this.open();
    } catch (err) {
      this.opts.log('engine:spawn-error', { message: err instanceof Error ? err.name : 'unknown' });
      this.giveUp();
    }
  }

  /** Đang `down` và thôi tự mở lại: mọi cửa sổ hiện nút "Thử lại" (F16 R29). */
  private giveUp(): void {
    this.emit({ ...this.conn, restarting: false });
  }

  private open(): void {
    const link = this.opts.spawn();
    this.link = link;
    this.generation += 1;
    this.readyAt = null;
    // Gắn lại ngay, cùng lượt chạy với spawn: port chưa xử lý message nào nên không mất push đầu của engine mới.
    for (const reg of this.registrations) reg.off = link.subscribe(reg.topic, reg.cb);
    this.emit({ state: 'starting', generation: this.generation });
    link.ready.then(
      (ready) => this.onReady(link, ready),
      () => undefined,
    );
    void link.copying.then(() => this.onCopying(link));
    void link.closed.then((end) => this.onClosed(link, end));
  }

  private onCopying(link: EngineLink): void {
    if (link === this.link && !this.stopping && this.conn.state === 'starting') this.emit({ ...this.conn, copyingOldData: true });
  }

  private onReady(link: EngineLink, ready: EngineReady): void {
    if (link !== this.link || this.stopping) return;
    this.readyAt = this.now();
    if (ready.oldDataNotKept) this.oldDataNotKeptAt = this.readyAt;
    this.emit({ state: 'ready', generation: this.generation, ...(this.oldDataNotKeptAt === null ? {} : { oldDataNotKeptAt: this.oldDataNotKeptAt }) });
  }

  private onClosed(link: EngineLink, end: EngineEnd): void {
    if (link !== this.link || this.stopping) return;
    if (this.readyAt !== null && this.now() - this.readyAt >= this.policy.stableMs) this.failures = 0;
    const tooNew = end === 'data_too_new';
    // Mở lại bao nhiêu lần cũng vẫn là dữ liệu đó: thôi ngay, không chờ hết lượt (F16 R29).
    const delay = tooNew ? undefined : this.policy.delaysMs[this.failures];
    this.failures += 1;
    const cause = end === 'fatal' || tooNew ? 'fatal' : 'exited';
    const restarting = delay !== undefined;
    this.opts.log('engine:down', { cause, generation: this.generation, failures: this.failures, restarting });
    this.emit({ state: 'down', generation: this.generation, cause, restarting, ...(tooNew ? { problem: 'data_too_new' as const } : {}) });
    if (delay === undefined) return this.opts.log('engine:restart-giveup', { generation: this.generation });
    this.timer = setTimeout(() => {
      this.timer = null;
      this.opts.log('engine:restart', { generation: this.generation + 1, attempt: this.failures });
      void this.reopen();
    }, delay);
  }

  private emit(c: EngineConnection): void {
    this.conn = c;
    for (const cb of [...this.listeners]) {
      try {
        cb(c);
      } catch (err) {
        this.opts.log('engine:connection-listener-error', { message: err instanceof Error ? err.name : 'unknown' });
      }
    }
  }
}

export function superviseEngine(opts: EngineSupervisorOptions): EngineSupervisor {
  return new EngineSupervisorImpl(opts);
}

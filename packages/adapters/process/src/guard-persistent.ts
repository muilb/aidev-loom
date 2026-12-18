// Guard `mode: persistent` (02 §7.3): một process sống suốt session, giao thức JSON-lines qua stdin / stdout.
// Engine gửi `{id, …input}`, guard trả `{id, decision, reason?}`. Timeout, process chết, dòng sai → deny mọi câu
// đang chờ, kill cả cây; câu hỏi sau khởi động lại process (fail-closed, INV-14).
import { spawn, type ChildProcess } from 'node:child_process';
import type { SpawnSpec } from './cmd.ts';
import type { ProcessTree, TreeKiller } from './job-object.ts';

export type GuardVerdict = { decision: 'allow' } | { decision: 'deny'; reason: string };

/** Một dòng trả lời dài hơn chừng này = dòng sai. */
export const GUARD_LINE_MAX_BYTES = 64 * 1024;
/** Lý do deny dài hơn chừng này bị cắt. */
export const GUARD_REASON_MAX_CHARS = 2_000;

export const deny = (reason: string): GuardVerdict => ({ decision: 'deny', reason: reason.slice(0, GUARD_REASON_MAX_CHARS) });

/** `{decision: "allow"|"deny", reason?}`; sai dạng → null. `id` chỉ kiểm khi `expectId` có. */
export function parseVerdict(v: unknown, expectId?: number): GuardVerdict | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (expectId !== undefined && o['id'] !== expectId) return null;
  if (o['reason'] !== undefined && typeof o['reason'] !== 'string') return null;
  if (o['decision'] === 'allow') return { decision: 'allow' };
  if (o['decision'] === 'deny') return deny(typeof o['reason'] === 'string' && o['reason'] ? o['reason'] : 'guard từ chối');
  return null;
}

interface Pending {
  resolve(v: GuardVerdict): void;
  timer: NodeJS.Timeout;
}

export interface PersistentOptions {
  spec: SpawnSpec;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  killer: TreeKiller;
}

/** Một guard persistent. `start` trả khi process đã spawn (hoặc lỗi); `ask` không bao giờ reject. */
export class PersistentGuard {
  private child: ChildProcess | null = null;
  private tree: ProcessTree | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private buf = '';
  private closed = false;

  private readonly name: string;
  private readonly o: PersistentOptions;

  constructor(name: string, o: PersistentOptions) {
    this.name = name;
    this.o = o;
  }

  /** Khởi động (nếu chưa chạy). Lỗi spawn → false; lần `ask` sau thử lại. */
  start(): Promise<boolean> {
    if (this.child) return Promise.resolve(true);
    if (this.closed) return Promise.resolve(false);
    let child: ChildProcess;
    try {
      child = spawn(this.o.spec.file, this.o.spec.args, {
        cwd: this.o.cwd, env: this.o.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: this.o.spec.verbatim, shell: false,
      });
    } catch {
      return Promise.resolve(false);
    }
    this.child = child;
    this.buf = '';
    if (child.pid !== undefined) this.tree = this.o.killer.attach(child.pid);
    child.stdin?.on('error', () => this.fail(child, `guard ${this.name}: không ghi được vào stdin`));
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.onData(child, chunk));
    child.on('exit', () => this.fail(child, `guard ${this.name}: process đã thoát`));
    return new Promise((resolve) => {
      child.once('spawn', () => resolve(true));
      child.once('error', () => {
        this.fail(child, `guard ${this.name}: không khởi động được`);
        resolve(false);
      });
    });
  }

  async ask(input: Readonly<Record<string, unknown>>): Promise<GuardVerdict> {
    if (this.closed) return deny(`guard ${this.name}: session đã đóng`);
    if (!(await this.start())) return deny(`guard ${this.name}: không khởi động được`);
    const child = this.child;
    if (!child?.stdin) return deny(`guard ${this.name}: không khởi động được`);
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.fail(child, `guard ${this.name}: quá thời gian ${this.o.timeoutMs} ms`), this.o.timeoutMs);
      this.pending.set(id, { resolve, timer });
      child.stdin?.write(`${JSON.stringify({ ...input, id })}\n`);
    });
  }

  /** Kill cả cây, deny mọi câu đang chờ; không khởi động lại nữa. */
  close(): void {
    this.closed = true;
    if (this.child) this.fail(this.child, `guard ${this.name}: session đã đóng`);
  }

  private onData(child: ChildProcess, chunk: string): void {
    if (child !== this.child) return;
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (line && !this.onLine(child, line)) return;
    }
    if (Buffer.byteLength(this.buf) > GUARD_LINE_MAX_BYTES) this.fail(child, `guard ${this.name}: dòng trả lời quá dài`);
  }

  /** Dòng hợp lệ → trả lời câu đang chờ cùng `id`; sai → `fail` và trả false. */
  private onLine(child: ChildProcess, line: string): boolean {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      raw = undefined;
    }
    const id = typeof raw === 'object' && raw !== null ? (raw as { id?: unknown }).id : undefined;
    const p = typeof id === 'number' ? this.pending.get(id) : undefined;
    const verdict = p ? parseVerdict(raw, id as number) : null;
    if (!p || !verdict) {
      this.fail(child, `guard ${this.name}: trả lời sai giao thức`);
      return false;
    }
    clearTimeout(p.timer);
    this.pending.delete(id as number);
    p.resolve(verdict);
    return true;
  }

  /** Lỗi của process `child` (bỏ qua nếu đã thay process khác): deny mọi câu đang chờ, kill cây, lần sau khởi động lại. */
  private fail(child: ChildProcess, reason: string): void {
    if (child !== this.child) return;
    this.child = null;
    const tree = this.tree;
    this.tree = null;
    tree?.kill();
    tree?.dispose();
    if (tree === null) child.kill();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(deny(reason));
    }
    this.pending.clear();
  }
}

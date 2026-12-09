/**
 * S2 — chạy guard hook do người dùng viết (02 §7.3 bước 4), fail-closed (INV-14).
 *  - `spawn`: một process mỗi lần gọi tool — đúng contract hiện tại (stdin JSON → exit code / stdout JSON / stderr).
 *  - `persistent` (đề xuất): process sống suốt session, giao thức JSON-lines: mỗi dòng stdin một yêu cầu
 *    `{id, ...input}`, mỗi dòng stdout một trả lời `{id, decision, reason?}`. Timeout / crash / dòng sai → deny và
 *    khởi động lại ở lần sau.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface GuardSpec {
  name: string;
  /** Bỏ trống = mọi tool. */
  tools?: string[];
  /** argv — engine không qua shell (tránh chi phí cmd.exe và quoting). */
  argv: string[];
  timeoutMs: number;
  mode: 'spawn' | 'persistent';
  /** Chỉ cho biến thể đo qua `cmd.exe /c` (quoting của cmd khác quy tắc argv của Node). */
  verbatim?: boolean;
}

export interface GuardInput {
  event: 'pre_tool';
  provider: string;
  tool: string;
  input: unknown;
  paths: string[];
  cwd: string;
  worktree: string;
  sessionId: string;
  projectPath: string;
  readScope: 'worktree' | 'unrestricted';
}

export type GuardVerdict = { decision: 'allow' } | { decision: 'deny'; reason: string };

/** Env allowlist (02 §5) — guard không nhận secret của engine. */
export function guardEnv(src: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const keep = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'LANG', 'PSModulePath'];
  const out: NodeJS.ProcessEnv = {};
  for (const k of Object.keys(src)) if (keep.includes(k.toUpperCase()) || keep.includes(k)) out[k] = src[k];
  out['NoDefaultCurrentDirectoryInExePath'] = '1';
  return out;
}

/** Diễn giải kết quả một lần chạy theo contract 02 §7.3. */
export function interpretResult(code: number | null, stdout: string, stderr: string): GuardVerdict {
  if (code === 2) return { decision: 'deny', reason: stderr.trim() || 'guard trả exit 2' };
  if (code !== 0) return { decision: 'deny', reason: `guard lỗi (exit ${code ?? 'signal'}) — fail-closed` };
  const out = stdout.trim();
  if (out === '') return { decision: 'allow' };
  return parseDecision(out);
}

export function parseDecision(line: string): GuardVerdict {
  try {
    const j = JSON.parse(line) as { decision?: unknown; reason?: unknown };
    if (j.decision === 'allow') return { decision: 'allow' };
    if (j.decision === 'deny') return { decision: 'deny', reason: typeof j.reason === 'string' ? j.reason : 'guard deny' };
  } catch {
    /* rơi xuống */
  }
  return { decision: 'deny', reason: 'guard trả JSON sai — fail-closed' };
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else process.kill(pid, 'SIGKILL');
}

/** Chạy guard một lần (spawn). */
export function runSpawnGuard(g: GuardSpec, input: GuardInput): Promise<GuardVerdict> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: GuardVerdict) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v);
    };
    const opts = { cwd: input.worktree, env: guardEnv(), windowsHide: true, windowsVerbatimArguments: !!g.verbatim };
    const child = spawn(g.argv[0] ?? '', g.argv.slice(1), opts);
    const timer = setTimeout(() => {
      killTree(child.pid);
      finish({ decision: 'deny', reason: `guard ${g.name} quá ${g.timeoutMs} ms — fail-closed` });
    }, g.timeoutMs);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', (e) => finish({ decision: 'deny', reason: `không chạy được guard ${g.name}: ${e.message}` }));
    child.on('close', (code) => finish(interpretResult(code, stdout, stderr)));
    child.stdin.on('error', () => undefined);
    child.stdin.end(JSON.stringify(input));
  });
}

interface Pending {
  resolve: (v: GuardVerdict) => void;
  timer: NodeJS.Timeout;
}

/** Guard sống suốt session (JSON-lines). */
export class PersistentGuard {
  private child: ChildProcessWithoutNullStreams | undefined;
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private readonly spec: GuardSpec;
  private readonly cwd: string;

  constructor(spec: GuardSpec, cwd: string) {
    this.spec = spec;
    this.cwd = cwd;
  }

  private start(): ChildProcessWithoutNullStreams {
    const child = spawn(this.spec.argv[0] ?? '', this.spec.argv.slice(1), { cwd: this.cwd, env: guardEnv(), windowsHide: true });
    child.stdin.on('error', () => undefined);
    child.stderr.resume();
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line));
    const fail = (why: string) => this.failAll(why, child);
    child.on('error', (e) => fail(`không chạy được guard: ${e.message}`));
    child.on('exit', (code) => fail(`guard thoát (exit ${code ?? 'signal'})`));
    this.child = child;
    return child;
  }

  private onLine(line: string): void {
    let id: unknown;
    try {
      id = (JSON.parse(line) as { id?: unknown }).id;
    } catch {
      return this.failAll('guard trả dòng không phải JSON — fail-closed', this.child);
    }
    const p = typeof id === 'number' ? this.pending.get(id) : undefined;
    if (!p) return;
    this.pending.delete(id as number);
    clearTimeout(p.timer);
    p.resolve(parseDecision(line));
  }

  private failAll(reason: string, child: ChildProcessWithoutNullStreams | undefined): void {
    if (child && this.child === child) this.child = undefined;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ decision: 'deny', reason: `${this.spec.name}: ${reason}` });
      this.pending.delete(id);
    }
  }

  /** Khởi động trước (giấu chi phí khởi động khỏi tool call đầu). */
  warm(): void {
    if (!this.child) this.start();
  }

  check(input: GuardInput): Promise<GuardVerdict> {
    const child = this.child ?? this.start();
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ decision: 'deny', reason: `guard ${this.spec.name} quá ${this.spec.timeoutMs} ms — fail-closed` });
        this.stop(); // trạng thái không còn tin được → khởi động lại lần sau
      }, this.spec.timeoutMs);
      this.pending.set(id, { resolve, timer });
      child.stdin.write(JSON.stringify({ id, ...input }) + '\n');
    });
  }

  stop(): void {
    const c = this.child;
    this.child = undefined;
    if (c) killTree(c.pid);
  }
}

/** Chạy các guard khớp tool. `parallel`: chạy song song, vẫn chọn deny đầu tiên theo thứ tự khai báo. */
export async function runGuards(
  guards: GuardSpec[],
  input: GuardInput,
  persistent: Map<string, PersistentGuard>,
  parallel = false,
): Promise<{ verdict: GuardVerdict; guard?: string }> {
  const matching = guards.filter((g) => !g.tools || g.tools.length === 0 || g.tools.includes(input.tool));
  const one = (g: GuardSpec): Promise<GuardVerdict> => {
    if (g.mode === 'spawn') return runSpawnGuard(g, input);
    let pg = persistent.get(g.name);
    if (!pg) persistent.set(g.name, (pg = new PersistentGuard(g, input.worktree)));
    return pg.check(input);
  };
  if (parallel) {
    const all = await Promise.all(matching.map(one));
    const i = all.findIndex((v) => v.decision === 'deny');
    const v = all[i];
    return v ? { verdict: v, guard: matching[i]?.name ?? '?' } : { verdict: { decision: 'allow' } };
  }
  for (const g of matching) {
    const v = await one(g);
    if (v.decision === 'deny') return { verdict: v, guard: g.name };
  }
  return { verdict: { decision: 'allow' } };
}

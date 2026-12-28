// `GuardScriptHost` (02 §7.3 bước 4, plan F06 §2; T-06-24): chạy guard script do người dùng viết. Lõi (T-06-23) gọi
// qua port; port chưa khai trong kernel nên khai tạm ở đây (như `CheckGateway` ở #285), T-06-23 chuyển vào lõi.
// argv không qua shell (.cmd/.bat qua cmd.exe với đối số đã quote, ADR-006), env allowlist, cwd = worktree,
// Job Object kill cả cây khi đóng session. Mọi lỗi → deny (fail-closed, INV-14).
import { type GuardDef, type ProcessRunner, redactSecrets } from '@aidev/contracts';
import { batchSpec, type SpawnSpec } from './cmd.ts';
import { buildChildEnv } from './env.ts';
import { deny, type GuardVerdict, parseVerdict, PersistentGuard } from './guard-persistent.ts';
import { createTreeKiller, type TreeKiller } from './job-object.ts';
import { isBatchFile, resolveExecutable } from './resolve.ts';

export { GUARD_LINE_MAX_BYTES, GUARD_REASON_MAX_CHARS, type GuardVerdict } from './guard-persistent.ts';

/** Phần của guard mà host cần (`match` do lõi lọc). */
export type GuardSpec = Pick<GuardDef, 'name' | 'run' | 'mode' | 'timeout'>;

/** Input gửi guard (02 §7.3): `{event: "pre_tool", provider, tool, input, paths, cwd, worktree, sessionId, projectPath, readScope}`. */
export type GuardInput = Readonly<Record<string, unknown>>;

/** Môi trường chạy guard của session: cwd = worktree; biến env thêm ngoài allowlist (02 §5). */
export interface GuardEnv {
  cwd: string;
  passEnv?: readonly string[];
}

/** Port lõi gọi (plan F06 §2). `ask` không bao giờ reject: lỗi / timeout / JSON sai / guard lạ → deny. */
export interface GuardScriptHost {
  /** Khởi động mọi guard `persistent` của session (chờ spawn tối đa `GUARD_START_MAX_MS`). Không reject. */
  open(sessionId: string, guards: readonly GuardSpec[], env: GuardEnv): Promise<void>;
  ask(sessionId: string, guard: string, input: GuardInput): Promise<GuardVerdict>;
  /** Kill cây mọi guard của session. */
  close(sessionId: string): Promise<void>;
  /** Đóng mọi session (tắt engine). */
  closeAll(): Promise<void>;
}

/** Ngân sách khởi động guard persistent lúc mở session (02 §7.3 NFR). */
export const GUARD_START_MAX_MS = 1_000;
/** Exit code của `spawn` = deny (02 §7.3). */
export const GUARD_DENY_EXIT = 2;
/** stdout / stderr tối đa của guard `spawn`. */
const SPAWN_MAX_OUTPUT = 64 * 1024;

export interface GuardHostOptions {
  /** Env của engine (nguồn để lọc). Mặc định `process.env`. */
  parentEnv?: Readonly<Record<string, string | undefined>>;
  /** Chạy guard `spawn` (mặc định `createProcessRunner()` của package, truyền từ engine-host). */
  processRunner: ProcessRunner;
  treeKiller?: TreeKiller;
}

interface SessionGuards {
  env: GuardEnv;
  specs: Map<string, GuardSpec>;
  persistent: Map<string, PersistentGuard>;
}

const clean = (s: string): string => redactSecrets(s.trim());

/** Kết quả guard `spawn`: exit 0 + rỗng → allow; exit 0 + JSON verdict; exit 2 → deny (lý do = stderr); còn lại → deny. */
export async function askSpawn(runner: ProcessRunner, g: GuardSpec, env: GuardEnv, input: GuardInput): Promise<GuardVerdict> {
  const [command = '', ...args] = g.run;
  const r = await runner.run({
    command, args, cwd: env.cwd, timeoutMs: g.timeout * 1000, stdin: `${JSON.stringify(input)}\n`, maxOutputBytes: SPAWN_MAX_OUTPUT,
    ...(env.passEnv ? { passEnv: env.passEnv } : {}),
  });
  if (r.outcome === 'timeout') return deny(`guard ${g.name}: quá thời gian ${g.timeout} s`);
  if (r.outcome !== 'exited') return deny(`guard ${g.name}: ${r.outcome}${r.error ? ` (${clean(r.error)})` : ''}`);
  if (r.exitCode === GUARD_DENY_EXIT) return deny(clean(r.stderr) || `guard ${g.name} từ chối`);
  if (r.exitCode !== 0) return deny(`guard ${g.name}: exit ${r.exitCode}`);
  const out = r.stdout.trim();
  if (!out) return { decision: 'allow' };
  let raw: unknown;
  try {
    raw = JSON.parse(out);
  } catch {
    return deny(`guard ${g.name}: output không phải JSON`);
  }
  const v = parseVerdict(raw);
  if (!v) return deny(`guard ${g.name}: output sai giao thức`);
  return v.decision === 'deny' ? deny(clean(v.reason)) : v;
}

/** argv → lệnh spawn: tên lệnh resolve tuyệt đối theo PATH đã lọc (không theo cwd); .cmd/.bat qua cmd.exe. */
function spawnSpec(run: readonly string[], env: Record<string, string>, parentEnv: Readonly<Record<string, string | undefined>>): SpawnSpec {
  const [command = '', ...args] = run;
  const file = resolveExecutable(command, env);
  return isBatchFile(file) ? batchSpec(file, args, parentEnv) : { file, args, verbatim: false };
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    void p.then((v) => {
      clearTimeout(t);
      resolve(v);
    });
  });
}

export function createGuardScriptHost(opts: GuardHostOptions): GuardScriptHost {
  const parentEnv = opts.parentEnv ?? process.env;
  const killer = opts.treeKiller ?? createTreeKiller();
  const sessions = new Map<string, SessionGuards>();

  const persistentOf = (g: GuardSpec, env: GuardEnv): PersistentGuard | string => {
    const childEnv = buildChildEnv(parentEnv, env.passEnv ? { passEnv: env.passEnv } : {});
    try {
      return new PersistentGuard(g.name, { spec: spawnSpec(g.run, childEnv, parentEnv), cwd: env.cwd, env: childEnv, timeoutMs: g.timeout * 1000, killer });
    } catch (e) {
      return clean(e instanceof Error ? e.message : String(e));
    }
  };
  const close = (sessionId: string): Promise<void> => {
    const s = sessions.get(sessionId);
    sessions.delete(sessionId);
    for (const g of s?.persistent.values() ?? []) g.close();
    return Promise.resolve();
  };

  return {
    async open(sessionId, guards, env) {
      await close(sessionId);
      const s: SessionGuards = { env, specs: new Map(guards.map((g) => [g.name, g])), persistent: new Map() };
      sessions.set(sessionId, s);
      const starts: Promise<boolean>[] = [];
      for (const g of guards) {
        if (g.mode !== 'persistent') continue;
        const pg = persistentOf(g, env);
        if (typeof pg === 'string') continue; // không resolve được lệnh → `ask` deny
        s.persistent.set(g.name, pg);
        starts.push(pg.start());
      }
      await withTimeout(Promise.all(starts), GUARD_START_MAX_MS, []);
    },
    async ask(sessionId, guard, input) {
      const s = sessions.get(sessionId);
      const g = s?.specs.get(guard);
      if (!s || !g) return deny(`guard ${guard}: chưa mở cho session`);
      if (g.mode === 'spawn') return askSpawn(opts.processRunner, g, s.env, input);
      const pg = s.persistent.get(guard);
      if (!pg) return deny(`guard ${guard}: không khởi động được`);
      const v = await pg.ask(input);
      return v.decision === 'deny' ? deny(clean(v.reason)) : v;
    },
    close,
    async closeAll() {
      await Promise.all([...sessions.keys()].map(close));
    },
  };
}

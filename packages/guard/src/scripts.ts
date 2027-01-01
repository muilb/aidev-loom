// Bước 4 của chuỗi kiểm tra (02 §7.3, ADR-002 lớp d; T-06-23): guard script của người dùng, lấy từ snapshot của session
// (INV-04), chạy tuần tự theo thứ tự khai báo, dừng ở deny đầu tiên. `allow` chỉ cho qua đúng guard đó; lớp này không bao
// giờ trả `allow` cho provider. Mọi thứ không phải `allow` hợp lệ (lỗi, quá giờ, sai dạng, chưa mở, thiếu port) → deny (INV-14).
import { type GuardDef, redactSecrets, type ToolGuardDecision, type TrustDiff } from '@aidev/contracts';

/** Phần của guard mà host cần (`match` do lõi lọc). */
export type GuardSpec = Pick<GuardDef, 'name' | 'run' | 'mode' | 'timeout'>;
export type GuardInput = Readonly<Record<string, unknown>>;
export type GuardVerdict = { decision: 'allow' } | { decision: 'deny'; reason: string };

/** Port chạy guard script (cài ở `adapters/process`, `engine-host` nối). Lõi không tin port: xem `verdictOf`. */
export interface GuardScriptHost {
  /** Khởi động guard `persistent` của session (≤ 1 s); mở lại = đóng bản cũ. */
  open(sessionId: string, guards: readonly GuardSpec[], env: { cwd: string }): Promise<void>;
  ask(sessionId: string, guard: string, input: GuardInput): Promise<GuardVerdict>;
  close(sessionId: string): Promise<void>;
}

/** Guard trong snapshot. `source: 'app'` = Settings › Bảo mật; vắng = khai trong `.aidev/`, phải được tin cậy (INV-21); `file` = file khai nó, vắng = `guards.yaml`. */
export type SnapshotGuard = GuardDef & { source?: 'app'; file?: string };

/** So guard `.aidev/` với tập đã tin cậy của snapshot (INV-21; `service-config`): diff lệnh chưa tin cậy, null = đủ. */
export type GuardTrust = (req: { snapshotHash: string; projectId: string; guards: readonly SnapshotGuard[] }) => TrustDiff | null;

export interface SessionGuardsOptions {
  sessionId: string;
  projectId: string;
  snapshotHash: string;
  /** Guard trong snapshot; `null` = snapshot không ghi → dùng `appGuards` hiện hành, không có thì từ chối. */
  guards: readonly SnapshotGuard[] | null;
  appGuards?: (() => readonly GuardDef[]) | undefined;
  host?: GuardScriptHost | undefined;
  trust?: GuardTrust | undefined;
  /** cwd của guard = worktree thật (chat: thư mục project). */
  cwd: string;
  projectPath: string;
  onError?: ((err: unknown) => void) | undefined;
}

export interface GuardCall {
  provider: string;
  tool: string;
  input: unknown;
  /** Đường dẫn đã resolve ở bước 1–3. */
  paths: readonly string[];
  readScope: string;
}

/** Guard của một lần chạy session (từ lúc vào `running` tới lúc rời). */
export interface SessionGuards {
  /** Kiểm tin cậy rồi mở guard, một lần. Trả diff khi có lệnh chưa tin cậy: không guard nào chạy, lượt agent không được chạy. */
  prepare(): Promise<TrustDiff | null>;
  untrusted(): TrustDiff | null;
  /** Hạn cho một lần `ask` khi mọi guard đều khớp (giây), gọi sau `prepare`; 0 = không có guard. */
  timeoutSec(): number;
  ask(call: GuardCall): Promise<ToolGuardDecision>;
  close(): void;
}

/** Biên lõi chờ thêm ngoài `timeout` của guard (host tự hết giờ trước; đây là chốt cuối khi host treo). */
export const GUARD_GRACE_MS = 2_000;
const REASON_MAX = 2_000;

const text = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const block = (reason: string, guard?: string): ToolGuardDecision =>
  ({ decision: 'deny', rule: 'guard', reason: redactSecrets(reason).slice(0, REASON_MAX), ...(guard ? { guard } : {}) });

async function within<T>(run: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`quá thời gian ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([run(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Lý do deny, hoặc null = guard này cho qua. */
async function verdictOf(name: string, timeoutMs: number, ask: () => Promise<unknown>): Promise<string | null> {
  try {
    const v = (await within(ask, timeoutMs)) as { decision?: unknown; reason?: unknown } | null | undefined;
    if (v?.decision === 'allow') return null;
    if (v?.decision !== 'deny') return `guard ${name}: trả lời sai định dạng`;
    return typeof v.reason === 'string' && v.reason ? v.reason : `guard ${name} từ chối`;
  } catch (err) {
    return `guard ${name} lỗi: ${text(err)}`;
  }
}

export function createSessionGuards(o: SessionGuardsOptions): SessionGuards {
  let guards: readonly SnapshotGuard[] = [];
  /** Khác null → chặn mọi lần gọi tool. Chỉ `start` xong trọn mới gỡ. */
  let refused: string | null = 'guard của session chưa khởi động';
  let closed = false;
  let untrusted: TrustDiff | null = null;
  let ready: Promise<TrustDiff | null> | undefined;
  // Guard cấp app và guard `.aidev/` có thể trùng tên: khoá phía host kèm số thứ tự để không cái nào thay được cái kia.
  const keyOf = (i: number): string => `${guards[i]?.name ?? ''}#${i + 1}`;

  const start = async (): Promise<TrustDiff | null> => {
    const list = o.guards ?? o.appGuards?.().map((g): SnapshotGuard => ({ ...g, source: 'app' }));
    if (!list) throw new Error('snapshot không ghi guard và không đọc được guard cấp app');
    const project = list.filter((g) => g.source !== 'app');
    if (project.length > 0) {
      if (!o.trust) throw new Error('chưa nối phần kiểm tin cậy lệnh');
      untrusted = o.trust({ snapshotHash: o.snapshotHash, projectId: o.projectId, guards: project });
      if (untrusted) return untrusted;
    }
    if (list.length > 0) {
      const host = o.host;
      if (!host) throw new Error('chưa nối GuardScriptHost');
      guards = list;
      const specs = list.map(({ run, mode, timeout }, i): GuardSpec => ({ name: keyOf(i), run, mode, timeout }));
      await within(() => host.open(o.sessionId, specs, { cwd: o.cwd }), GUARD_GRACE_MS);
    }
    refused = null;
    return null;
  };

  return {
    prepare: () =>
      (ready ??= start().catch((err: unknown) => {
        refused = `không chạy được guard: ${text(err)}`;
        o.onError?.(new Error(`kernel: session ${o.sessionId}: ${refused}`));
        return null;
      })),
    untrusted: () => untrusted,
    timeoutSec: () => guards.reduce((sum, g) => sum + g.timeout + GUARD_GRACE_MS / 1000, 0),
    async ask({ provider, tool, input, paths, readScope }) {
      if (closed) return block('session đã dừng');
      if (refused !== null) return block(refused);
      const payload: GuardInput = {
        event: 'pre_tool', provider, tool, input, paths, cwd: o.cwd, worktree: o.cwd, sessionId: o.sessionId, projectPath: o.projectPath, readScope,
      };
      for (const [i, g] of guards.entries()) {
        const only = g.match?.tools;
        if (only?.length && !only.includes(tool)) continue;
        const reason = await verdictOf(g.name, g.timeout * 1000 + GUARD_GRACE_MS, async () => o.host?.ask(o.sessionId, keyOf(i), payload));
        if (reason !== null) return block(reason, g.name);
      }
      return { decision: 'pass' };
    },
    close() {
      closed = true;
      if (guards.length > 0) void o.host?.close(o.sessionId).catch((err: unknown) => o.onError?.(err));
    },
  };
}

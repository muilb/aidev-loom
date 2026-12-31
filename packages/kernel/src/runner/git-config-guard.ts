// Chặn agent đổi cấu hình git dùng chung (T-10-08; contracts `workspace-pin.ts`, review #225, #234, #245): mỗi lượt agent
// của session có worktree được bọc: chụp khoá cấu hình git nguy hiểm ngay trước lượt (lưu ở `workspace_json.gitConfig`),
// lượt xong (process agent đã dừng) → so và khôi phục config repo trước mọi lệnh git khác của engine. Có thay đổi, hay
// không chụp / so được (vd hơn 512 khoá nguy hiểm trong một file: fail-closed) → bước `failed: workspace_error`, lý do
// `git_config_changed` / `git_config_unchecked`, kết quả có cấu trúc ở `step_runs.output_json.gitConfig`.
import {
  GIT_CONFIG_ERROR_MESSAGE_MAX, GitConfigFailureOutputSchema, WorkspaceInfoSchema, type GitConfigEnforceResult, type GitConfigErrorCause,
  type GitConfigFailureOutput, type GitConfigSnapshot, type WorkspaceInfo,
} from '@aidev/contracts';
import type { Emit } from '../events/index.ts';
import type { KernelServices } from '../services.ts';
import type { SessionWorktreePort } from '../session/runtime.ts';
import { transitionIn } from '../session/transition.ts';
import { finishStepRun, readStepRun, type StepRunRow } from './step-runs.ts';
import type { AgentGateway } from './step-type.ts';

/** Vì sao bước bị dừng: agent đổi cấu hình git, hoặc không kiểm được (chụp / so lỗi, vượt trần). */
export interface GitConfigFailure {
  cause: GitConfigErrorCause;
  message: string;
  /** Kết quả so (khi so được). */
  result?: GitConfigEnforceResult;
}

export interface GitConfigGuard {
  /**
   * Bọc gateway agent của bước: chụp trước mỗi lượt, so sau lượt; có lỗi → lượt trả `ok: false`, `failure()` có giá trị. Các lượt cùng lúc
   * (T-07-21) dùng chung một ảnh chụp: chụp trước lượt đầu, so sau lượt cuối, vì chụp giữa chừng có thể lấy phải cấu hình đã bị đổi.
   */
  wrap(agents: AgentGateway): AgentGateway;
  /**
   * Trước bước: còn ảnh chụp chưa so (engine dừng giữa lượt agent, tắt engine) → so lại ngay, trước khi bước chạy bất cứ
   * lệnh git nào. Trả lỗi nếu có.
   */
  pending(): Promise<GitConfigFailure | null>;
  failure(): GitConfigFailure | null;
}

const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Mô tả cho dev (không chứa bí mật: khoá đã che subsection URL, không có giá trị). */
function describe(r: GitConfigEnforceResult): string {
  const all = r.changes.every((c) => c.restored);
  const keys = r.changes.slice(0, 10).map((c) => `${c.scope === 'global' ? '(toàn cục) ' : ''}${c.key || c.file}`).join(', ');
  const more = r.changes.length > 10 || r.truncated ? ', …' : '';
  return `Agent đổi cấu hình git trong lúc chạy (${all ? 'đã khôi phục' : 'chưa khôi phục hết, dev cần tự xem'}): ${keys}${more}`;
}

function readInfo(services: KernelServices, sessionId: string): WorkspaceInfo | null {
  const row = services.db.prepare('SELECT workspace_json AS ws FROM sessions WHERE id = ?').get<{ ws: string | null }>(sessionId);
  return row?.ws ? WorkspaceInfoSchema.parse(JSON.parse(row.ws)) : null;
}

/** Ghi (hoặc gỡ, `null`) ảnh chụp đang chờ so vào `workspace_json.gitConfig`. */
export function storeSnapshot(services: KernelServices, sessionId: string, snap: GitConfigSnapshot | null): void {
  const info = readInfo(services, sessionId);
  if (!info) return;
  const { gitConfig: _old, ...rest } = info;
  const next = WorkspaceInfoSchema.parse(snap === null ? rest : { ...rest, gitConfig: snap });
  services.db.prepare('UPDATE sessions SET workspace_json = ? WHERE id = ?').run(JSON.stringify(next), sessionId);
}

/** Một giá trị dùng chung cho các lượt cùng lúc: `open` trước lượt đầu, `close` sau lượt cuối. Lượt tới lúc đang `close` thì chờ xong rồi mới `open` lại. */
function shared<T>(open: () => Promise<T>, close: (v: T) => Promise<void>) {
  let running = 0;
  let value: Promise<T> | null = null;
  let closing: Promise<void> | null = null;
  const end = async (v: Promise<T>): Promise<void> => {
    try {
      await close(await v);
    } finally {
      value = closing = null;
    }
  };
  return {
    async use<R>(fn: (v: T) => Promise<R>): Promise<R> {
      // Từ lúc thấy không còn `closing` tới `running++` không được `await`.
      while (closing) await closing;
      running++;
      const mine = (value ??= open());
      try {
        return await fn(await mine);
      } finally {
        running--;
        if (running === 0) await (closing = end(mine));
      }
    },
  };
}

export function createGitConfigGuard(d: { services: KernelServices; port: SessionWorktreePort; sessionId: string; ws: WorkspaceInfo }): GitConfigGuard {
  const { services, port, sessionId } = d;
  let failed: GitConfigFailure | null = null;
  const pinned = (): { path: string; gitDir: string } => {
    if (d.ws.gitDir === undefined) throw new Error('workspace_json thiếu gitDir: không chụp được cấu hình git');
    return { path: d.ws.path, gitDir: d.ws.gitDir };
  };

  /** So với ảnh chụp (không nhận `signal`: lượt bị huỷ vẫn phải khôi phục). Ảnh chụp chỉ gỡ khi so xong. */
  const enforce = async (snapshot: GitConfigSnapshot): Promise<GitConfigFailure | null> => {
    let result: GitConfigEnforceResult;
    try {
      result = await port.enforceConfig({ ...pinned(), snapshot });
    } catch (err) {
      return { cause: 'git_config_unchecked', message: `Không so được cấu hình git sau lượt agent: ${errMessage(err)}` };
    }
    // Đã khôi phục những gì khôi phục được; chạy tiếp (resume) = chụp lại (contracts `PinnedGitWorkspacePort`).
    storeSnapshot(services, sessionId, null);
    return result.changes.length === 0 ? null : { cause: 'git_config_changed', message: describe(result), result };
  };

  /** null = lượt không được chạy: chụp lỗi, hoặc lần so trước đã có lỗi. */
  const capture = async (): Promise<GitConfigSnapshot | null> => {
    if (failed) return null;
    let snapshot: GitConfigSnapshot;
    try {
      snapshot = await port.captureConfig(pinned());
    } catch (err) {
      failed = { cause: 'git_config_unchecked', message: `Không chụp được cấu hình git trước lượt agent: ${errMessage(err)}` };
      return null;
    }
    storeSnapshot(services, sessionId, snapshot);
    return snapshot;
  };

  const shot = shared(capture, async (snapshot) => {
    if (snapshot) failed = await enforce(snapshot);
  });

  const stop = (agent: Awaited<ReturnType<AgentGateway['run']>>['agent']) => ({
    ok: false as const, code: 'internal' as const, message: failed?.message ?? '', agent: agent ?? null,
  });

  return {
    wrap(agents) {
      return {
        noteRateLimited: (agent, waitMs) => agents.noteRateLimited(agent, waitMs),
        plugin: (command) => agents.plugin?.(command) ?? Promise.resolve(null),
        previous: (role) => agents.previous?.(role) ?? Promise.resolve(null),
        model: (role) => agents.model?.(role) ?? Promise.resolve(null),
        fallback: (role, reason, images) => agents.fallback?.(role, reason, images) ?? Promise.resolve(null),
        async run(req) {
          const res = await shot.use((snapshot) => (snapshot ? agents.run(req) : Promise.resolve(null)));
          return failed || !res ? stop(res?.agent ?? null) : res;
        },
      };
    },
    async pending() {
      const snap = readInfo(services, sessionId)?.gitConfig;
      if (snap === undefined) return null;
      failed = await enforce(snap);
      return failed;
    },
    failure: () => failed,
  };
}

/**
 * Bước dừng vì cấu hình git (trong transaction của người gọi): step run `failed: workspace_error`, kết quả so ở
 * `output_json.gitConfig` (bước hội thoại: thêm vào trạng thái hội thoại, step run vẫn mở), session `failed: workspace_error`
 * resumable (dev xem rồi chạy tiếp = chụp lại, hoặc huỷ).
 */
export function settleGitConfigFailure(
  services: KernelServices, emit: Emit, s: { sessionId: string; sr: StepRunRow; loop: boolean; output: unknown; failure: GitConfigFailure },
): void {
  const extra = failureOutput(s.failure);
  const cause = extra.gitConfigError.cause;
  if (s.loop) {
    const cur = readStepRun(services.db, s.sr.id)?.outputJson;
    const merged = { ...(cur ? (JSON.parse(cur) as Record<string, unknown>) : {}), ...extra };
    services.db.prepare('UPDATE step_runs SET output_json = ? WHERE id = ?').run(JSON.stringify(merged), s.sr.id);
  } else {
    const base = s.output !== null && typeof s.output === 'object' && !Array.isArray(s.output) ? (s.output as Record<string, unknown>) : {};
    finishStepRun(services, emit, s.sr, 'failed', { reason: 'workspace_error', output: { ...base, ...extra } });
  }
  transitionIn(services, emit, s.sessionId, 'failed', {
    reason: 'workspace_error', resumable: true, from: ['running'], detail: { stepReason: 'workspace_error', cause },
  });
}

/**
 * Phần `{gitConfig?, gitConfigError}` ghi vào `output_json`, đã parse bằng `GitConfigFailureOutputSchema` (contracts, #290).
 * Kết quả so từ port không hợp schema → không ghi kết quả đó; ghi `git_config_unchecked` kèm lý do (vẫn fail-closed).
 */
export function failureOutput(failure: GitConfigFailure): GitConfigFailureOutput {
  const message = (m: string): string => m.slice(0, GIT_CONFIG_ERROR_MESSAGE_MAX) || 'Không rõ lỗi cấu hình git';
  const parsed = GitConfigFailureOutputSchema.safeParse({
    ...(failure.result ? { gitConfig: failure.result } : {}),
    gitConfigError: { cause: failure.cause, message: message(failure.message) },
  });
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(gốc)'}: ${i.message}`).join('; ');
  return { gitConfigError: { cause: 'git_config_unchecked', message: message(`Kết quả so cấu hình git không hợp lệ, không ghi: ${issues}`) } };
}

// @aidev/service-session-views (git-config-failure) — `session.gitConfigFailure` (F10 R2b, T-10-17): vì sao bước dừng vì cấu hình
// git, đọc từ `step_runs.output_json` do lõi ghi (`git-config-guard.ts`). Che secret và cắt về trần bằng
// `gitConfigFailureView` của contracts; đường dẫn worktree không đưa ra UI (thay bằng `<worktree>`).
import {
  ApiFailure, GitConfigFailureOutputSchema, apiError, redactSecrets, gitConfigFailureView,
  type ApiOutput, type ApiParsedInput, type GitConfigFailureOutput, type StepRunState,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

const SQL = `SELECT r.id, r.step_id AS stepId, r.state, r.reason, r.output_json AS out,
    s.state AS sessionState, s.state_reason AS sessionReason, json_extract(s.workspace_json, '$.path') AS worktree
  FROM sessions s LEFT JOIN step_runs r ON r.session_id = s.id AND (?1 IS NULL OR r.id = ?1)
  WHERE s.id = ?2 ORDER BY r.id DESC LIMIT 1`;

interface Row {
  id: string | null;
  stepId: string;
  state: StepRunState;
  reason: string | null;
  out: string | null;
  sessionState: string;
  sessionReason: string | null;
  worktree: string | null;
}

/**
 * Hàm thay đường dẫn worktree trong chữ bất kỳ: không phân biệt hoa thường, `/` hay `\` (kể cả `\\` trong chuỗi đã
 * escape), và dạng `/d/…` của Git Bash. Thư mục bên cạnh có tên dài hơn thì giữ nguyên.
 */
function worktreeMask(worktree: string | null): (text: string) => string {
  const parts = worktree?.split(/[\\/]+/).filter((p) => p !== '') ?? [];
  if (parts.length < 2) return (text) => text;
  const [first = '', ...rest] = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const root = /^[a-z]:$/i.test(first) ? `(?:${first}|[\\\\/]${first[0]})` : `[\\\\/]?${first}`;
  const re = new RegExp(`${[root, ...rest].join('[\\\\/]+')}(?![\\p{L}\\p{N}_-])`, 'giu');
  return (text) => text.replace(re, '<worktree>');
}

/** Che ở mọi trường chữ, TRƯỚC khi contracts cắt: cắt trước có thể để lại nửa đường dẫn. `file` / `key` contracts không che. */
function masked(o: GitConfigFailureOutput, mask: (text: string) => string): GitConfigFailureOutput {
  const { gitConfig, gitConfigError: e } = o;
  return {
    gitConfigError: { ...e, message: mask(e.message) },
    ...(gitConfig && {
      gitConfig: {
        ...gitConfig,
        changes: gitConfig.changes.map((c) => ({
          ...c, file: redactSecrets(mask(c.file)), key: redactSecrets(mask(c.key)), ...(c.values && { values: c.values.map(mask) }),
        })),
      },
    }),
  };
}

/** Mục chưa đặt lại lên trước: contracts chỉ giữ các mục đầu, mà đây là phần dev phải xem trước khi chạy tiếp (lúc đó cấu hình hiện tại thành mốc mới). */
function unrestoredFirst(o: GitConfigFailureOutput): GitConfigFailureOutput {
  if (o.gitConfig === undefined) return o;
  const { changes } = o.gitConfig;
  return { ...o, gitConfig: { ...o.gitConfig, changes: [...changes.filter((c) => !c.restored), ...changes.filter((c) => c.restored)] } };
}

/**
 * Lần chạy bước có đang (hoặc đã) dừng vì cấu hình git không. Bước hội thoại giữ một step run mở và `gitConfigError` cũ
 * còn trong output sau khi chạy tiếp, nên với step run mở thì session phải đang `failed: workspace_error`.
 */
function stopped(r: Row): boolean {
  if (r.state === 'failed') return r.reason === 'workspace_error';
  return r.state === 'running' && r.sessionState === 'failed' && r.sessionReason === 'workspace_error';
}

export function sessionGitConfigFailure(services: KernelServices, input: ApiParsedInput<'session.gitConfigFailure'>): ApiOutput<'session.gitConfigFailure'> {
  const r = services.db.prepare(SQL).get<Row>(input.stepRunId ?? null, input.sessionId);
  if (!r) throw new ApiFailure(apiError('not_found', 'Không có session'));
  if (r.id === null) {
    if (input.stepRunId !== undefined) throw new ApiFailure(apiError('not_found', 'Step run không thuộc session'));
    return null;
  }
  if (r.out === null || !stopped(r)) return null;
  const parsed = GitConfigFailureOutputSchema.safeParse(JSON.parse(r.out));
  if (!parsed.success) return null;
  return { stepRunId: r.id, stepId: r.stepId, ...gitConfigFailureView(masked(unrestoredFirst(parsed.data), worktreeMask(r.worktree))) };
}

export function registerGitConfigFailureHandlers(router: KernelRouter): void {
  router.handle('session.gitConfigFailure', (input) => sessionGitConfigFailure(router.services, input));
}

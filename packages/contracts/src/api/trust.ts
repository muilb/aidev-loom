// Lệnh khai báo trong `.aidev/` cần dev tin cậy (F12 R2, R2b; INV-21). Dùng chung cho `project.register` / `project.trust`
// lỗi API `trust_required` (02 §13) và lỗi lúc chạy `untrusted_command` (INV-21 phía engine, F08 R1c).
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { EventOmittedSchema } from '../event-payloads.ts';
import { ROLES_YAML_MAX } from '../roles.ts';
import { WORKFLOW_LIMITS, WorkflowIdSchema } from '../workflow.ts';

/** Một lệnh sẽ chạy trên máy (check `run` / `setup`, guard `run`, lệnh tạo PR `pr.create` của F10 R6e). */
export const TrustCommandSchema = z.strictObject({
  kind: z.enum(['check.run', 'check.setup', 'guard.run', 'pr.create']),
  name: z.string().min(1).max(100),
  run: z.string().max(8000),
  file: z.string().max(260),
  /** Chỉ `pr.create`: tên biến môi trường lệnh được nhận (F10 R6e, T-10-52), đã sắp thứ tự. */
  env: z.array(z.string().min(1).max(100)).min(1).max(10).optional(),
});
export type TrustCommand = z.infer<typeof TrustCommandSchema>;

/**
 * Dữ liệu của lỗi `trust_required` (02 §13); event cùng tên dùng {@link TrustRequiredPayloadSchema}: tập lệnh ở commit cấu hình khác tập đã tin cậy.
 * `changed` mang cả lệnh cũ và mới (AC-12-25: màn tin cậy lại hiện lệnh cũ / mới).
 */
export const TrustDiffSchema = z.strictObject({
  projectId: IdSchema,
  added: z.array(TrustCommandSchema).max(500),
  changed: z.array(z.strictObject({ before: TrustCommandSchema, after: TrustCommandSchema })).max(500),
  removed: z.array(TrustCommandSchema).max(500),
});
export type TrustDiff = z.infer<typeof TrustDiffSchema>;

/**
 * Payload của event `trust_required` (F13 R1; T-12-77): diff dài hơn trần của event thì mỗi danh sách chỉ giữ các mục đầu còn vừa,
 * không cắt giữa một mục, và `omitted` là tổng số mục đã bỏ. Diff đủ đọc ở `project.trustInfo`; màn tin cậy và lần bấm đồng ý
 * không dùng event này. Lỗi API `trust_required` luôn mang diff đủ, không có `omitted`.
 */
export const TrustRequiredPayloadSchema = TrustDiffSchema.extend({ omitted: EventOmittedSchema.optional() });
export type TrustRequiredPayload = z.infer<typeof TrustRequiredPayloadSchema>;

// ───────────────────────── Tin cậy workflow của project theo nội dung (F12 R2d, INV-21; T-05-09) ─────────────────────────

/**
 * Trần của phần tin cậy workflow. `promptBytes` (một `prompt_file` hay một file lệnh), `promptTotalBytes` (tổng `prompt_file` và file
 * lệnh, file hướng dẫn của một workflow): vượt thì không tin cậy được; riêng `prompt_file` còn là trần lúc dựng snapshot. `promptHead`: số ký tự đầu
 * của file quá lớn trả về để xem. `files`: file workflow + mỗi bước tối đa một `prompt_file` và một file lệnh nó gọi, cộng file hướng
 * dẫn của các vai trò nó dùng (F12 R6d).
 */
export const WORKFLOW_TRUST_LIMITS = {
  promptBytes: WORKFLOW_LIMITS.maxFileBytes,
  promptTotalBytes: 4 * WORKFLOW_LIMITS.maxFileBytes,
  promptHead: 4096,
  roles: ROLES_YAML_MAX,
  files: 2 * WORKFLOW_LIMITS.maxSteps + 1 + ROLES_YAML_MAX,
  path: 1024,
} as const;

/**
 * Tin cậy của workflow sẽ chạy: `not_required` = built-in; `untrusted` = file workflow, một `prompt_file` hoặc một file lệnh nó gọi
 * chưa được tin cậy đúng nội dung (project), hoặc khác lần app lưu hay xác nhận gần nhất (user, F05 R2b), kể cả khi không đọc được.
 */
export const WORKFLOW_TRUST_STATES = ['not_required', 'trusted', 'untrusted'] as const;
export const WorkflowTrustStateSchema = z.enum(WORKFLOW_TRUST_STATES);
export type WorkflowTrustState = z.infer<typeof WorkflowTrustStateSchema>;

/** Đường dẫn trong repo, dấu `/`, dưới `.aidev/workflows/`; không có đoạn `.` / `..`, `\`, ký tự điều khiển hay ký tự ẩn. */
export const WorkflowTrustPathSchema = z
  .string()
  .max(WORKFLOW_TRUST_LIMITS.path)
  .regex(/^\.aidev\/workflows(?:\/(?!\.{1,2}(?:\/|$))[^/\\\p{Cc}\p{Cf}\u2028\u2029]+)+$/u);

/** File của workflow người dùng (F05 R2b): `workflows/…` trong thư mục dữ liệu của app, không lộ đường dẫn tuyệt đối. Cùng luật ký tự. */
export const UserWorkflowPathSchema = z
  .string()
  .max(WORKFLOW_TRUST_LIMITS.path)
  .regex(/^workflows(?:\/(?!\.{1,2}(?:\/|$))[^/\\\p{Cc}\p{Cf}\u2028\u2029]+)+$/u);

/** File lệnh của repo (T-05-14): `.md` dưới `.claude/commands/`, cùng luật ký tự. Không nhận chỗ khác của `.claude/`. */
export const CommandTrustPathSchema = z
  .string()
  .max(WORKFLOW_TRUST_LIMITS.path)
  .regex(/^\.claude\/commands(?:\/(?!\.{1,2}(?:\/|$))[^/\\\p{Cc}\p{Cf}\u2028\u2029]+)+(?<=[^/]\.md)$/u);

/** File hướng dẫn của vai trò (F12 R6d): `.md` dưới `.aidev/roles/`, cùng luật ký tự với `RoleInstructionsPathSchema`. */
export const RoleTrustPathSchema = z
  .string()
  .max(WORKFLOW_TRUST_LIMITS.path)
  .regex(/^\.aidev\/roles(?:\/(?!\.{1,2}(?:\/|$))[^/\\\p{Cc}\p{Cf}\u2028\u2029]+)+(?<=[^/]\.md)$/u);

/** Loại file luôn nằm trong repo, kể cả khi workflow là của người dùng: tin cậy theo từng project, không theo workflow. */
export const isRepoTrustKind = (kind: string): boolean => kind === 'command' || kind === 'role';

/**
 * Một mục của tập đã tin cậy: file + mã nội dung. `sha256` của `workflow` = `hash` của workflow đã parse (như `workflow.get`),
 * của `prompt` = SHA-256 các byte của file ở commit (user: trên đĩa), của `role` = SHA-256 các byte ở commit, của `command` = SHA-256 bản đã làm sạch (F06 R2b), đúng bản đưa cho provider.
 */
export const WorkflowTrustFileSchema = z
  .strictObject({
    kind: z.enum(['workflow', 'prompt', 'command', 'role']),
    path: z.union([WorkflowTrustPathSchema, UserWorkflowPathSchema, CommandTrustPathSchema, RoleTrustPathSchema]),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .refine((f) => (f.kind === 'command') === CommandTrustPathSchema.safeParse(f.path).success && (f.kind === 'role') === RoleTrustPathSchema.safeParse(f.path).success, { message: 'path_not_for_kind', path: ['path'] });
export type WorkflowTrustFile = z.infer<typeof WorkflowTrustFileSchema>;

/**
 * Phần file workflow của lỗi `trust_required`: các file chưa tin cậy được của đúng workflow mà session định chạy, đọc ở
 * `configSha`. `new` = chưa từng tin cậy file này, `changed` = đã tin cậy nội dung khác, `unreadable` = không đọc được đủ
 * (thiếu, quá lớn, không phải file thường). `path` có chữ của repo: chỉ là dữ liệu; `prompt_file` khai sai, hay lệnh không ra được
 * đúng một file, thì là nguyên văn. `source`: `user` = bản của người dùng phải xác nhận (F05 R2b), vắng = của project. `configSha` null
 * chỉ khi `source` là `user` mà không cần đọc repo (session không có project).
 */
export const WorkflowTrustRequiredSchema = z.strictObject({
  id: WorkflowIdSchema,
  source: z.literal('user').optional(),
  configSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  files: z
    .array(
      z.strictObject({
        kind: WorkflowTrustFileSchema.shape.kind,
        path: z.string().min(1).max(WORKFLOW_TRUST_LIMITS.path),
        reason: z.enum(['new', 'changed', 'unreadable']),
      }),
    )
    .min(1)
    .max(WORKFLOW_TRUST_LIMITS.files),
}).refine((w) => w.configSha !== null || w.source === 'user', { message: 'config_sha_required', path: ['configSha'] });
export type WorkflowTrustRequired = z.infer<typeof WorkflowTrustRequiredSchema>;

/**
 * Dữ liệu của lỗi API `trust_required` (02 §13): diff lệnh, và `workflow` khi cổng chặn vì workflow (khi đó diff lệnh có thể rỗng).
 * `projectId` null = workflow của người dùng chạy không có project. Event `trust_required` và `untrusted_command` chỉ nói về lệnh nên vẫn dùng `TrustDiffSchema`.
 */
export const TrustRequiredSchema = TrustDiffSchema.extend({ projectId: IdSchema.nullable(), workflow: WorkflowTrustRequiredSchema.optional() })
  .refine((t) => t.projectId !== null || t.workflow?.source === 'user', { message: 'project_required', path: ['projectId'] });
export type TrustRequired = z.infer<typeof TrustRequiredSchema>;

/** Mã lỗi lúc chạy của lệnh `.aidev/` chưa tin cậy (INV-21 phía engine; 02 §6.3, §7.3, §13). Không phải mã lỗi API. */
export const UNTRUSTED_COMMAND = 'untrusted_command' as const;

/** Diff của `untrusted_command`: chỉ lệnh sắp chạy mà chưa tin cậy (`added` / `changed`, ít nhất một), `removed` luôn rỗng. */
export const UntrustedCommandDiffSchema = TrustDiffSchema.refine((d) => d.removed.length === 0, { message: 'removed_not_empty', path: ['removed'] })
  .refine((d) => d.added.length + d.changed.length > 0, { message: 'diff_empty', path: ['added'] });

/**
 * Lỗi `untrusted_command` (F08 R1c, T-08-12): ngay trước khi chạy một lệnh `.aidev/` (check `run` / `setup`, guard `run`)
 * engine so lại với tập đã tin cậy trong snapshot của session; lệnh chưa tin cậy → không chạy, port (`ChecksRunner`, runner
 * guard) từ chối bằng lỗi mang `code` + `diff` này. Bước bắt lỗi → `failed: config_error`, diff lưu ở `step_runs.output_json`
 * khoá `untrustedCommand` (`UntrustedCommandOutputSchema`). Khác `trust_required` (lỗi API ở cổng tạo session, 02 §13).
 */
export const UntrustedCommandSchema = z.strictObject({ code: z.literal(UNTRUSTED_COMMAND), diff: UntrustedCommandDiffSchema });
export type UntrustedCommand = z.infer<typeof UntrustedCommandSchema>;

/**
 * Nhận lỗi `untrusted_command` theo hình dạng (lỗi thường là `Error` có thêm `code` / `diff`, bước không import nơi ném):
 * `code` đúng và `diff` hợp lệ. Bỏ qua mọi trường khác (`message`, `stack`…).
 */
export function isUntrustedCommand(err: unknown): err is UntrustedCommand {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; diff?: unknown };
  return e.code === UNTRUSTED_COMMAND && UntrustedCommandDiffSchema.safeParse(e.diff).success;
}

/** Phần `step_runs.output_json` của bước `failed: config_error` vì `untrusted_command` (gộp với output một phần của bước). */
export const UntrustedCommandOutputSchema = z.strictObject({ untrustedCommand: UntrustedCommandDiffSchema });
export type UntrustedCommandOutput = z.infer<typeof UntrustedCommandOutputSchema>;

/**
 * Trạng thái tin cậy của project (F12 R2, R2b, R22): `untrusted` = đã thêm nhưng chưa tin cậy (ví dụ "Để sau"),
 * `needs_retrust` = tập lệnh ở commit cấu hình khác tập đã tin cậy. `untrusted` không tạo được session có bước `check`.
 */
export const TRUST_STATES = ['untrusted', 'trusted', 'needs_retrust'] as const;
export const TrustStateSchema = z.enum(TRUST_STATES);
export type TrustState = z.infer<typeof TrustStateSchema>;

/** Sha của commit git (SHA-1 hoặc SHA-256). */
export const CommitShaSchema = z.string().regex(/^[0-9a-f]{40,64}$/);

/** Commit gần nhất đổi file chứa lệnh (`git log -1`, F12 R2b) — màn tin cậy lại hiện kèm mỗi mục diff. */
export const TrustLastCommitSchema = z.strictObject({ sha: CommitShaSchema, author: z.string().max(320) });
const TrustDiffItemSchema = TrustCommandSchema.extend({ lastCommit: TrustLastCommitSchema });

/**
 * `project.trustInfo` (F12 R2, R2b): commit cấu hình đọc bằng git cục bộ (không fetch) + toàn bộ lệnh + hai hash mà
 * `project.trust` phải gửi lại. `diff` chỉ khi `needs_retrust` (Phase 1 không có `diff`).
 */
export const TrustInfoSchema = z.strictObject({
  state: TrustStateSchema,
  configSha: CommitShaSchema.nullable(),
  commandsHash: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.array(z.string().max(260)).max(500),
  commands: z.array(TrustCommandSchema).max(500),
  diff: z
    .strictObject({
      added: z.array(TrustDiffItemSchema).max(500),
      changed: z.array(z.strictObject({ before: TrustCommandSchema, after: TrustCommandSchema, lastCommit: TrustLastCommitSchema })).max(500),
      removed: z.array(TrustDiffItemSchema).max(500),
    })
    .optional(),
});
export type TrustInfo = z.infer<typeof TrustInfoSchema>;

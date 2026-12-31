// Tin cậy workflow của project theo nội dung (F12 R2d, INV-21; F05 AC-05-17; T-05-09): màn tin cậy đọc `workflow.trustInfo`, nút
// Tin cậy gửi `workflow.trust`. Tập đã tin cậy là các cặp (file, mã nội dung), riêng với `commandsHash` của `project.trust`.
// Cùng hai lệnh dùng để xác nhận workflow của người dùng sửa ngoài app (`source: user`, F05 R2b; T-05-25): file đọc trên đĩa, không có commit.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { utf8Bytes } from '../memory.ts';
import { agentSteps, WORKFLOW_LIMITS, WorkflowIdSchema, WorkflowSchema, type Workflow } from '../workflow.ts';
import { CustomRoleIdSchema, RoleInstructionsPathSchema } from '../roles.ts';
import { stepRoleUses, stepTextFiles } from '../workflow-refs.ts';
import { slashCommandOf, type SlashCall } from '../slash-command.ts';
import { endpoint, OkOutputSchema } from './endpoint.ts';
import { SessionBaseSchema } from './session.ts';
import {
  CommandTrustPathSchema, CommitShaSchema, isRepoTrustKind, RoleTrustPathSchema, UserWorkflowPathSchema, TrustLastCommitSchema, WORKFLOW_TRUST_LIMITS, WorkflowTrustFileSchema, WorkflowTrustPathSchema, WorkflowTrustStateSchema,
  type WorkflowTrustFile,
} from './trust.ts';
import { PREVIEW_NOTICE_LIMITS, PreviewNoticeSchema } from './workflow.ts';

const sha256 = WorkflowTrustFileSchema.shape.sha256;

/** Nội dung này so với tập đã tin cậy (user: lần app lưu hoặc xác nhận gần nhất): `changed` = nội dung khác, `new` = chưa từng. */
export const WORKFLOW_FILE_TRUST = ['trusted', 'changed', 'new'] as const;
const reviewed = { trust: z.enum(WORKFLOW_FILE_TRUST), lastCommit: TrustLastCommitSchema.nullable() };
/** `lastCommit` null = file của người dùng, không nằm trong git. */
const path = z.union([WorkflowTrustPathSchema, UserWorkflowPathSchema]);

/**
 * Vì sao không có nội dung `prompt_file`: đường dẫn khai sai, không có ở commit, không phải file thường, không phải UTF-8, tổng các
 * prompt quá trần, lỗi đọc.
 */
export const WORKFLOW_PROMPT_PROBLEMS = ['invalid_path', 'missing', 'not_regular_file', 'not_utf8', 'total_too_large', 'read_failed'] as const;

/** `promptFile`: nguyên văn trong workflow. */
const declared = { promptFile: z.string().min(1).max(260) };

/**
 * Một `prompt_file` ở màn tin cậy. Chỉ `complete` (dev thấy toàn văn) mới có `path` và `sha256` để gửi lại, nên file bị cắt
 * (`truncated`, quá 64 KB: `text` chỉ là phần đầu) hay không đọc được thì không tin cậy được. `complete` phải đủ byte: `bytes`
 * là cỡ của file ở commit. `text` giữ nguyên văn, không che, không bỏ BOM: UI hiện như dữ liệu, ký tự ẩn phải nhìn thấy được.
 */
export const WorkflowTrustPromptSchema = z.discriminatedUnion('status', [
  z
    .strictObject({
      ...declared, status: z.literal('complete'), path, sha256,
      text: z.string().max(WORKFLOW_TRUST_LIMITS.promptBytes),
      bytes: z.number().int().nonnegative().max(WORKFLOW_TRUST_LIMITS.promptBytes), ...reviewed,
    })
    .refine((p) => utf8Bytes(p.text) === p.bytes, { message: 'text_incomplete', path: ['text'] }),
  z.strictObject({
    ...declared, status: z.literal('truncated'), text: z.string().max(WORKFLOW_TRUST_LIMITS.promptHead),
    bytes: z.number().int().gt(WORKFLOW_TRUST_LIMITS.promptBytes),
  }),
  z.strictObject({ ...declared, status: z.literal('unreadable'), problem: z.enum(WORKFLOW_PROMPT_PROBLEMS) }),
]);
export type WorkflowTrustPrompt = z.infer<typeof WorkflowTrustPromptSchema>;

/**
 * Vì sao không có nội dung file lệnh: tên có template (`dynamic_name`), không có lệnh đó ở commit, tên ra nhiều file hoặc trùng tên
 * một skill (`ambiguous`), file bị bỏ khi làm sạch (`dropped`: tên không an toàn, symlink, frontmatter hỏng, không phải UTF-8), tổng
 * nội dung quá trần, lỗi đọc.
 */
export const WORKFLOW_COMMAND_PROBLEMS = ['dynamic_name', 'missing', 'ambiguous', 'dropped', 'total_too_large', 'read_failed'] as const;

/** `command`: nguyên văn sau `/` trong prompt (`slashCommandOf`). */
const called = { command: z.string().min(1).max(WORKFLOW_LIMITS.maxFileBytes) };

/**
 * Một lệnh của repo mà prompt của bước gọi trực tiếp (T-05-14). `text`, `bytes`, `sha256` là của bản đã làm sạch (F06 R2b), tức đúng
 * chữ sẽ chạy; `sanitized` = khác file ở commit (`text` đã bỏ shell nhúng hay khoá frontmatter). Như prompt, chỉ `complete` mới có mã.
 */
export const WorkflowTrustCommandSchema = z.discriminatedUnion('status', [
  z
    .strictObject({
      ...called, status: z.literal('complete'), path: CommandTrustPathSchema, sha256,
      text: z.string().max(WORKFLOW_TRUST_LIMITS.promptBytes),
      bytes: z.number().int().nonnegative().max(WORKFLOW_TRUST_LIMITS.promptBytes), sanitized: z.boolean(), ...reviewed,
    })
    .refine((c) => utf8Bytes(c.text) === c.bytes, { message: 'text_incomplete', path: ['text'] }),
  z.strictObject({
    ...called, status: z.literal('truncated'), text: z.string().max(WORKFLOW_TRUST_LIMITS.promptHead),
    bytes: z.number().int().gt(WORKFLOW_TRUST_LIMITS.promptBytes),
  }),
  z.strictObject({ ...called, status: z.literal('unreadable'), problem: z.enum(WORKFLOW_COMMAND_PROBLEMS) }),
]);
export type WorkflowTrustCommand = z.infer<typeof WorkflowTrustCommandSchema>;

/** `instructions`: nguyên văn trong `.aidev/roles.yaml`. */
const instructed = { role: CustomRoleIdSchema, instructions: RoleInstructionsPathSchema };

/** File hướng dẫn của một vai trò mà workflow dùng (F12 R6d), luôn đọc ở commit của repo. Như prompt, chỉ `complete` mới có mã. */
export const WorkflowTrustRoleSchema = z.discriminatedUnion('status', [
  z
    .strictObject({
      ...instructed, status: z.literal('complete'), path: RoleTrustPathSchema, sha256,
      text: z.string().max(WORKFLOW_TRUST_LIMITS.promptBytes),
      bytes: z.number().int().nonnegative().max(WORKFLOW_TRUST_LIMITS.promptBytes), ...reviewed,
    })
    .refine((r) => utf8Bytes(r.text) === r.bytes, { message: 'text_incomplete', path: ['text'] }),
  z.strictObject({
    ...instructed, status: z.literal('truncated'), text: z.string().max(WORKFLOW_TRUST_LIMITS.promptHead),
    bytes: z.number().int().gt(WORKFLOW_TRUST_LIMITS.promptBytes),
  }),
  z.strictObject({ ...instructed, status: z.literal('unreadable'), problem: z.enum(WORKFLOW_PROMPT_PROBLEMS) }),
]);
export type WorkflowTrustRole = z.infer<typeof WorkflowTrustRoleSchema>;

/**
 * Các lệnh mà workflow gọi trực tiếp, mỗi cách viết một mục, theo thứ tự bước. `textOf` trả nội dung `prompt_file`; undefined =
 * không đọc được đủ (workflow khi đó đã không tin cậy được) nên bỏ qua.
 */
export function workflowSlashCalls(w: Pick<Workflow, 'steps'>, textOf: (promptFile: string) => string | undefined): SlashCall[] {
  const calls = new Map<string, SlashCall>();
  for (const s of agentSteps(w)) {
    const text = s.with.prompt ?? (s.with.prompt_file === undefined ? undefined : textOf(s.with.prompt_file));
    const call = text === undefined ? null : slashCommandOf(text);
    if (call) calls.set(call.token, call);
  }
  return [...calls.values()];
}

/** `commands` có đúng một mục cho mỗi lệnh trong prompt đã hiện; tên có template thì luôn không tin cậy được. */
function commandsMatch(i: { workflow: Workflow; prompts: WorkflowTrustPrompt[]; commands?: WorkflowTrustCommand[] | undefined }): boolean {
  const texts = new Map(i.prompts.flatMap((p) => (p.status === 'complete' ? [[p.promptFile, p.text] as const] : [])));
  const want = new Map(workflowSlashCalls(i.workflow, (f) => texts.get(f)).map((c) => [c.token, c.dynamic]));
  const have = i.commands ?? [];
  return have.length === want.size && new Set(have.map((c) => c.command)).size === want.size
    && have.every((c) => want.get(c.command) === (c.status === 'unreadable' && c.problem === 'dynamic_name'));
}

/** Mỗi vai trò có file hướng dẫn một mục, và chỉ vai trò workflow có dùng. */
function rolesMatch(i: { workflow: Workflow; roles?: WorkflowTrustRole[] | undefined }): boolean {
  const used = new Set(stepRoleUses(i.workflow).map((u) => u.role));
  const have = (i.roles ?? []).map((r) => r.role);
  return new Set(have).size === have.length && have.every((r) => used.has(r));
}

/** Mọi file chữ của màn tin cậy, trừ chính file workflow. */
const contents = (i: { prompts: WorkflowTrustPrompt[]; commands?: WorkflowTrustCommand[] | undefined; roles?: WorkflowTrustRole[] | undefined }) => [...i.prompts, ...(i.commands ?? []), ...(i.roles ?? [])];

const isUserPath = (p: string) => UserWorkflowPathSchema.safeParse(p).success;
const promptFilesOf = (w: Workflow): Set<string> => new Set(stepTextFiles(w).map((f) => f.path));

/**
 * `workflow.trustInfo`: đúng những gì sẽ được tin cậy, đọc ở một commit bằng git cục bộ (không fetch, không đọc working tree).
 * `workflow` là bản đã parse mà `file.sha256` tính trên đó: các bước, profile, `prompt` viết thẳng trong bước. `prompts` có đúng
 * một mục cho mỗi `prompt_file` hay `criteria_file` khác nhau, `commands` cho mỗi lệnh của repo mà prompt gọi trực tiếp (vắng = không gọi lệnh nào).
 * `state` `trusted` khi và chỉ khi mọi file đã được tin cậy đúng nội dung.
 *
 * `source` `user`: `file` và `prompts` đọc trong thư mục của người dùng (`lastCommit` null); `commands` vẫn là file của repo, đọc ở
 * `configSha`. `configSha` null = không có project.
 */
export const WorkflowTrustInfoSchema = z
  .strictObject({
    source: z.literal('user').optional(),
    state: WorkflowTrustStateSchema.exclude(['not_required']),
    configSha: CommitShaSchema.nullable(),
    file: z.strictObject({ path, sha256, ...reviewed }),
    workflow: WorkflowSchema,
    prompts: z.array(WorkflowTrustPromptSchema).max(WORKFLOW_LIMITS.maxSteps),
    commands: z.array(WorkflowTrustCommandSchema).max(WORKFLOW_LIMITS.maxSteps).optional(),
    /** File hướng dẫn của vai trò (F12 R6d); vắng = không vai trò nào có. */
    roles: z.array(WorkflowTrustRoleSchema).max(WORKFLOW_TRUST_LIMITS.roles).optional(),
    /** Như `workflow.preview`; màn tin cậy cần ít nhất `pr_without_approval`. */
    notices: z.array(PreviewNoticeSchema).max(PREVIEW_NOTICE_LIMITS.notices),
  })
  .refine(
    (i) => {
      const want = promptFilesOf(i.workflow);
      return i.prompts.length === want.size && new Set(i.prompts.map((p) => p.promptFile)).size === want.size && i.prompts.every((p) => want.has(p.promptFile));
    },
    { message: 'prompts_must_match_workflow', path: ['prompts'] },
  )
  .refine((i) => i.configSha !== null || i.source === 'user', { message: 'config_sha_required', path: ['configSha'] })
  .refine((i) => [i.file, ...i.prompts].every((f) => !('path' in f) || [isUserPath(f.path), f.lastCommit === null].every((user) => user === (i.source === 'user'))), { message: 'path_not_for_source', path: ['file'] })
  .refine((i) => (i.commands ?? []).every((c) => c.status !== 'complete' || c.lastCommit !== null), { message: 'command_needs_commit', path: ['commands'] })
  .refine((i) => (i.roles ?? []).every((r) => r.status !== 'complete' || r.lastCommit !== null), { message: 'role_needs_commit', path: ['roles'] })
  .refine(rolesMatch, { message: 'roles_must_match_workflow', path: ['roles'] })
  .refine(commandsMatch, { message: 'commands_must_match_workflow', path: ['commands'] })
  .refine((i) => contents(i).reduce((n, p) => n + (p.status === 'complete' ? p.bytes : 0), 0) <= WORKFLOW_TRUST_LIMITS.promptTotalBytes, {
    message: 'prompts_too_large',
    path: ['prompts'],
  })
  .refine(
    (i) => (i.state === 'trusted') === (i.file.trust === 'trusted' && contents(i).every((p) => p.status === 'complete' && p.trust === 'trusted')),
    { message: 'state_mismatch', path: ['state'] },
  );
export type WorkflowTrustInfo = z.infer<typeof WorkflowTrustInfoSchema>;

/**
 * Danh sách `files` mà `workflow.trust` phải gửi, dựng từ `trustInfo` đã hiện; null = có prompt, file lệnh hay file hướng dẫn không hiện đủ, không
 * tin cậy được. Hai cách viết trỏ cùng một file chỉ tính một lần.
 */
export function workflowTrustFiles(info: Pick<WorkflowTrustInfo, 'file' | 'prompts' | 'commands' | 'roles'>): WorkflowTrustFile[] | null {
  const files = new Map<string, WorkflowTrustFile>();
  for (const [kind, list] of [['prompt', info.prompts], ['command', info.commands ?? []], ['role', info.roles ?? []]] as const) {
    for (const f of list) {
      if (f.status !== 'complete') return null;
      files.set(f.path, { kind, path: f.path, sha256: f.sha256 });
    }
  }
  return [{ kind: 'workflow', path: info.file.path, sha256: info.file.sha256 }, ...files.values()];
}

/** Chuỗi để băm SHA-256 thành `filesHash` của event `trust_granted`: không phụ thuộc thứ tự của `files`. */
export function workflowFilesHashInput(files: readonly WorkflowTrustFile[]): string {
  return JSON.stringify(files.map((f) => [f.kind, f.path, f.sha256].join('\n')).sort());
}

/**
 * Workflow project `id` ở commit nào: `base` như `session.create`; `forkFrom` = session nguồn, commit như `session.fork` (F10 R8);
 * vắng cả hai = commit cấu hình mặc định. Engine tự tìm commit, không nhận sha tuỳ ý. `source` `user`: `projectId` là project sẽ chạy,
 * để đọc file lệnh và file hướng dẫn của repo; vắng = session không có project.
 */
const at = { source: z.literal('user').optional(), projectId: IdSchema.optional(), id: WorkflowIdSchema, base: SessionBaseSchema.optional(), forkFrom: IdSchema.optional() };
const oneCommit = (i: { base?: unknown; forkFrom?: unknown }) => i.base === undefined || i.forkFrom === undefined;
const oneCommitError = { message: 'base_xor_fork', path: ['forkFrom'] };

const withProject = (i: { source?: unknown; projectId?: unknown; base?: unknown; forkFrom?: unknown }) => i.projectId !== undefined || (i.source === 'user' && i.base === undefined && i.forkFrom === undefined);
const withProjectError = { message: 'project_required', path: ['projectId'] };

export const WorkflowTrustInfoInputSchema = z.strictObject(at).refine(oneCommit, oneCommitError).refine(withProject, withProjectError);

/**
 * `workflow.trust`: gửi lại `configSha` và đủ `files` đã hiện (`workflowTrustFiles`), cùng `base` / `forkFrom`. Engine đọc lại;
 * commit khác, file khác, thiếu hay thừa file → `conflict` reason `workflow_changed`, không ghi gì. File không đọc được đủ thì
 * không bao giờ khớp. Chỉ tới từ UI như `project.trust` (INV-10): CLI không có lệnh này, process agent không có đường gọi.
 */
export const WorkflowTrustInputSchema = z
  .strictObject({ ...at, configSha: CommitShaSchema.nullable(), files: z.array(WorkflowTrustFileSchema).min(1).max(WORKFLOW_TRUST_LIMITS.files) })
  .refine(oneCommit, oneCommitError)
  .refine(withProject, withProjectError)
  .refine((i) => (i.configSha === null) === (i.projectId === undefined), { message: 'config_sha_required', path: ['configSha'] })
  .refine((i) => i.files.every((f) => isRepoTrustKind(f.kind) || isUserPath(f.path) === (i.source === 'user')), { message: 'path_not_for_source', path: ['files'] })
  .refine((i) => i.files.filter((f) => f.kind === 'workflow').length === 1, { message: 'one_workflow_file', path: ['files'] })
  .refine((i) => (['prompt', 'command'] as const).every((k) => i.files.filter((f) => f.kind === k).length <= WORKFLOW_LIMITS.maxSteps) && i.files.filter((f) => f.kind === 'role').length <= WORKFLOW_TRUST_LIMITS.roles, { message: 'too_many_files', path: ['files'] })
  .refine((i) => new Set(i.files.map((f) => `${f.kind}:${f.path}`)).size === i.files.length, { message: 'duplicate_file', path: ['files'] });

export const workflowTrustCommands = {
  'workflow.trust': endpoint(WorkflowTrustInputSchema, OkOutputSchema),
} as const;

export const workflowTrustQueries = {
  /** Không có workflow `id` của nguồn đó (project: ở commit đó) → `not_found`; chỉ gọi khi mở màn tin cậy. */
  'workflow.trustInfo': endpoint(WorkflowTrustInfoInputSchema, WorkflowTrustInfoSchema),
} as const;

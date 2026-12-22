// Tin cậy workflow của project theo nội dung (F12 R2d, INV-21; F05 AC-05-17; T-05-09): màn tin cậy đọc `workflow.trustInfo`, nút
// Tin cậy gửi `workflow.trust`. Tập đã tin cậy là các cặp (file, mã nội dung), riêng với `commandsHash` của `project.trust`.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { utf8Bytes } from '../memory.ts';
import { agentSteps, WORKFLOW_LIMITS, WorkflowIdSchema, WorkflowSchema, type Workflow } from '../workflow.ts';
import { endpoint, OkOutputSchema } from './endpoint.ts';
import { SessionBaseSchema } from './session.ts';
import {
  CommitShaSchema, TrustLastCommitSchema, WORKFLOW_TRUST_LIMITS, WorkflowTrustFileSchema, WorkflowTrustPathSchema, WorkflowTrustStateSchema,
  type WorkflowTrustFile,
} from './trust.ts';
import { PREVIEW_NOTICE_LIMITS, PreviewNoticeSchema } from './workflow.ts';

const sha256 = WorkflowTrustFileSchema.shape.sha256;

/** Nội dung này so với tập đã tin cậy: `changed` = file đã được tin cậy với nội dung khác, `new` = chưa từng. */
export const WORKFLOW_FILE_TRUST = ['trusted', 'changed', 'new'] as const;
const reviewed = { trust: z.enum(WORKFLOW_FILE_TRUST), lastCommit: TrustLastCommitSchema };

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
      ...declared, status: z.literal('complete'), path: WorkflowTrustPathSchema, sha256,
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

const promptFilesOf = (w: Workflow): Set<string> => new Set(agentSteps(w).flatMap((s) => s.with.prompt_file ?? []));

/**
 * `workflow.trustInfo`: đúng những gì sẽ được tin cậy, đọc ở một commit bằng git cục bộ (không fetch, không đọc working tree).
 * `workflow` là bản đã parse mà `file.sha256` tính trên đó: các bước, profile, `prompt` viết thẳng trong bước. `prompts` có đúng
 * một mục cho mỗi `prompt_file` khác nhau. `state` `trusted` khi và chỉ khi mọi file đã được tin cậy đúng nội dung.
 */
export const WorkflowTrustInfoSchema = z
  .strictObject({
    state: WorkflowTrustStateSchema.exclude(['not_required']),
    configSha: CommitShaSchema,
    file: z.strictObject({ path: WorkflowTrustPathSchema, sha256, ...reviewed }),
    workflow: WorkflowSchema,
    prompts: z.array(WorkflowTrustPromptSchema).max(WORKFLOW_LIMITS.maxSteps),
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
  .refine((i) => i.prompts.reduce((n, p) => n + (p.status === 'complete' ? p.bytes : 0), 0) <= WORKFLOW_TRUST_LIMITS.promptTotalBytes, {
    message: 'prompts_too_large',
    path: ['prompts'],
  })
  .refine(
    (i) => (i.state === 'trusted') === (i.file.trust === 'trusted' && i.prompts.every((p) => p.status === 'complete' && p.trust === 'trusted')),
    { message: 'state_mismatch', path: ['state'] },
  );
export type WorkflowTrustInfo = z.infer<typeof WorkflowTrustInfoSchema>;

/**
 * Danh sách `files` mà `workflow.trust` phải gửi, dựng từ `trustInfo` đã hiện; null = có prompt không hiện đủ, không tin cậy
 * được. Hai cách viết `prompt_file` trỏ cùng một file chỉ tính một lần.
 */
export function workflowTrustFiles(info: Pick<WorkflowTrustInfo, 'file' | 'prompts'>): WorkflowTrustFile[] | null {
  const prompts = new Map<string, WorkflowTrustFile>();
  for (const p of info.prompts) {
    if (p.status !== 'complete') return null;
    prompts.set(p.path, { kind: 'prompt', path: p.path, sha256: p.sha256 });
  }
  return [{ kind: 'workflow', path: info.file.path, sha256: info.file.sha256 }, ...prompts.values()];
}

/** Chuỗi để băm SHA-256 thành `filesHash` của event `trust_granted`: không phụ thuộc thứ tự của `files`. */
export function workflowFilesHashInput(files: readonly WorkflowTrustFile[]): string {
  return JSON.stringify(files.map((f) => [f.kind, f.path, f.sha256].join('\n')).sort());
}

/**
 * Workflow project `id` ở commit nào: `base` như `session.create`; `forkFrom` = session nguồn, commit như `session.fork` (F10 R8);
 * vắng cả hai = commit cấu hình mặc định. Engine tự tìm commit, không nhận sha tuỳ ý.
 */
const at = { projectId: IdSchema, id: WorkflowIdSchema, base: SessionBaseSchema.optional(), forkFrom: IdSchema.optional() };
const oneCommit = (i: { base?: unknown; forkFrom?: unknown }) => i.base === undefined || i.forkFrom === undefined;
const oneCommitError = { message: 'base_xor_fork', path: ['forkFrom'] };

export const WorkflowTrustInfoInputSchema = z.strictObject(at).refine(oneCommit, oneCommitError);

/**
 * `workflow.trust`: gửi lại `configSha` và đủ `files` đã hiện (`workflowTrustFiles`), cùng `base` / `forkFrom`. Engine đọc lại;
 * commit khác, file khác, thiếu hay thừa file → `conflict` reason `workflow_changed`, không ghi gì. File không đọc được đủ thì
 * không bao giờ khớp. Chỉ tới từ UI như `project.trust` (INV-10): CLI không có lệnh này, process agent không có đường gọi.
 */
export const WorkflowTrustInputSchema = z
  .strictObject({ ...at, configSha: CommitShaSchema, files: z.array(WorkflowTrustFileSchema).min(1).max(WORKFLOW_TRUST_LIMITS.files) })
  .refine(oneCommit, oneCommitError)
  .refine((i) => i.files.filter((f) => f.kind === 'workflow').length === 1, { message: 'one_workflow_file', path: ['files'] })
  .refine((i) => new Set(i.files.map((f) => `${f.kind}:${f.path}`)).size === i.files.length, { message: 'duplicate_file', path: ['files'] });

export const workflowTrustCommands = {
  'workflow.trust': endpoint(WorkflowTrustInputSchema, OkOutputSchema),
} as const;

export const workflowTrustQueries = {
  /** Không có workflow project `id` ở commit đó → `not_found`; chỉ gọi khi mở màn tin cậy. */
  'workflow.trustInfo': endpoint(WorkflowTrustInfoInputSchema, WorkflowTrustInfoSchema),
} as const;

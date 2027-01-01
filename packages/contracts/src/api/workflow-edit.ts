// Soạn workflow của người dùng (F05 R2–R11, plan F05 §12.4; Phase 3): kiểm lỗi, lưu, xoá, xuất, chạy thử và topic `workflows`.
// Giao diện không tự kiểm YAML: engine chạy `validateWorkflow` cho cả lúc gõ, lúc lưu và lúc nạp (AC-05-06). `save`, `delete`,
// `export` chỉ gọi được từ giao diện (INV-10). `trustInfo` / `trust` cho nguồn `user`: `workflow-trust.ts` (T-05-25).
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { DECIDE_LIMITS, DecisionLabelSchema } from '../decide.ts';
import { utf8Bytes } from '../memory.ts';
import { ParamDeclSchema, ParamNameSchema, ParamsSchema, StepIdSchema, WORKFLOW_LIMITS, WorkflowIdSchema, WorkflowSourceSchema, type Workflow } from '../workflow.ts';
import { WorkflowFaultSchema } from '../workflow-fault.ts';
import { stepTextFiles } from '../workflow-refs.ts';
import { EmptyInputSchema, OkOutputSchema, endpoint } from './endpoint.ts';
import { WORKFLOW_TRUST_LIMITS } from './trust.ts';
import { PreviewStepSchema } from './workflow.ts';

/**
 * `text`: số ký tự nhận khi đang soạn, rộng hơn trần của file (`WORKFLOW_LIMITS.maxFileBytes`) để engine trả lỗi có số dòng thay vì
 * `invalid_input`. `runs`: số lượt bước của một lần chạy thử; quá thì dừng với `end.state` là `truncated`.
 */
export const WORKFLOW_EDIT_LIMITS = { text: WORKFLOW_TRUST_LIMITS.promptTotalBytes, issues: 200, runs: 500, failTimes: 20 } as const;

/** `reason` của lỗi lệnh soạn (02 §13), ngoài `workflow_changed`: `validation_failed` với hai mã đầu, `conflict` với các mã sau. */
export const WORKFLOW_EDIT_ERROR_REASONS = ['workflow_invalid', 'prompts_mismatch', 'workflow_exists', 'export_file_exists', 'prompt_in_use'] as const;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

const RESERVED_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(?:\.|$)/i;
const nameOk = (part: string): boolean => !/[.\s]$/u.test(part) && !RESERVED_NAME.test(part);

/**
 * Đường dẫn file prompt so với thư mục của workflow, dấu `/`. Không có `.` / `..`, ổ đĩa, ký tự điều khiển, ký tự ẩn hay ký tự Windows
 * cấm. Từng phần không kết thúc bằng dấu chấm hay khoảng trắng và không phải tên dành riêng của Windows, kể cả khi có đuôi. Engine vẫn
 * kiểm lại trên đĩa như `prompt_file` lúc chạy.
 */
export const WorkflowPromptPathSchema = z
  .string()
  .max(260)
  .regex(/^(?!\.{1,2}(?:\/|$))[^/\\:*?"<>|\p{Cc}\p{Cf}\u2028\u2029]+(?:\/(?!\.{1,2}(?:\/|$))[^/\\:*?"<>|\p{Cc}\p{Cf}\u2028\u2029]+)*$/u)
  .refine((p) => p.split('/').every(nameOk), { message: 'prompt_name_not_allowed' });

export const WorkflowPromptDraftSchema = z.strictObject({ path: WorkflowPromptPathSchema, text: z.string().max(WORKFLOW_EDIT_LIMITS.text) });
export type WorkflowPromptDraft = z.infer<typeof WorkflowPromptDraftSchema>;

/** Windows không phân biệt hoa thường: hai đường dẫn chỉ khác hoa thường là cùng một file. */
export const workflowFileKey = (p: string): string => p.replaceAll('\\', '/').toLowerCase();
const promptsSchema = z
  .array(WorkflowPromptDraftSchema)
  .max(WORKFLOW_LIMITS.maxSteps)
  .refine((ps) => new Set(ps.map((p) => workflowFileKey(p.path))).size === ps.length, { message: 'duplicate_prompt' });
/** File prompt đã có trong thư mục của người dùng, mở bằng `workflow.promptFile`. `hash`: SHA-256 của nội dung file lúc mở. */
const openedSchema = z
  .array(z.strictObject({ path: WorkflowPromptPathSchema, hash: sha256 }))
  .max(WORKFLOW_LIMITS.maxSteps)
  .refine((ps) => new Set(ps.map((p) => workflowFileKey(p.path))).size === ps.length, { message: 'duplicate_prompt' });
const yaml = z.string().max(WORKFLOW_EDIT_LIMITS.text);
/** Bản đang soạn. `prompts` vắng một file → engine đọc bản trên đĩa của người dùng, không có thì là lỗi ở dòng `prompt_file`. */
const draft = { yaml, prompts: promptsSchema.optional() };
/**
 * Kiểm theo luật của nguồn nào, vắng = `user`. Chỉ đổi luật kiểm, ví dụ `id: chat` chỉ bản `built-in` được dùng; không đọc file của nguồn đó và
 * không cho thêm quyền gì. `workflow.save` không có trường này: luôn theo luật `user`.
 */
const rulesOf = { source: WorkflowSourceSchema.optional() };

export interface WorkflowDraft {
  yaml: string;
  prompts: readonly WorkflowPromptDraft[];
}

/**
 * Chuỗi để băm SHA-256 thành `hash` của các lệnh soạn: chữ gốc của file và mọi prompt, không phụ thuộc thứ tự prompt. **Khác** `hash` của
 * `workflow.get` và `expectedWorkflow` (băm workflow đã parse): sửa chú thích hay prompt cũng đổi mã này.
 */
export function workflowDraftHashInput(d: WorkflowDraft): string {
  return JSON.stringify([d.yaml, d.prompts.map((p) => JSON.stringify([p.path, p.text])).sort()]);
}

/**
 * So `prompts` gửi lên với các `prompt_file`, `criteria_file` mà workflow trỏ tới. `workflow.save` chỉ ghi khi cả hai danh sách rỗng: có vậy `hash` mới
 * phủ hết prompt, và luật xác nhận bản sửa ngoài app (F05 R2b) mới bắt được mọi thay đổi. `\\` với `/`, chữ hoa với chữ thường là một file.
 */
export function workflowPromptGaps(w: Pick<Workflow, 'steps'>, prompts: readonly Pick<WorkflowPromptDraft, 'path'>[]): { missing: string[]; extra: string[] } {
  const want = stepTextFiles(w).map((f) => f.path.replaceAll('\\', '/'));
  const have = prompts.map((p) => p.path);
  const without = (list: string[], other: string[]) => {
    const keys = new Set(other.map(workflowFileKey));
    return [...new Map(list.filter((p) => !keys.has(workflowFileKey(p))).map((p) => [workflowFileKey(p), p])).values()];
  };
  return { missing: without(want, have), extra: without(have, want) };
}

export const WORKFLOW_ISSUE_SEVERITIES = ['error', 'warning'] as const;
/** Một lỗi hay cảnh báo của bản đang soạn. `warning` không chặn lưu: tham chiếu theo project khi chưa chọn project (F05 R11). */
export const WorkflowDraftIssueSchema = z
  .strictObject({
    severity: z.enum(WORKFLOW_ISSUE_SEVERITIES),
    /** Khoá i18n; cùng mã với `WorkflowIssue.code`. */
    code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    path: z.array(z.union([z.string().max(1000), z.number().int().nonnegative()])).max(50),
    /** Chỗ bắt đầu trong YAML: dòng và cột từ 1, cột tính theo ký tự UTF-16. Lỗi của cả file ở dòng 1, cột 1. */
    line: z.number().int().positive(),
    column: z.number().int().positive(),
    /** Chỗ ngay sau ký tự cuối, để gạch chân đúng đoạn; vắng = chỉ biết chỗ bắt đầu. */
    end: z.strictObject({ line: z.number().int().positive(), column: z.number().int().positive() }).optional(),
    message: z.string().max(1000),
    /** Sai khuôn mẫu kiểu gì; vắng = chỉ có `message`. */
    fault: WorkflowFaultSchema.optional(),
    /** Tên gần đúng nhất, ví dụ `check` cho `chek` (AC-05-02). */
    suggestion: z.string().min(1).max(200).optional(),
  })
  .refine((i) => i.end === undefined || i.end.line > i.line || (i.end.line === i.line && i.end.column >= i.column), { message: 'end_before_start', path: ['end'] });
export type WorkflowDraftIssue = z.infer<typeof WorkflowDraftIssueSchema>;

const stepIds = z.array(StepIdSchema).max(WORKFLOW_LIMITS.maxSteps);
/** Workflow được làm gì, tính từ YAML chứ không từ lời AI (F05 R12). `promptFiles`: nguyên văn trong YAML, mỗi file một lần. */
export const WorkflowGrantsSchema = z.strictObject({
  edits: stepIds,
  prs: stepIds,
  approvals: stepIds,
  promptFiles: z.array(z.string().min(1).max(260)).max(WORKFLOW_LIMITS.maxSteps),
  /** Bước kiểm tra: `check` hoặc `review`. */
  checks: stepIds.optional(),
  /** Lệnh "/…" ở đầu prompt, nguyên văn sau `/`, mỗi lệnh một lần; vắng = còn file prompt chưa đọc được nên chưa biết. */
  commands: z.array(z.string().min(1)).max(WORKFLOW_LIMITS.maxSteps).optional(),
  /** Tên skill các bước được dùng, mỗi tên một lần; `all` = có bước dùng mọi skill của repo. */
  skills: z.union([z.literal('all'), z.array(z.string().min(1).max(100))]).optional(),
});
export type WorkflowGrants = z.infer<typeof WorkflowGrantsSchema>;

export const WorkflowValidateOutputSchema = z
  .strictObject({
    issues: z.array(WorkflowDraftIssueSchema).max(WORKFLOW_EDIT_LIMITS.issues),
    /** Bảng bước như `workflow.preview`, `when` tính với tham số mặc định; null = chưa đọc được các bước. */
    steps: z.array(PreviewStepSchema).max(2 * WORKFLOW_LIMITS.maxSteps).nullable(),
    /** Tham số khai trong bản đang soạn, để chọn khi chạy thử. Chỉ có khi `steps` khác null. */
    params: z.record(ParamNameSchema, ParamDeclSchema).optional(),
    /** Bước `decide` → các nhãn, theo thứ tự của `decideLabels`; nhãn đầu là mặc định khi chạy thử. Bước chưa đọc được nhãn thì không có. */
    labels: z.record(StepIdSchema, z.array(DecisionLabelSchema).min(1).max(DECIDE_LIMITS.maxOptions + 1)).optional(),
    /** Khung "Workflow này được phép" (R12, `workflowGrants`). Chỉ có khi `steps` khác null. */
    grants: WorkflowGrantsSchema.optional(),
  })
  .refine((o) => o.steps !== null || (o.params === undefined && o.labels === undefined && o.grants === undefined), { message: 'no_steps_no_details', path: ['steps'] })
  .refine((o) => o.steps !== null || o.issues.some((i) => i.severity === 'error'), { message: 'no_steps_needs_error', path: ['issues'] });
export type WorkflowValidateOutput = z.infer<typeof WorkflowValidateOutputSchema>;

/** Kịch bản chạy thử (F05 R7). Bước không nhắc tới thì đạt ngay. */
export const DryRunScenarioSchema = z.strictObject({
  params: ParamsSchema.default({}),
  /** Bước → số lần trượt liên tiếp trước khi đạt. */
  fail: z.record(StepIdSchema, z.number().int().positive().max(WORKFLOW_EDIT_LIMITS.failTimes)).default({}),
  /** Bước `decide` → nhãn; null = "không chắc" (AC-05-11). */
  labels: z.record(StepIdSchema, z.string().min(1).max(200).nullable()).default({}),
});
export type DryRunScenario = z.infer<typeof DryRunScenarioSchema>;

export const DryRunStepSchema = z.strictObject({
  stepId: StepIdSchema,
  /** Lần chạy thứ mấy của bước này, từ 1. */
  attempt: z.number().int().positive(),
  result: z.enum(['passed', 'failed', 'skipped']),
  /** Chỉ bước `decide`; null = "không chắc". */
  label: z.string().min(1).max(200).nullable().optional(),
  /** `when` đọc kết quả của bước khác bước `decide`: lúc chạy thật có thể đi khác. */
  dependsOnResult: z.literal(true).optional(),
});
export const DryRunOutputSchema = z.strictObject({
  /** Theo đúng thứ tự runner đi qua. */
  runs: z.array(DryRunStepSchema).max(WORKFLOW_EDIT_LIMITS.runs),
  end: z.strictObject({
    state: z.enum(['succeeded', 'failed', 'truncated']),
    /** Mã của runner (02 §13), ví dụ `stuck`; null = không có. */
    reason: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).nullable(),
  }),
});
export type DryRunOutput = z.infer<typeof DryRunOutputSchema>;

const projectSource = { message: 'source_needs_project', path: ['projectId'] };
const hasProject = (i: { source: string; projectId?: string | undefined }) => i.source !== 'project' || i.projectId !== undefined;
/** Đúng dòng của một nguồn, kể cả dòng bị che. Nguồn `project` đọc ở commit cấu hình mặc định. */
const one = { id: WorkflowIdSchema, source: WorkflowSourceSchema, projectId: IdSchema.optional() };
const jsonSchema = z.record(z.string(), z.unknown());

const notWorkflowFile = (p: { path: string }): boolean => !/\.ya?ml$/i.test(p.path);

export const WorkflowSaveInputSchema = z
  .strictObject({ yaml, prompts: promptsSchema, expectedHash: sha256.nullable(), opened: openedSchema.optional() })
  .refine((i) => i.prompts.every(notWorkflowFile), { message: 'prompt_is_workflow_file', path: ['prompts'] })
  .refine((i) => (i.opened ?? []).every((o) => i.prompts.some((p) => workflowFileKey(p.path) === workflowFileKey(o.path))), { message: 'opened_not_in_prompts', path: ['opened'] })
  .refine((i) => i.prompts.every((p) => utf8Bytes(p.text) <= WORKFLOW_TRUST_LIMITS.promptBytes), { message: 'prompt_too_large', path: ['prompts'] })
  .refine((i) => i.prompts.reduce((n, p) => n + utf8Bytes(p.text), 0) <= WORKFLOW_TRUST_LIMITS.promptTotalBytes, {
    message: 'prompts_too_large',
    path: ['prompts'],
  });

export const workflowEditQueries = {
  /** JSON Schema của `aidev/workflow@1` và của `with` từng loại bước (khoá = `uses`), để gợi ý khi gõ. */
  'workflow.schema': endpoint(EmptyInputSchema, z.strictObject({ schema: jsonSchema, steps: z.record(z.string().min(1).max(40), jsonSchema) })),
  /** Chữ gốc để mở và nhân bản. Prompt không đọc được thì không có trong `prompts`; `workflow.validate` báo lỗi đúng dòng. */
  'workflow.source': endpoint(z.strictObject(one).refine(hasProject, projectSource), z.strictObject({ yaml, hash: sha256, prompts: promptsSchema })),
  /**
   * Một file prompt đang có trong thư mục của người dùng, để mở khi bản đang soạn trỏ tới file mà bản đã lưu chưa dùng. Chỉ gọi được từ
   * giao diện. Không có file → `not_found`; file không đọc được đủ hay không phải UTF-8 → `unsupported`. `usedBy`: các workflow của người
   * dùng đang trỏ tới file này, kể cả workflow đang soạn; null = có file workflow không đọc được nên không biết chắc.
   */
  'workflow.promptFile': endpoint(
    z.strictObject({ path: WorkflowPromptPathSchema }).refine(notWorkflowFile, { message: 'prompt_is_workflow_file', path: ['path'] }),
    z.strictObject({ text: z.string().max(WORKFLOW_EDIT_LIMITS.text), hash: sha256, usedBy: z.array(WorkflowIdSchema).max(500).nullable() }),
  ),
  /**
   * Không ghi gì. `projectId` = "Kiểm tra theo project" (F05 R11). `author: 'ai'` = bản nháp do AI viết: thêm luật riêng của R12
   * (`aiDraftProblems`), mỗi chỗ sai là một lỗi có số dòng. `id` trùng một workflow của người dùng = bản sửa của workflow đó: chỗ bản
   * đang lưu đã có sẵn chỉ là cảnh báo, bước chắn bị bỏ hay bớt chạy cũng là cảnh báo (`lostGuards`). Chỉ thắt thêm luật, không cho thêm quyền gì.
   */
  'workflow.validate': endpoint(z.strictObject({ ...draft, ...rulesOf, projectId: IdSchema.optional(), author: z.literal('ai').optional() }), WorkflowValidateOutputSchema),
  /** Không gọi agent, không worktree, không ghi DB của app. Bản đang soạn có lỗi → `validation_failed` / `workflow_invalid`. */
  'workflow.dryRun': endpoint(z.strictObject({ ...draft, ...rulesOf, scenario: DryRunScenarioSchema }), DryRunOutputSchema),
} as const;

export const workflowEditCommands = {
  /**
   * Ghi vào thư mục của người dùng. `expectedHash`: `hash` lúc mở, null = tạo mới (đã có file → `conflict` / `workflow_exists`). Khác bản
   * trên đĩa, hay `id` trong YAML đã đổi → `conflict` / `workflow_changed`. Còn lỗi → `validation_failed` / `workflow_invalid`.
   * `prompts` là đủ và đúng các file mà workflow trỏ tới, kể cả file không sửa. Thiếu hay thừa → `validation_failed` / `prompts_mismatch`,
   * không ghi gì; `details.missing` / `details.extra` là tên các file, mỗi tên một dòng (`workflowPromptGaps`).
   * File prompt đã có trên đĩa mà bản đã lưu chưa dùng: nội dung giống hệt thì được, khác thì `conflict` / `workflow_exists`. `opened` cho
   * ghi đè đúng những file người dùng đã mở: file không còn đúng `hash` đó → `workflow_changed`; file có workflow khác dùng, hoặc không
   * biết chắc là không ai dùng, mà nội dung khác → `conflict` / `prompt_in_use`. `details.file` là tên file; không ghi gì.
   */
  'workflow.save': endpoint(WorkflowSaveInputSchema, z.strictObject({ id: WorkflowIdSchema, hash: sha256 })),
  /** Xoá hẳn workflow của người dùng, kèm prompt không workflow nào khác dùng. Khác bản trên đĩa → `conflict` / `workflow_changed`. */
  'workflow.delete': endpoint(z.strictObject({ id: WorkflowIdSchema, expectedHash: sha256 }), OkOutputSchema),
  /** Tạo file trong `targetDir`; `files` là đường dẫn so với thư mục đó. Đã có một file → `conflict` / `export_file_exists`, không ghi gì. */
  'workflow.export': endpoint(
    z.strictObject({ ...one, targetDir: z.string().min(1).max(4096) }).refine(hasProject, projectSource),
    z.strictObject({ files: z.array(z.string().min(1).max(260)).min(1).max(WORKFLOW_LIMITS.maxSteps + 1) }),
  ),
} as const;

/** `workflows`: thư mục của người dùng vừa đổi. `ids` rỗng = có đổi nhưng không rõ workflow nào (file hỏng): đọc lại cả danh sách. */
export const WorkflowsTopicEventSchema = z.strictObject({ type: z.literal('workflows_changed'), ids: z.array(WorkflowIdSchema).max(500) });
export type WorkflowsTopicEvent = z.infer<typeof WorkflowsTopicEventSchema>;

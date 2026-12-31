// Nhập kit nhiều workflow dạng YAML (F05 R14, AC-05-25 đến AC-05-28; T-05-51). Kiểm cả thư mục trước, rồi chép đúng những dòng người dùng
// chọn. Cả hai chỉ gọi được từ giao diện. Nhập không phải là tin cậy: workflow vừa chép vẫn `trust_required` (F05 R2b, INV-21).
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { WorkflowIdSchema } from '../workflow.ts';
import { endpoint } from './endpoint.ts';
import { type WorkflowDraftIssue, WorkflowDraftIssueSchema, workflowFileKey, WorkflowPromptPathSchema } from './workflow-edit.ts';

/** `workflows`: số dòng của một kit, cũng là số workflow app nạp được từ thư mục người dùng (F05 R1). `issues`: số lỗi trả về của một dòng. */
export const WORKFLOW_KIT_LIMITS = { workflows: 500, issues: 20 } as const;

/** `reason` của lỗi hai lệnh này (02 §13): thư mục đã khác lúc kiểm → `conflict`; không đọc được thư mục → `unsupported`. */
export const WORKFLOW_KIT_ERROR_REASONS = ['kit_changed', 'kit_unreadable'] as const;

/**
 * Vì sao dòng này mặc định bị bỏ qua. `kit`: file khác trong kit cùng `id`; `user`: người dùng đã có workflow này; `prompt`: ở đích đã có file
 * prompt cùng tên mà khác nội dung. `built_in`: trùng workflow có sẵn của app. Đổi `id` thì chép được cả bốn trường hợp.
 */
export const WORKFLOW_KIT_CLASHES = ['kit', 'user', 'prompt', 'built_in'] as const;
export const WorkflowKitClashSchema = z.enum(WORKFLOW_KIT_CLASHES);
export type WorkflowKitClash = z.infer<typeof WorkflowKitClashSchema>;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const dir = z.string().min(1).max(4096);
/** File workflow so với thư mục kit. Cùng luật tên với file prompt; đuôi `.yaml` hoặc `.yml`. */
const KitFileSchema = WorkflowPromptPathSchema.refine((p) => /\.ya?ml$/i.test(p), { message: 'not_workflow_file' });
const unique = <T>(list: readonly T[], key: (x: T) => string): boolean => new Set(list.map(key)).size === list.length;
const issues = z.array(WorkflowDraftIssueSchema).max(WORKFLOW_KIT_LIMITS.issues);

const hasError = (list: readonly Pick<WorkflowDraftIssue, 'severity'>[]): boolean => list.some((i) => i.severity === 'error');

export const WorkflowKitItemSchema = z
  .strictObject({
    path: KitFileSchema,
    /** null = không đọc được `id`. */
    id: WorkflowIdSchema.nullable(),
    /**
     * Như `workflow.validate` khi chưa chọn project, tính cả file prompt không có hay không đọc được. Có lỗi thì không chép được dòng
     * này, nên engine phải xếp lỗi trước cảnh báo rồi mới cắt ở trần, như `workflow.validate`.
     */
    issues,
    /**
     * Những thứ workflow cần mà project đang chọn chưa có: vai trò, check, provider, `/lệnh`, skill. Không chặn chép. Chưa chọn project thì
     * là cảnh báo (F05 R11).
     */
    needs: issues,
    /** Số lỗi và cảnh báo không trả về vì quá trần, cộng cả `issues` lẫn `needs`. */
    more: z.number().int().nonnegative(),
    clashes: z.array(WorkflowKitClashSchema).refine((c) => unique(c, String), { message: 'duplicate_clash' }),
  })
  .refine((i) => i.id !== null || hasError(i.issues), { message: 'no_id_needs_error', path: ['issues'] });
export type WorkflowKitItem = z.infer<typeof WorkflowKitItemSchema>;

export const WorkflowKitCheckOutputSchema = z.strictObject({
  /** Mã của mọi file đã đọc (workflow và prompt). Gửi lại khi chép. */
  hash: sha256,
  items: z.array(WorkflowKitItemSchema).max(WORKFLOW_KIT_LIMITS.workflows).refine((l) => unique(l, (i) => workflowFileKey(i.path)), { message: 'duplicate_path' }),
  /** Số file YAML không có dòng nào trong `items`: quá trần, hoặc tên file không dùng được. */
  left: z.number().int().nonnegative(),
  /** Số file workflow đang có trong thư mục của người dùng, để báo trước khi nhập quá `workflows`. */
  existing: z.number().int().nonnegative(),
});
export type WorkflowKitCheckOutput = z.infer<typeof WorkflowKitCheckOutputSchema>;

/** Đọc được `id` và không có lỗi nào. Trùng tên thì vẫn chép được, sau khi đổi `id`. */
export const kitItemImportable = (i: Pick<WorkflowKitItem, 'id' | 'issues'>): boolean => i.id !== null && !hasError(i.issues);

/** Dòng được chọn sẵn khi mở bảng. */
export const kitItemPreselected = (i: Pick<WorkflowKitItem, 'id' | 'issues' | 'clashes'>): boolean => kitItemImportable(i) && i.clashes.length === 0;

/** Số workflow sẽ không hiện ra nếu nhập thêm `adding` cái (F05 R1). */
export const kitOverLimit = (o: Pick<WorkflowKitCheckOutput, 'existing'>, adding: number): number => Math.max(0, o.existing + adding - WORKFLOW_KIT_LIMITS.workflows);

/** Lý do không chép, ngoài trùng tên. */
export const WORKFLOW_KIT_SKIP_REASONS = ['invalid', 'write_failed'] as const;
const PickSchema = z.strictObject({ path: KitFileSchema, id: WorkflowIdSchema });
const picks = z.array(PickSchema).max(WORKFLOW_KIT_LIMITS.workflows);

export const WorkflowKitImportInputSchema = z.strictObject({
  dir,
  hash: sha256,
  /** `id` khác `id` trong file = đổi tên; app sửa luôn đường dẫn file prompt. */
  items: picks
    .min(1)
    .refine((l) => unique(l, (i) => workflowFileKey(i.path)), { message: 'duplicate_path' })
    .refine((l) => unique(l, (i) => i.id), { message: 'duplicate_id' }),
});

export const WorkflowKitImportOutputSchema = z.strictObject({
  imported: picks,
  /**
   * Không chép. Lúc chép kiểm lại từ đầu, nên có thể `invalid` hoặc trùng tên dù lúc kiểm thì không; file đang có không bao giờ bị ghi đè.
   * `write_failed`: không ghi được đĩa. Dòng chép xong trước đó vẫn nằm ở `imported`, các dòng sau vẫn được thử.
   */
  skipped: z.array(PickSchema.extend({ reason: z.union([WorkflowKitClashSchema, z.enum(WORKFLOW_KIT_SKIP_REASONS)]) })).max(WORKFLOW_KIT_LIMITS.workflows),
});
export type WorkflowKitImportOutput = z.infer<typeof WorkflowKitImportOutputSchema>;

export const workflowKitQueries = {
  /** Không ghi gì, không gọi agent. */
  'workflow.kitCheck': endpoint(z.strictObject({ dir, projectId: IdSchema.optional() }), WorkflowKitCheckOutputSchema),
} as const;

export const workflowKitCommands = {
  /** Chép vào thư mục của người dùng. `hash` khác lúc kiểm → `conflict` / `kit_changed`, không chép gì. Không đổi mã "đã lưu hoặc xác nhận" (F05 R2b). */
  'workflow.kitImport': endpoint(WorkflowKitImportInputSchema, WorkflowKitImportOutputSchema),
} as const;

// Bảng loại bước: schema `with` của từng step type, dùng chung cho lúc nạp workflow và màn soạn (02 §3.8 quy tắc 2; F05 R4; F14 R17).
// Đúng schema mà bước dùng lúc chạy. Thêm loại bước thì thêm một dòng ở `RAW_WITH`, và khai ở `PR_USE` nếu dùng được với PR.
import { z } from 'zod';
import { CheckWithSchema, PolicyWithSchema } from './checks.ts';
import { DecideWithSchema } from './decide.ts';
import { ApprovalWithSchema, InputWithSchema } from './human.ts';
import { ReviewStepWithSchema } from './review.ts';
import { templatePaths } from './workflow-expr.ts';
import { AgentStepWithSchema, WorkflowSchema } from './workflow.ts';
import type { PrWorkflowBlock } from './pr-source.ts';
import type { ValidateWorkflowOptions } from './workflow-validate.ts';
import { GitCommitWithSchema, GitPrWithSchema } from './workspace.ts';

type StepSchema = NonNullable<ReturnType<ValidateWorkflowOptions['stepConfig']>>;

const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);

/**
 * Chuỗi có `{{…}}` chưa render thì chưa biết giá trị → để bước kiểm lúc chạy. Riêng trường cần số / boolean / object vẫn là
 * lỗi: render luôn ra chuỗi (02 §3.5). `templateMax`: trường có trần độ dài tính trên chính template nên kiểm luôn lúc nạp, lúc
 * chạy không kiểm lại (F14 R10). `validateWorkflow` chỉ gọi `safeParse` nên bọc đúng hàm đó.
 */
function beforeRender(schema: StepSchema, templateMax?: string): StepSchema {
  const safeParse = (raw: unknown) => {
    const issues = (schema.safeParse(raw).error?.issues ?? []).filter((e) => {
      const v = valueAt(raw, e.path);
      return e.code === 'invalid_type' || (e.code === 'too_big' && e.path.join('.') === templateMax) || typeof v !== 'string' || templatePaths(v).paths.length === 0;
    });
    return issues.length > 0 ? { success: false, error: { issues } } : { success: true, data: raw };
  };
  return { safeParse } as unknown as StepSchema;
}

/** Map, không tra thẳng object: `uses` là chữ của repo (`constructor` cũng đúng dạng tên step type). */
const RAW_WITH: ReadonlyMap<string, StepSchema> = new Map(Object.entries<StepSchema>({
  agent: AgentStepWithSchema, approval: ApprovalWithSchema, check: CheckWithSchema, decide: DecideWithSchema,
  'git.commit': GitCommitWithSchema, 'git.pr': GitPrWithSchema, input: InputWithSchema, policy: PolicyWithSchema,
  review: ReviewStepWithSchema,
}));
const STEP_WITH: ReadonlyMap<string, StepSchema> = new Map([...RAW_WITH].map(([uses, schema]) => [uses, beforeRender(schema, uses === 'decide' ? 'state' : undefined)]));

/** Step type danh mục nhận; phải trùng với step type engine đăng ký (`BUILTIN_STEP_TYPES`). */
export const WORKFLOW_STEP_TYPES: readonly string[] = [...STEP_WITH.keys()];

/**
 * Loại bước nào dùng được với session bắt đầu từ PR (F10 R20, T-10-72): `true`, hoặc lý do không dùng được. Session đó chạy trên code của
 * người ngoài và không được ghi hay đẩy gì, nên chỉ khai `true` sau khi đã xét hai điều này. `agent` còn tuỳ `profile`, `check` còn phải
 * được đồng ý: luật ở lõi.
 */
const PR_USE: ReadonlyMap<string, true | PrWorkflowBlock> = new Map(Object.entries<true | PrWorkflowBlock>({
  agent: true, approval: true, check: true, decide: true, 'git.commit': 'git_commit', 'git.pr': 'git_pr', input: true, policy: true, review: true,
}));
/** Loại bước chưa khai → `step_type`: loại mới không tự nhiên dùng được với PR. */
export const prStepUse = (uses: string): true | PrWorkflowBlock => PR_USE.get(uses) ?? 'step_type';

type JsonSchema = Record<string, unknown>;
const toJson = (s: z.ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any', reused: 'inline' }) as JsonSchema;
let json: { schema: JsonSchema; steps: Record<string, JsonSchema> } | undefined;
/**
 * JSON Schema của workflow và của `with` từng loại bước người viết khai được (không có `policy`, bước tự chèn), để gợi ý khi gõ
 * (F05 R4). `refine` không diễn đạt được thì bỏ: lỗi thật do `validateWorkflow` báo. Sinh một lần.
 */
export function workflowJsonSchemas(): NonNullable<typeof json> {
  json ??= { schema: toJson(WorkflowSchema), steps: Object.fromEntries([...RAW_WITH].filter(([uses]) => uses !== 'policy').map(([uses, s]) => [uses, toJson(s)])) };
  return json;
}

/** `stepConfig` của `validateWorkflow`; `undefined` = không có loại bước này. */
export const workflowStepConfig: ValidateWorkflowOptions['stepConfig'] = (uses) => STEP_WITH.get(uses);

// Bảng loại bước: schema `with` của từng step type, dùng chung cho lúc nạp workflow và màn soạn (02 §3.8 quy tắc 2; F05 R4; F14 R17).
// Đúng schema mà bước dùng lúc chạy. Thêm loại bước thì thêm một dòng ở `STEP_WITH`.
import { CheckWithSchema, PolicyWithSchema } from './checks.ts';
import { DecideWithSchema } from './decide.ts';
import { ApprovalWithSchema, InputWithSchema } from './human.ts';
import { templatePaths } from './workflow-expr.ts';
import { AgentStepWithSchema } from './workflow.ts';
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
const STEP_WITH: ReadonlyMap<string, StepSchema> = new Map(Object.entries<StepSchema>({
  agent: AgentStepWithSchema, approval: ApprovalWithSchema, check: CheckWithSchema, decide: DecideWithSchema,
  'git.commit': GitCommitWithSchema, 'git.pr': GitPrWithSchema, input: InputWithSchema, policy: PolicyWithSchema,
}).map(([uses, schema]) => [uses, beforeRender(schema, uses === 'decide' ? 'state' : undefined)]));

/** Step type danh mục nhận; phải trùng với step type engine đăng ký (`BUILTIN_STEP_TYPES`). */
export const WORKFLOW_STEP_TYPES: readonly string[] = [...STEP_WITH.keys()];

/** `stepConfig` của `validateWorkflow`; `undefined` = không có loại bước này. */
export const workflowStepConfig: ValidateWorkflowOptions['stepConfig'] = (uses) => STEP_WITH.get(uses);

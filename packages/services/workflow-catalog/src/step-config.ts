// Schema `with` của step type cho `validateWorkflow` lúc nạp (02 §3.8 quy tắc 2; F14 R17): chính schema mà bước dùng lúc chạy.
import {
  AgentStepWithSchema, ApprovalWithSchema, CheckWithSchema, DecideWithSchema, GitCommitWithSchema, GitPrWithSchema, InputWithSchema,
  PolicyWithSchema, templatePaths, type ValidateWorkflowOptions,
} from '@aidev/contracts';

type StepSchema = NonNullable<ReturnType<ValidateWorkflowOptions['stepConfig']>>;

const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === 'object' ? (v as Record<PropertyKey, unknown>)[k] : undefined), root);

/**
 * Chuỗi có `{{…}}` chưa render thì chưa biết giá trị → để bước kiểm lúc chạy. Riêng trường cần số / boolean / object vẫn là
 * lỗi: render luôn ra chuỗi (02 §3.5). `templateMax`: trường có trần độ dài tính trên chính template nên kiểm luôn lúc nạp, lúc
 * chạy không kiểm lại (F14 R10). `validateWorkflow` chỉ gọi `safeParse` nên bọc đúng hàm đó (package này không có zod).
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

export const stepConfig: ValidateWorkflowOptions['stepConfig'] = (uses) => STEP_WITH.get(uses);

// Chạy thử (F05 R7; AC-05-05, AC-05-11; T-05-26): bước giả theo kịch bản. Luồng điều khiển là của runner thật do engine-host chạy
// trên DB trong bộ nhớ (`DryRunPort`); ở đây chỉ có kết quả từng bước và cách đọc kết quả ra.
import {
  apiError, ApiFailure, type ApiOutput, decideLabels, type DecideWith, DecideWithSchema, type DryRunScenario, type Finding, type HumanOutcome, parseWhen,
  type Params, RenderedDecideWithSchema, requestMode, type StepRunReason, stepTextFiles, type Workflow, type WorkflowStep,
} from '@aidev/contracts';
import { type HumanRequest, type ReviewPort, type StepContext, type StepRegistry, type StepResult, withPolicySteps } from '@aidev/kernel';
import { type Draft, type DraftPorts, fileKey, validWorkflow } from '@aidev/service-workflow-library';

/** Một lần chạy thử đưa cho engine-host. */
export interface DryRunJob {
  workflow: Workflow;
  request: string | null;
  params: Params;
  /** `prompt_file`, `criteria_file` → nội dung. */
  prompts: ReadonlyMap<string, string>;
  steps: StepRegistry;
  /** Người duyệt giả: mọi yêu cầu có quyết định ngay, lõi áp quyết định như thật. */
  review: ReviewPort;
}

export interface DryRunTrace {
  runs: { id: string; stepId: string; attempt: number; result: 'passed' | 'failed' | 'skipped' }[];
  end: ApiOutput<'workflow.dryRun'>['end'];
}

/** Chạy runner thật của lõi, không chạm DB của app, provider, git hay tiến trình con. */
export type DryRunPort = (job: DryRunJob) => Promise<DryRunTrace>;

/** Kịch bản nhắc bước hay nhãn không có trong bản đang soạn: báo lỗi, không lặng lẽ chạy như chưa đặt. */
function checkScenario(steps: readonly WorkflowStep[], s: DryRunScenario): void {
  const byId = new Map(steps.map((x) => [x.id, x]));
  const fieldErrors: Record<string, string> = {};
  for (const id of Object.keys(s.fail)) if (!byId.has(id)) fieldErrors[`fail.${id}`] = 'unknown';
  for (const [id, label] of Object.entries(s.labels)) {
    const step = byId.get(id);
    const w = DecideWithSchema.safeParse(step?.with);
    if (step?.uses !== 'decide') fieldErrors[`labels.${id}`] = 'unknown';
    else if (label !== null && w.success && !decideLabels(w.data.question).includes(label)) fieldErrors[`labels.${id}`] = 'enum';
  }
  if (Object.keys(fieldErrors).length > 0) throw new ApiFailure(apiError('validation_failed', 'Kịch bản chạy thử không khớp workflow', { fieldErrors }));
}

/** Kết quả của người khi bước chờ người trượt: có `on_changes` là "Yêu cầu sửa" (lõi quay lại bước đó), không thì từ chối. */
function humanOutcome(req: HumanRequest, failing: boolean): HumanOutcome {
  if (!failing) return req.type === 'input' ? { decision: 'submit', values: {} } : { decision: 'approve' };
  return req.type === 'approval' && req.onChanges !== undefined ? { decision: 'request_changes', comment: '' } : { decision: 'reject', comment: '' };
}

/** Lý do như bước thật khi trượt; loại khác là `step_failed`. Không lý do nào ở đây làm runner bỏ qua `on_fail`. */
const FAIL_REASON: ReadonlyMap<string, StepRunReason> = new Map([['decide', 'decision_uncertain'], ['policy', 'policy_violation']]);

/** Bước `review` giả trượt lần nào cũng báo đúng finding này, để luật dừng khi kẹt (F07 R6) của lõi thấy hai vòng giống nhau (T-05-35). */
const REVIEW_FINDING: Finding = { file: null, line: null, severity: 'major', message: 'Finding giả của chạy thử', source: 'review' };

/** Bước giả của một lần chạy; `labels` ghi nhãn đã trả theo step run để hiện ra. */
function scriptedSteps(steps: readonly WorkflowStep[], scenario: DryRunScenario): Pick<DryRunJob, 'steps' | 'review'> & { labels: ReadonlyMap<string, string | null> } {
  // Map, không tra thẳng object: `constructor` cũng là tên bước hợp lệ.
  const left = new Map(Object.entries(scenario.fail));
  // Không đặt nhãn → phương án đầu theo thứ tự tác giả viết; snapshot của lõi sắp lại khoá nên không lấy từ đó.
  const chosen = new Map<string, string | null>(steps.flatMap((s) => {
    const w = s.uses === 'decide' ? DecideWithSchema.safeParse(s.with) : null;
    return w?.success ? [[s.id, decideLabels(w.data.question)[0] ?? null] as const] : [];
  }));
  for (const [id, label] of Object.entries(scenario.labels)) chosen.set(id, label);
  const labels = new Map<string, string | null>();
  const outcomes = new Map<string, HumanOutcome>();
  /** Step run → bước, vì yêu cầu chờ người chỉ mang id step run. */
  const stepOf = new Map<string, string>();
  const failing = (id: string): boolean => {
    const n = left.get(id) ?? 0;
    left.set(id, n - 1);
    return n > 0;
  };
  const review: ReviewPort = {
    newApproval: (at, req) => {
      outcomes.set(at.stepRunId, humanOutcome(req, failing(stepOf.get(at.stepRunId) ?? '')));
      return { approvalId: at.stepRunId, write: () => 'ok' };
    },
    outcome: (id) => outcomes.get(id) ?? null,
    pending: () => 0,
  };
  const decide = (ctx: StepContext): StepResult => {
    const c = ctx.config as DecideWith;
    const picked = chosen.get(ctx.step.id);
    const label = picked === undefined ? (decideLabels(c.question)[0] ?? null) : picked;
    labels.set(ctx.stepRunId, label);
    if (label !== null) return { status: 'passed', output: { label } };
    if (c.on_uncertain === 'fail') return { status: 'failed', reason: 'decision_uncertain', findings: [] };
    // `human`: chưa biết người sẽ chọn gì, nên không nhãn nào khớp.
    return { status: 'passed', output: { label: typeof c.on_uncertain === 'object' ? c.on_uncertain.default : null } };
  };
  const run = async (ctx: StepContext): Promise<StepResult> => {
    // Nhường vòng lặp sự kiện: 500 lượt liền nhau không được làm engine đứng.
    await new Promise((resolve) => setImmediate(resolve));
    const { id, uses } = ctx.step;
    stepOf.set(ctx.stepRunId, id);
    if (uses === 'approval') return ctx.human.requestApproval({ kind: 'changes', title: id, payload: {}, ...onChanges(ctx.config) });
    if (uses === 'input') return ctx.human.requestInput({ question: id, schema: {} });
    if (failing(id)) return { status: 'failed', reason: FAIL_REASON.get(uses) ?? 'step_failed', findings: uses === 'review' ? [REVIEW_FINDING] : [], output: {} };
    return uses === 'decide' ? decide(ctx) : { status: 'passed', output: {} };
  };
  const type = (id: string) => ({
    id, run, defaults: { timeoutMin: 1, resumable: false, writes: false },
    parseConfig: (raw: unknown): unknown => (id === 'decide' ? RenderedDecideWithSchema.parse(raw) : raw),
  });
  return { steps: { get: type }, review, labels };
}

function onChanges(config: unknown): { onChanges?: string } {
  const to = (config as { on_changes?: string } | undefined)?.on_changes;
  return to === undefined ? {} : { onChanges: to };
}

/** `when` đọc output của bước khác `decide`: bước giả không biết output thật. Trạng thái bước thì kịch bản đã định. */
function dependsOnResult(s: WorkflowStep, uses: ReadonlyMap<string, string>): boolean {
  const [root, id = '', field] = (s.when === undefined ? '' : (parseWhen(s.when)?.path ?? '')).split('.');
  return root === 'steps' && field === 'output' && uses.get(id) !== 'decide';
}

async function promptTexts(w: Workflow, d: Draft, ports: DraftPorts): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const file of new Set(stepTextFiles(w).map((f) => f.path))) {
    out.set(file, d.prompts?.find((p) => fileKey(p.path) === fileKey(file))?.text ?? (await ports.promptText(file)) ?? '');
  }
  return out;
}

export async function dryRunDraft(d: Draft, scenario: DryRunScenario, ports: DraftPorts & { dryRun: DryRunPort }): Promise<ApiOutput<'workflow.dryRun'>> {
  const w = await validWorkflow(d, ports);
  const steps = new Map(withPolicySteps(w).steps.map((s) => [s.id, s]));
  checkScenario([...steps.values()], scenario);
  const { labels, ...fake } = scriptedSteps(w.steps, scenario);
  const { runs, end } = await ports.dryRun({
    workflow: w, request: requestMode(w) === 'none' ? null : 'Chạy thử', params: scenario.params, prompts: await promptTexts(w, d, ports), ...fake,
  });
  const uses = new Map([...steps].map(([id, s]) => [id, s.uses]));
  const unknown = new Set([...steps.values()].filter((s) => dependsOnResult(s, uses)).map((s) => s.id));
  return {
    runs: runs.map(({ id, ...r }) => ({
      ...r, ...(labels.has(id) ? { label: labels.get(id) ?? null } : {}), ...(unknown.has(r.stepId) ? { dependsOnResult: true as const } : {}),
    })),
    end,
  };
}

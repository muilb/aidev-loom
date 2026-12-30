// Engine giả của khung chạy thử (F05 R7; T-05-32): `workflow.get` và `workflow.dryRun`. Luồng điều khiển theo đúng
// `engine-host/src/dry-run.ts` và `workflow-library/src/scenario.ts`: quay lại, số lần tối đa, `on_changes`, nhãn, cắt ở 500 lượt.
import {
  apiError, ApiFailure, evalWhen, parseWhen, validateSessionInput, WORKFLOW_EDIT_LIMITS, WORKFLOW_SCHEMA, type ApiOutput, type ApiParsedInput, type DryRunOutput, type DryRunScenario, type Params,
  type Workflow,
} from '@aidev/contracts';
import { fakeHash, paramsOf } from '../fake-mine.ts';
import { fakeValidate, type FakeValidateOptions } from '../fake-validate.ts';
import { readField, type WorkflowText } from '../editor/yaml-text.ts';
import { labelsOf, parseSteps, type ParsedStep } from './fake-yaml.ts';

/** Yêu cầu sửa của người duyệt, như lõi. */
const MAX_CHANGES = 3;

function checkScenario(steps: readonly ParsedStep[], s: DryRunScenario): void {
  const byId = new Map(steps.map((x) => [x.id, x]));
  const fieldErrors: Record<string, string> = {};
  for (const id of Object.keys(s.fail)) if (!byId.has(id)) fieldErrors[`fail.${id}`] = 'unknown';
  for (const [id, label] of Object.entries(s.labels)) {
    const step = byId.get(id);
    if (step?.uses !== 'decide') fieldErrors[`labels.${id}`] = 'unknown';
    else if (label !== null && !labelsOf(step).includes(label)) fieldErrors[`labels.${id}`] = 'enum';
  }
  if (Object.keys(fieldErrors).length > 0) throw new ApiFailure(apiError('validation_failed', 'Kịch bản chạy thử không khớp workflow', { fieldErrors }));
}

function dependsOnResult(s: ParsedStep, uses: ReadonlyMap<string, string>): boolean {
  const [root, id = '', name] = (s.when === null ? '' : (parseWhen(s.when)?.path ?? '')).split('.');
  return root === 'steps' && name === 'output' && uses.get(id) !== 'decide';
}

interface StepOutcome {
  passed: boolean;
  /** Vắng = không phải bước `decide`, hoặc bước đó trượt theo kịch bản. */
  label?: string | null;
  output: Record<string, unknown>;
}

function outcomeOf(s: ParsedStep, fails: boolean, scenario: DryRunScenario): StepOutcome {
  if (fails) return { passed: false, output: {} };
  if (!s.decide) return { passed: true, output: {} };
  const chosen = new Map(Object.entries(scenario.labels)).get(s.id);
  const label = chosen === undefined ? (labelsOf(s)[0] ?? null) : chosen;
  const { on_uncertain: other } = s.decide;
  if (label !== null) return { passed: true, label, output: { label } };
  if (other === 'fail') return { passed: false, label, output: {} };
  return { passed: true, label, output: { label: typeof other === 'object' ? other.default : null } };
}

function walk(steps: readonly ParsedStep[], scenario: DryRunScenario, params: Params): DryRunOutput {
  const runs: DryRunOutput['runs'] = [];
  const uses = new Map(steps.map((s) => [s.id, s.uses]));
  const left = new Map(Object.entries(scenario.fail));
  const [attempts, backs] = [new Map<string, number>(), new Map<string, number>()];
  const done: Record<string, { status: string; output: Record<string, unknown> }> = {};
  const failed = (reason: string): DryRunOutput => ({ runs, end: { state: 'failed', reason } });
  const goBack = (s: ParsedStep, to: string, max: number): number | null => {
    const n = backs.get(s.id) ?? 0;
    backs.set(s.id, n + 1);
    return n < max ? steps.findIndex((x) => x.id === to) : null;
  };
  for (let i = 0; i < steps.length;) {
    if (runs.length >= WORKFLOW_EDIT_LIMITS.runs) return { runs, end: { state: 'truncated', reason: null } };
    const s = steps[i] as ParsedStep;
    const attempt = (attempts.get(s.id) ?? 0) + 1;
    attempts.set(s.id, attempt);
    const base = { stepId: s.id, attempt, ...(dependsOnResult(s, uses) ? { dependsOnResult: true as const } : {}) };
    const when = s.when === null ? null : parseWhen(s.when);
    if (when && !evalWhen(when, { params, steps: done })) {
      runs.push({ ...base, result: 'skipped' });
      done[s.id] = { status: 'skipped', output: {} };
      i++;
      continue;
    }
    const n = left.get(s.id) ?? 0;
    left.set(s.id, n - 1);
    const r = outcomeOf(s, n > 0, scenario);
    runs.push({ ...base, result: r.passed ? 'passed' : 'failed', ...(r.label === undefined ? {} : { label: r.label }) });
    done[s.id] = { status: r.passed ? 'passed' : 'failed', output: r.output };
    if (r.passed || s.onFail === 'continue') {
      i++;
      continue;
    }
    if (s.uses === 'policy') return failed('policy_violation');
    if (s.uses === 'approval' && s.onChanges === null) return failed('approval_rejected');
    const to = s.onChanges !== null ? goBack(s, s.onChanges, MAX_CHANGES) : typeof s.onFail === 'object' ? goBack(s, s.onFail.goto, s.onFail.maxAttempts) : null;
    if (to === null) return failed('step_failed');
    i = to;
  }
  return { runs, end: { state: 'succeeded', reason: null } };
}

const withOf = (s: ParsedStep): Record<string, unknown> | undefined => (s.uses === 'agent' ? { role: 'assistant', profile: 'read-only', prompt: 'x' } : s.decide ? { ...s.decide } : undefined);

export interface FakeDryRunSources extends FakeValidateOptions {
  /** Chữ gốc của một dòng, cùng nguồn với `workflow.source`; không có thì ném. */
  source(input: ApiParsedInput<'workflow.get'>): WorkflowText & { source: ApiOutput<'workflow.get'>['source'] };
}

export function createFakeDryRun({ source, ...options }: FakeDryRunSources) {
  return {
    'workflow.get': (input: ApiParsedInput<'workflow.get'>): ApiOutput<'workflow.get'> => {
      const text = source(input);
      const workflow = {
        schema: WORKFLOW_SCHEMA, id: input.id, title: readField(text.yaml, 'title') ?? input.id, params: paramsOf(text.yaml),
        steps: parseSteps(text.yaml).filter((s) => !s.auto).map((s) => ({ id: s.id, uses: s.uses, ...(s.when === null ? {} : { when: s.when }), with: withOf(s) })),
      } as Workflow;
      return { workflow, source: text.source, hash: fakeHash(text.yaml) };
    },
    'workflow.dryRun': ({ scenario, ...draft }: ApiParsedInput<'workflow.dryRun'>): ApiOutput<'workflow.dryRun'> => {
      const first = fakeValidate(draft, options).issues.find((i) => i.severity === 'error');
      if (first) throw new ApiFailure(apiError('validation_failed', `Workflow còn lỗi (dòng ${first.line}): ${first.message}`, { reason: 'workflow_invalid' }));
      const steps = parseSteps(draft.yaml);
      checkScenario(steps, scenario);
      const r = validateSessionInput({ params: paramsOf(draft.yaml), input: { request: 'none' } }, { params: scenario.params });
      if (!r.ok) throw new ApiFailure(apiError(r.code, 'fake: tham số', { fieldErrors: r.fieldErrors }));
      return walk(steps, scenario, r.value.params);
    },
  };
}

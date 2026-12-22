// T-05-08: contract F05 (api/workflow.ts): bước Xem trước có when / onFail, dòng trùng id (overridden + effective),
// workflow.list includeShadowed / skipped, workflow.get / preview theo source.
import { describe, expect, it } from 'vitest';
import {
  ENGINE_QUERIES,
  PreviewOnFailSchema,
  PreviewStepSchema,
  WORKFLOW_LIMITS,
  WORKFLOW_SKIP_REASONS,
  WorkflowPreviewSchema,
  WorkflowSummarySchema,
  checkSchemaVersion,
  previewOnFail,
} from '../src/index.ts';

const summary = {
  id: 'implement',
  title: 'Thực hiện một thay đổi',
  description: null,
  source: 'project',
  stepCount: 7,
  input: { request: 'required' },
  params: {},
  workspace: 'worktree',
  overridden: true,
  effective: true,
} as const;

describe('T-05-08 workflow.preview: bước có when / onFail', () => {
  it('AC-05-09 (một phần: contract): test ✕→ code là onFail object, bước policy tự chèn có auto', () => {
    const test = { id: 'test', uses: 'check', skipped: false, auto: false, when: null, onFail: { goto: 'code', maxAttempts: 3, feedback: 'findings' } };
    const policy = { id: 'policy', uses: 'policy', skipped: false, auto: true, when: null, onFail: 'stop' };
    const plan = { id: 'approve-plan', uses: 'approval', skipped: true, auto: false, when: 'params.approvePlan', onFail: 'stop' };
    for (const s of [test, policy, plan]) expect(PreviewStepSchema.safeParse(s).success).toBe(true);
    expect(PreviewStepSchema.safeParse({ ...plan, when: 'params.(' }).success).toBe(false);
    expect(PreviewStepSchema.safeParse({ ...test, onFail: { goto: 'code', max_attempts: 3, feedback: 'findings' } }).success).toBe(false);
    expect(PreviewOnFailSchema.safeParse({ goto: 'code', maxAttempts: 21, feedback: 'none' }).success).toBe(false);
    const { when: _w, ...noWhen } = plan;
    expect(PreviewStepSchema.safeParse(noWhen).success).toBe(false);
  });

  it('AC-05-09 (một phần: contract): previewOnFail đổi on_fail YAML sang camelCase, vắng → stop', () => {
    expect(previewOnFail(undefined)).toBe('stop');
    expect(previewOnFail('continue')).toBe('continue');
    expect(previewOnFail({ goto: 'code', max_attempts: 2, feedback: 'none' })).toEqual({ goto: 'code', maxAttempts: 2, feedback: 'none' });
  });
});

describe('T-05-08 dòng trùng id giữa các nguồn', () => {
  it('AC-05-08 (một phần: contract): cả hai dòng trùng id có overridden; dòng bị che có effective false', () => {
    expect(WorkflowSummarySchema.safeParse(summary).success).toBe(true);
    expect(WorkflowSummarySchema.safeParse({ ...summary, source: 'built-in', effective: false }).success).toBe(true);
    expect(WorkflowSummarySchema.safeParse({ ...summary, overridden: false, effective: false }).success).toBe(false);
    const { effective: _e, ...noEffective } = summary;
    expect(WorkflowSummarySchema.safeParse(noEffective).success).toBe(false);
  });

  it('AC-05-15 (một phần: contract): workflow.list nhận includeShadowed; get / preview nhận source để xem dòng bị che', () => {
    expect(ENGINE_QUERIES['workflow.list'].input.safeParse({ includeShadowed: true }).success).toBe(true);
    expect(ENGINE_QUERIES['workflow.list'].input.safeParse({}).success).toBe(true);
    expect(ENGINE_QUERIES['workflow.list'].input.safeParse({ includeShadowed: 'yes' }).success).toBe(false);
    expect(ENGINE_QUERIES['workflow.get'].input.safeParse({ id: 'implement', source: 'built-in' }).success).toBe(true);
    expect(ENGINE_QUERIES['workflow.get'].input.safeParse({ id: 'implement', source: 'team' }).success).toBe(false);
    expect(ENGINE_QUERIES['workflow.preview'].input.safeParse({ id: 'implement', source: 'project' }).success).toBe(true);
  });
});

describe('T-05-08 file workflow bị bỏ qua', () => {
  const output = ENGINE_QUERIES['workflow.list'].output;
  const skipped = { file: '.aidev/workflows/a.yaml', reason: 'invalid', message: 'steps.0.id: Required' };

  it('F05 R1, 02 §3.9b: workflow.list trả skipped; vắng vẫn hợp lệ (engine chưa điền)', () => {
    expect(output.safeParse({ items: [] }).success).toBe(true);
    expect(output.safeParse({ items: [], skipped: [] }).success).toBe(true);
    for (const reason of WORKFLOW_SKIP_REASONS) {
      const major = reason === 'unsupported_major' ? { major: 2 } : {};
      expect(output.safeParse({ items: [], skipped: [{ ...skipped, reason, ...major }] }).success, reason).toBe(true);
    }
  });

  it('02 §3.9b: major có và chỉ có khi unsupported_major, là số mà checkSchemaVersion trả', () => {
    const ok = (s: object) => output.safeParse({ items: [], skipped: [{ ...skipped, ...s }] }).success;
    expect(ok({ reason: 'unsupported_major' })).toBe(false);
    for (const reason of WORKFLOW_SKIP_REASONS) if (reason !== 'unsupported_major') expect(ok({ reason, major: 2 }), reason).toBe(false);
    for (const tag of ['aidev/workflow@0', 'aidev/workflow@2', 'aidev/workflow@9999']) {
      const v = checkSchemaVersion({ schema: tag }, 'workflow');
      expect(v).toMatchObject({ ok: false, reason: 'unsupported_major' });
      expect(ok({ reason: 'unsupported_major', major: 'major' in v ? v.major : -1 }), tag).toBe(true);
    }
    for (const major of [-1, 1.5, 10_000, '2']) expect(ok({ reason: 'unsupported_major', major }), String(major)).toBe(false);
  });

  it('INV-11: lý do lạ, thiếu trường, trường thừa, quá dài, quá 500 mục → bị từ chối', () => {
    const { message: _message, ...noMessage } = skipped;
    for (const bad of [{ ...skipped, reason: 'khác' }, noMessage, { ...skipped, extra: 1 }, { ...skipped, file: '' }, { ...skipped, message: 'x'.repeat(1001) }]) {
      expect(output.safeParse({ items: [], skipped: [bad] }).success).toBe(false);
    }
    expect(output.safeParse({ items: [], skipped: Array.from({ length: 500 }, () => skipped) }).success).toBe(true);
    expect(output.safeParse({ items: [], skipped: Array.from({ length: 501 }, () => skipped) }).success).toBe(false);
  });
});

describe('T-05-08 trần bước Xem trước', () => {
  it('INV-11: steps ≤ 60 (30 bước + policy trước mỗi git.pr)', () => {
    const steps = WorkflowPreviewSchema.shape.steps;
    const step = { id: 'code', uses: 'agent', skipped: false, auto: false, when: null, onFail: 'stop' };
    expect(steps.safeParse(Array.from({ length: 2 * WORKFLOW_LIMITS.maxSteps }, () => step)).success).toBe(true);
    expect(steps.safeParse(Array.from({ length: 2 * WORKFLOW_LIMITS.maxSteps + 1 }, () => step)).success).toBe(false);
  });
});

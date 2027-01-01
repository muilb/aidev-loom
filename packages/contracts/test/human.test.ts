import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AgentStepWithSchema,
  ApprovalDecideInputSchema,
  ApprovalDecidedPayloadSchema,
  ApprovalPayloadSchema,
  ApprovalSummarySchema,
  ApprovalWithSchema,
  DECIDE_LIMITS,
  ENGINE_COMMANDS,
  FindingDismissInputSchema,
  FindingDismissedPayloadSchema,
  InputSubmitSchema,
  InputWithSchema,
  PolicyOverridePayloadSchema,
  apiKind,
  parseExpiresIn,
  validateInputValues,
  validateWorkflow,
  type InputSchemaSpec,
} from '../src/index.ts';
import { PARAMS_WORKFLOW } from '@aidev/contracts/testing';

const ID = '01J0000000000000000000000A';
const SID = '01J0000000000000000000000S';
const SHA = 'b'.repeat(40);

describe('step approval (F09 R2, R5, R6)', () => {
  it('ví dụ spec F09 §4 hợp lệ; show mặc định rỗng', () => {
    expect(ApprovalWithSchema.parse({ title: 'Duyệt plan: {{session.title}}', show: ['plan', 'diff', 'checks'], on_changes: 'plan', expires_in: '24h' })).toMatchObject({
      show: ['plan', 'diff', 'checks'],
    });
    expect(ApprovalWithSchema.parse({ title: 'OK?' }).show).toEqual([]);
  });

  it('strict, show không trùng / không lạ, expires_in đúng cú pháp', () => {
    expect(ApprovalWithSchema.safeParse({ title: 'x', auto: true }).success).toBe(false);
    expect(ApprovalWithSchema.safeParse({ title: 'x', show: ['diff', 'diff'] }).success).toBe(false);
    expect(ApprovalWithSchema.safeParse({ title: 'x', show: ['logs'] }).success).toBe(false);
    for (const e of ['24', '1s', '0h', '31d', '1.5h', ' 2h']) expect(ApprovalWithSchema.safeParse({ title: 'x', expires_in: e }).success, e).toBe(false);
  });

  it('parseExpiresIn: m / h / d, từ 1 phút tới 30 ngày', () => {
    expect(parseExpiresIn('24h')).toBe(86_400_000);
    expect(parseExpiresIn('1m')).toBe(60_000);
    expect(parseExpiresIn('30d')).toBe(30 * 86_400_000);
    expect(parseExpiresIn('31d')).toBeNull();
    expect(parseExpiresIn('h')).toBeNull();
  });

  const reg: Record<string, z.ZodType> = { agent: AgentStepWithSchema, approval: ApprovalWithSchema };
  const opts = { stepConfig: (uses: string) => reg[uses] };
  const plan = { id: 'plan', uses: 'agent', with: { role: 'coder', profile: 'read-only', prompt: 'lập plan' } };
  const wf = (approval: Record<string, unknown>) => ({ ...PARAMS_WORKFLOW, steps: [plan, { id: 'ok', uses: 'approval', ...approval }] });

  it('on_changes phải là bước đứng trước (quy tắc 3)', () => {
    expect(validateWorkflow(wf({ with: { title: 'x', on_changes: 'plan' } }), opts).ok).toBe(true);
    expect(validateWorkflow(wf({ with: { title: 'x', on_changes: 'later' } }), opts)).toMatchObject({
      ok: false,
      issues: [{ rule: 3, code: 'on_changes_not_before', path: ['steps', 1, 'with', 'on_changes'] }],
    });
  });

  it('when của approval chỉ tham chiếu params.* (R5)', () => {
    const p = Object.keys(PARAMS_WORKFLOW.params ?? {})[0] ?? 'x';
    expect(validateWorkflow(wf({ with: { title: 'x' }, when: `params.${p}` }), opts).ok).toBe(true);
    expect(validateWorkflow(wf({ with: { title: 'x' }, when: 'steps.plan.output.skip' }), opts)).toMatchObject({
      ok: false,
      issues: [{ rule: 4, code: 'approval_when_not_params', path: ['steps', 1, 'when'] }],
    });
  });
});

describe('step input + validateInputValues (F09 R3)', () => {
  const spec: InputSchemaSpec = {
    scope: { type: 'enum', values: ['smoke', 'full'] },
    note: { type: 'string', max_length: 5 },
    count: { type: 'integer', min: 1, max: 10 },
    dry: { type: 'boolean' },
  };

  it('ví dụ spec hợp lệ; schema sai bị từ chối', () => {
    expect(InputWithSchema.safeParse({ question: 'Chọn phạm vi test', schema: { scope: { type: 'enum', values: ['smoke', 'full'] } } }).success).toBe(true);
    expect(InputWithSchema.safeParse({ question: 'x', schema: {} }).success).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'x', schema: { a: { type: 'enum', values: [] } } }).success).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'x', schema: { a: { type: 'enum', values: ['a', 'a'] } } }).success).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'x', schema: { a: { type: 'date' } } }).success).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'x', schema: { a: { type: 'integer', min: 5, max: 1 } } }).success).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'x', schema: { 'bad-name': { type: 'boolean' } } }).success).toBe(false);
  });

  it('giá trị đúng → ok, trả đúng các trường', () => {
    expect(validateInputValues(spec, { scope: 'full', note: 'abc', count: 3, dry: false })).toEqual({
      ok: true,
      values: { scope: 'full', note: 'abc', count: 3, dry: false },
    });
  });

  it('thiếu / lạ / sai kiểu / ngoài miền → lỗi theo trường', () => {
    const r = validateInputValues(spec, { scope: 'all', note: 'toolong', count: 0, extra: 1 });
    expect(r).toEqual({
      ok: false,
      errors: [
        { field: 'scope', code: 'not_in_enum' },
        { field: 'note', code: 'too_long' },
        { field: 'count', code: 'below_min' },
        { field: 'dry', code: 'missing' },
        { field: 'extra', code: 'unknown' },
      ],
    });
    expect(validateInputValues(spec, { scope: 1, note: ' ', count: 1.5, dry: 'yes' })).toMatchObject({
      ok: false,
      errors: [
        { field: 'scope', code: 'type' },
        { field: 'note', code: 'empty' },
        { field: 'count', code: 'type' },
        { field: 'dry', code: 'type' },
      ],
    });
    expect(validateInputValues({ c: { type: 'integer', max: 2 } }, { c: 3 })).toEqual({ ok: false, errors: [{ field: 'c', code: 'above_max' }] });
  });

  it('cấm tên trường trùng thuộc tính sẵn có của object; giá trị kế thừa không tính', () => {
    for (const name of ['constructor', 'toString', '__proto__']) expect(InputWithSchema.safeParse({ question: 'q', schema: { [name]: { type: 'boolean' } } }).success, name).toBe(false);
    expect(InputWithSchema.safeParse({ question: 'q', schema: { proto_x: { type: 'boolean' } } }).success).toBe(true);
    const spec = { constructor: { type: 'boolean' } } as unknown as InputSchemaSpec;
    expect(validateInputValues(spec, {})).toEqual({ ok: false, errors: [{ field: 'constructor', code: 'missing' }] });
  });
});

describe('payload approval theo loại', () => {
  const common = { title: 'Duyệt', expiresAt: null };

  it('mỗi loại một hình, strict', () => {
    const ok = [
      { kind: 'changes', ...common, show: ['diff'], onChanges: 'gen', headSha: SHA, baseStatus: { aheadBy: 2, conflicts: ['a.ts'] }, scopeDrift: { decisionId: ID, probability: 0.9 } },
      { kind: 'plan', ...common, show: ['plan'], onChanges: null, headSha: null, baseStatus: null, scopeDrift: null },
      // T-09-20: trường mới là tuỳ chọn; hai dòng trên là thẻ cũ, không có nó.
      { kind: 'changes', ...common, show: ['diff'], onChanges: null, headSha: SHA, baseStatus: null, scopeDrift: null, scopeDiffLateMs: 5000 },
      { kind: 'policy_override', ...common, checkedSha: SHA, violations: [{ rule: 'protected_paths', file: '.github/x.yml', detail: 'd', heuristic: false }] },
      { kind: 'input', ...common, question: 'Chọn', schema: { scope: { type: 'enum', values: ['a', 'b'] } } },
      { kind: 'decision', ...common, decisionId: ID, point: 'step:route', question: 'Đi đâu?', options: [{ label: 'a', probability: 0.4 }, { label: 'b', probability: null }] },
      { kind: 'memory_proposal', ...common, proposalIds: [ID] },
    ];
    for (const p of ok) expect(ApprovalPayloadSchema.safeParse(p).success, p.kind).toBe(true);
    expect(ApprovalPayloadSchema.safeParse({ ...ok[0], approve: true }).success).toBe(false);
    expect(ApprovalPayloadSchema.safeParse({ ...ok[2], violations: [] }).success).toBe(false);
    expect(ApprovalPayloadSchema.safeParse({ ...ok[2], violations: [{ rule: 'no_such_rule', file: null, detail: 'd', heuristic: false }] }).success).toBe(false);
    expect(ApprovalPayloadSchema.safeParse({ ...ok[4], options: [{ label: 'a', probability: 0.4 }] }).success).toBe(false);
  });

  it('thẻ decision dựng được cho mọi bước decide hợp lệ (DECIDE_LIMITS)', () => {
    const dec = { kind: 'decision', ...common, decisionId: ID, point: 'step:route', question: 'Đi đâu?' };
    const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `o${String(i)}`, probability: null }));
    const p = (o: Record<string, unknown>) => ApprovalPayloadSchema.safeParse({ ...dec, ...o }).success;
    // 50 phương án + other; instructions tới 2000 ký tự.
    expect(p({ options: [...opts(DECIDE_LIMITS.maxOptions), { label: 'other', probability: 0.1 }], question: 'q'.repeat(DECIDE_LIMITS.maxInstructions) })).toBe(true);
    expect(p({ options: opts(DECIDE_LIMITS.maxOptions + 2) })).toBe(false);
    expect(p({ options: opts(2), question: 'q'.repeat(DECIDE_LIMITS.maxInstructions + 1) })).toBe(false);
    expect(p({ options: [{ label: 'a', probability: null }, { label: 'a', probability: null }] })).toBe(false);
    expect(p({ options: [{ label: 'A b', probability: null }, { label: 'b', probability: null }] })).toBe(false);
  });
});

describe('command F09 (§6, Q-F09-2)', () => {
  it('đăng ký approval.decide, finding.dismiss, finding.reopen là command', () => {
    for (const c of ['approval.decide', 'finding.dismiss', 'finding.reopen', 'input.submit']) expect(apiKind(c), c).toBe('command');
    expect(ENGINE_COMMANDS['approval.decide']).toBeDefined();
  });

  it('approval.decide: comment bắt buộc với request_changes / reject, override ≥ 10 ký tự', () => {
    const d = (decision: string, comment?: string) => ApprovalDecideInputSchema.safeParse({ approvalId: ID, decision, ...(comment === undefined ? {} : { comment }) }).success;
    expect(d('approve')).toBe(true);
    expect(d('request_changes')).toBe(false);
    expect(d('request_changes', '   ')).toBe(false);
    expect(d('request_changes', 'sửa test')).toBe(true);
    expect(d('reject')).toBe(false);
    expect(d('reject', 'không cần')).toBe(true);
    expect(d('override', 'ngắn quá')).toBe(false);
    expect(d('override', '          x')).toBe(false);
    expect(d('override', 'đã hỏi trưởng nhóm')).toBe(true);
    expect(d('auto')).toBe(false);
  });

  it('input.submit: union hai dạng strict (chat / approval)', () => {
    expect(InputSubmitSchema.safeParse({ sessionId: SID, text: 'tiếp' }).success).toBe(true);
    expect(InputSubmitSchema.safeParse({ approvalId: ID, values: { scope: 'full', n: 2, ok: true } }).success).toBe(true);
    expect(InputSubmitSchema.safeParse({ sessionId: SID, text: 'x', values: {} }).success).toBe(false);
    expect(InputSubmitSchema.safeParse({ approvalId: ID, values: { scope: ['a'] } }).success).toBe(false);
    expect(InputSubmitSchema.safeParse({ approvalId: ID }).success).toBe(false);
  });

  it('finding.dismiss: lý do ≥ 10 ký tự sau trim (AC-09-10 phần lý do)', () => {
    expect(FindingDismissInputSchema.safeParse({ findingId: ID, reason: 'false pos' }).success).toBe(false);
    expect(FindingDismissInputSchema.safeParse({ findingId: ID, reason: '   false pos   ' }).success).toBe(false);
    expect(FindingDismissInputSchema.safeParse({ findingId: ID, reason: 'false positive: đã kiểm ở middleware' }).success).toBe(true);
  });

  it('approvals.pending: mục có projectId, sessionTitle', () => {
    const item = { id: ID, sessionId: SID, sessionTitle: 'ABC-123', projectId: null, kind: 'changes', title: 'Duyệt', createdAt: 1, expiresAt: null };
    expect(ApprovalSummarySchema.safeParse(item).success).toBe(true);
    const { sessionTitle: _, ...noTitle } = item;
    expect(ApprovalSummarySchema.safeParse(noTitle).success).toBe(false);
  });
});

describe('payload event F09 (F13 R1)', () => {
  it('approval_decided có actor user; policy_override / finding_dismissed cần lý do ≥ 10', () => {
    expect(ApprovalDecidedPayloadSchema.safeParse({ approvalId: ID, kind: 'changes', decision: 'request_changes', comment: 'sửa', actor: 'user' }).success).toBe(true);
    expect(ApprovalDecidedPayloadSchema.safeParse({ approvalId: ID, kind: 'input', decision: 'submit', comment: null, actor: 'system' }).success).toBe(false);
    expect(PolicyOverridePayloadSchema.safeParse({ approvalId: ID, checkedSha: SHA, reason: 'ngắn', violations: 1 }).success).toBe(false);
    expect(FindingDismissedPayloadSchema.safeParse({ findingId: ID, reason: 'false positive rõ ràng' }).success).toBe(true);
  });
});

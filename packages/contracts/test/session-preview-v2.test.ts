// T-02-05: contract Phase 2 của F02 (Xem trước có base / cảnh báo / ràng buộc nhóm, lý do chặn tạo session, fixture fix-ticket).
import { describe, expect, it } from 'vitest';
import { FIX_TICKET_WORKFLOW } from '@aidev/contracts/testing';
import {
  ApiErrorSchema,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  PREVIEW_NOTICE_LIMITS,
  PREVIEW_WARNINGS,
  PreviewBaseSchema,
  SESSION_CREATE_BLOCK_REASONS,
  WorkflowPreviewSchema,
  WorkflowSchema,
  apiError,
  decideLabelWarnings,
  validateSessionInput,
  type TrustDiff,
} from '../src/index.ts';

const PID = '01J00000000000000000000000';
const NEW = 'b'.repeat(40);
const OLD = 'a'.repeat(40);

const preview = {
  steps: [{ id: 'plan', uses: 'agent', skipped: false, auto: false, when: null, onFail: 'stop' }],
  agents: [],
  budget: { tokens: 1_000_000, turns: 100, minutes: 60 },
  budgetCap: { tokens: 2_000_000, turns: 200, minutes: 240 },
  isolationLevel: 'A',
  decisions: 'off',
  base: { kind: 'remote', ref: 'origin/main', sha: NEW, fetchedAt: 1_700_000_000_000, stale: false, configDiffersFromTeam: false },
  warnings: [],
  teamRestrictions: { providers: ['claude'], minReadScope: 'worktree' },
} as const;

describe('T-02-05 workflow.preview Phase 2', () => {
  it('AC-02-12: base remote origin/main @ sha mới; base local main @ sha cũ kèm cấu hình khác bản nhóm', () => {
    expect(WorkflowPreviewSchema.safeParse(preview).success).toBe(true);
    const local = { kind: 'local', ref: 'main', sha: OLD, fetchedAt: null, stale: false, configDiffersFromTeam: true };
    expect(WorkflowPreviewSchema.safeParse({ ...preview, base: local }).success).toBe(true);
  });

  it('AC-02-12: base remote là bản nhóm (không có nhãn khác bản nhóm); base local không fetch nên không cũ', () => {
    const remote = preview.base;
    expect(PreviewBaseSchema.safeParse({ ...remote, configDiffersFromTeam: true }).success).toBe(false);
    expect(PreviewBaseSchema.safeParse({ ...remote, stale: true }).success).toBe(true);
    const local = { kind: 'local', ref: 'main', sha: OLD, fetchedAt: null, stale: false, configDiffersFromTeam: false };
    expect(PreviewBaseSchema.safeParse({ ...local, stale: true }).success).toBe(false);
    expect(PreviewBaseSchema.safeParse({ ...local, fetchedAt: 1 }).success).toBe(false);
    expect(PreviewBaseSchema.safeParse({ ...local, sha: 'xyz' }).success).toBe(false);
  });

  it('T-12-74: agentsPending chỉ đi với agents rỗng; hỏi nhanh bằng quick', () => {
    expect(WorkflowPreviewSchema.safeParse({ ...preview, agents: [], agentsPending: true }).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, agentsPending: false }).success).toBe(false);
    const agents = [{ role: 'planner', base: 'planner', selected: null, skipped: [], remaining: [] }];
    expect(WorkflowPreviewSchema.safeParse({ ...preview, agents }).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, agents, agentsPending: true }).success).toBe(false);
    expect(ENGINE_QUERIES['workflow.preview'].input.safeParse({ id: 'chat', quick: true }).success).toBe(true);
  });

  it('AC-02-12: cảnh báo .aidev/ chưa commit không trùng; ràng buộc nhóm cùng kiểu project.config, null khi không có project', () => {
    expect(PREVIEW_WARNINGS).toEqual(['aidev_uncommitted']);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, warnings: ['aidev_uncommitted'] }).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, warnings: ['aidev_uncommitted', 'aidev_uncommitted'] }).success).toBe(false);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, warnings: ['other'] }).success).toBe(false);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, base: null, teamRestrictions: null }).success).toBe(true);
    expect(WorkflowPreviewSchema.safeParse({ ...preview, teamRestrictions: { providers: ['claude'], extra: 1 } }).success).toBe(false);
    const { warnings: _w, ...noWarnings } = preview;
    expect(WorkflowPreviewSchema.safeParse(noWarnings).success).toBe(false);
  });

  it('AC-06-34, AC-06-28, AC-14-09: notices nói rõ bước / file / nhãn; vắng vẫn hợp lệ; mã lạ, thiếu bước, quá trần bị từ chối', () => {
    const ok = (notices: unknown) => WorkflowPreviewSchema.safeParse({ ...preview, notices }).success;
    const max = { code: 'max_turns_unsupported', stepId: 'plan', provider: 'codex' };
    const files = { code: 'plugin_files_sanitized', files: ['.claude/commands/a.md'], total: 1 };
    const label = { code: 'unknown_decide_label', stepId: 'fix', decideStepId: 'triage', label: 'feture' };
    expect(ok([max, files, label])).toBe(true);
    expect(ok([])).toBe(true);
    expect(ok([{ ...max, code: 'other' }])).toBe(false);
    expect(ok([{ code: 'max_turns_unsupported', provider: 'codex' }])).toBe(false);
    expect(ok([{ ...max, detail: 'x' }])).toBe(false);
    const many = Array.from({ length: PREVIEW_NOTICE_LIMITS.files }, (_, i) => `${i}.md`);
    expect(ok([{ ...files, files: many, total: 300 }])).toBe(true);
    expect(ok([{ ...files, files: [...many, 'x.md'], total: 300 }])).toBe(false);
    expect(ok([{ ...files, files: many, total: 1 }])).toBe(false);
    expect(ok([{ ...files, files: [] }])).toBe(false);
    expect(ok(Array.from({ length: PREVIEW_NOTICE_LIMITS.notices + 1 }, () => max))).toBe(false);
  });

  it('nhãn dài nhất mà `when` chứa được vẫn vào được notices', () => {
    const head = "steps.triage.output.label == '";
    const label = 'x'.repeat(200 - head.length - 1);
    const [w] = decideLabelWarnings([
      { id: 'triage', uses: 'decide', with: { state: 's', question: { type: 'choice', instructions: 'Loại?', options: { a: null, b: null } }, on_uncertain: 'fail' } },
      { id: 'fix', uses: 'agent', when: `${head}${label}'` },
    ]);
    expect(w).toMatchObject({ code: 'unknown_decide_label', label });
    expect(WorkflowPreviewSchema.safeParse({ ...preview, notices: [w] }).success).toBe(true);
  });

  it('AC-02-12: workflow.preview nhận base (remote / local), base cần projectId', () => {
    const input = ENGINE_QUERIES['workflow.preview'].input;
    expect(input.safeParse({ id: 'implement', projectId: PID, base: { kind: 'local', branch: 'main' } }).success).toBe(true);
    expect(input.safeParse({ id: 'implement', projectId: PID }).success).toBe(true);
    expect(input.safeParse({ id: 'implement', base: { kind: 'remote', branch: 'main' } }).success).toBe(false);
    expect(input.safeParse({ id: 'implement', projectId: PID, base: { kind: 'tag', branch: 'v1' } }).success).toBe(false);
    expect(input.safeParse({ id: 'implement', projectId: PID, base: { kind: 'local', branch: '' } }).success).toBe(false);
  });
});

describe('T-02-05 cổng tạo session', () => {
  it('AC-02-13: lý do chặn là danh sách đóng, gửi qua validation_failed + reason; tin cậy lại dùng trust_required kèm diff', () => {
    // Thứ tự = thứ tự chặn: 3 lý do workspace trước tin cậy, `constraints_invalid` sau `requires_unmet` (T-10-08, review #219). Quy tắc của nhóm kiểm sau cùng (T-07-30).
    expect(SESSION_CREATE_BLOCK_REASONS).toEqual([
      'base_unavailable',
      'namespace_missing',
      'namespace_taken',
      'lfs_missing',
      'requires_unmet',
      'constraints_invalid',
      'project_required',
      'identity_missing',
      'team_rules_unreadable',
    ]);
    for (const reason of SESSION_CREATE_BLOCK_REASONS) {
      expect(ApiErrorSchema.safeParse(apiError('validation_failed', 'chặn', { reason })).success).toBe(true);
    }
    const trust: TrustDiff = { projectId: PID, added: [], changed: [], removed: [{ kind: 'check.run', name: 'test', run: 'pnpm test', file: '.aidev/checks.yaml' }] };
    expect(ApiErrorSchema.safeParse(apiError('trust_required', 'cần tin cậy lại', { trust })).success).toBe(true);
    expect(ApiErrorSchema.safeParse(apiError('trust_required', 'cần tin cậy lại')).success).toBe(false);
  });

  it('AC-02-05: session.create có base mà không có project → invalid_input; có project thì nhận', () => {
    const input = ENGINE_COMMANDS['session.create'].input;
    expect(input.safeParse({ workflowId: 'implement', request: 'x', base: { kind: 'remote', branch: 'main' } }).success).toBe(false);
    expect(input.safeParse({ workflowId: 'implement', request: 'x', projectId: PID, base: { kind: 'remote', branch: 'main' } }).success).toBe(true);
    expect(input.safeParse({ workflowId: 'chat', request: 'x' }).success).toBe(true);
  });
});

describe('T-02-05 fixture fix-ticket', () => {
  it('AC-02-02: workflow test fix-ticket hợp lệ, không có workspace; ticket abc → lỗi tại params.ticket', () => {
    expect(WorkflowSchema.safeParse(FIX_TICKET_WORKFLOW).success).toBe(true);
    expect(FIX_TICKET_WORKFLOW.id).toBe('fix-ticket');
    expect(FIX_TICKET_WORKFLOW.workspace).toBeUndefined();
    expect(FIX_TICKET_WORKFLOW.params?.ticket).toMatchObject({ type: 'string', required: true, pattern: '^[A-Z]+-[0-9]+$' });
    expect(validateSessionInput(FIX_TICKET_WORKFLOW, { request: null, params: { ticket: 'abc' } })).toEqual({
      ok: false,
      code: 'validation_failed',
      fieldErrors: { 'params.ticket': 'pattern' },
    });
  });
});

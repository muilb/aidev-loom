// T-05-29: mỗi mã lỗi của `workflow.validate` có câu ở hai ngôn ngữ (F05 R4, NFR-10).
import type { WorkflowDraftIssue } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../../i18n/i18n.ts';
import { issueText, toEditorIssue } from './issue-text.ts';

const issue = (code: string, more: Partial<WorkflowDraftIssue> = {}): WorkflowDraftIssue => ({ severity: 'error', code, path: ['steps', 0, 'uses'], line: 4, column: 11, message: 'CÂU CỦA ENGINE', ...more });
const [vi, ja] = [createI18n('vi'), createI18n('ja')];

/** Mọi mã trong `workflow-library` (validate.ts, project-check.ts) và các hàm nó gọi. */
const CODES = [
  'yaml_syntax', 'unknown_key', 'too_big', 'too_deep', 'not_json', 'unsupported_major', 'file_too_large', 'limit', 'schema', 'invalid_with',
  'unknown_step_type', 'policy_manual', 'nested_fanout', 'goto_not_before', 'on_changes_not_before', 'approval_when_not_params', 'unknown_param',
  'step_not_before', 'bad_step_ref', 'bad_root', 'template_syntax', 'role_needs_implementer', 'role_needs_assistant', 'role_agent_conflict',
  'reserved_id', 'policy_unsupported', 'pr_without_check', 'write_needs_worktree', 'pr_without_approval', 'unknown_decide_label',
  'fail_when_unknown_key', 'fail_when_nullable', 'fail_when_value', 'findings_not_used', 'notes_shape', 'notes_not_used', 'changes_no_loop', 'summary_no_loop', 'changes_needs_worktree', 'changes_not_committed', 'ignore_output_used',
  'prompt_not_found', 'prompt_too_large', 'prompts_too_large', 'role_undeclared', 'role_capability', 'role_instructions_invalid', 'roles_file_invalid', 'provider_cannot_write', 'team_restricted',
  'check_unknown', 'checks_missing', 'checks_invalid', 'checks_unsupported_major', 'checks_need_project', 'agent_needs_project', 'requires_unmet',
  'constraints_invalid', 'project_unreadable',
  'bad_pattern', 'ai_model', 'ai_policy', 'ai_budget', 'ai_pr_without_check', 'ai_pr_without_approval',
];
/** Các mã kèm chi tiết của engine. */
const WITH_DETAIL = ['yaml_syntax', 'schema', 'invalid_with', 'checks_invalid', 'requires_unmet', 'constraints_invalid'];

describe('Câu của từng mã lỗi', () => {
  it.each(CODES)('%s: có câu tiếng Việt và tiếng Nhật riêng', (code) => {
    const [a, b] = [issueText(vi, issue(code)), issueText(ja, issue(code))];
    expect(a).not.toBe(b);
    expect(b).toMatch(/[\u3040-\u30ff]/);
    for (const text of [a, b]) {
      expect(text).not.toMatch(/check\.|\{\{/);
      if (!WITH_DETAIL.includes(code)) expect(text).not.toContain('CÂU CỦA ENGINE');
    }
  });

  it('mã lạ → câu của engine, ký tự vô hình thành dạng thấy được', () => {
    expect(issueText(ja, issue('ma_moi', { message: 'câu\u202e mới' }))).toBe('câu⟨U+202E⟩ mới');
  });

  it('sai khuôn mẫu: thiếu trường, ngoài danh sách, luật có tên, còn lại kèm chi tiết', () => {
    const text = (fault: WorkflowDraftIssue['fault'], message = 'CÂU', code = 'schema') => issueText(vi, issue(code, { path: ['steps', 0, 'with', 'profile'], message, fault }));
    expect(text({ kind: 'missing' })).toBe('Thiếu “profile”.');
    expect(text({ kind: 'not_allowed', allowed: ['read-only', 'chat'] }, 'CÂU', 'invalid_with')).toBe('“profile” chỉ nhận một trong: read-only, chat.');
    expect(text({ kind: 'rule', rule: 'prompt_xor_prompt_file' })).toBe('Bước agent cần đúng một trong hai: prompt hoặc prompt_file.');
    expect(text({ kind: 'rule', rule: 'luat_moi' })).toBe('“profile” chưa đúng. Chi tiết: luat_moi');
    // Không đoán từ chữ của engine.
    expect(text(undefined, 'Invalid input: expected string, received undefined')).toBe('“profile” chưa đúng. Chi tiết: Invalid input: expected string, received undefined');
    expect(text(undefined, 'Too small: expected array to have >=1 items')).toBe('“profile” chưa đúng. Chi tiết: Too small: expected array to have >=1 items');
  });

  it('chi tiết của project và output_schema; vai trò chưa khai báo khi chưa chọn project nói khác', () => {
    expect(issueText(vi, issue('requires_unmet', { path: [], message: 'Project cần bản aidev mới hơn: requires >=99.0.0' }))).toBe('Project cần bản aidev mới hơn. Chi tiết: requires >=99.0.0');
    expect(issueText(vi, issue('too_deep', { path: ['steps', 0, 'with', 'output_schema', 'a'] }))).toBe('output_schema dùng cách viết chưa được hỗ trợ (mã too_deep).');
    expect(issueText(vi, issue('role_undeclared', { severity: 'warning' }))).toContain('Chọn project để kiểm');
  });

  it('giữ nguyên dòng, cột và chỗ kết thúc engine trả', () => {
    expect(toEditorIssue(vi, issue('unknown_step_type', { end: { line: 4, column: 15 }, suggestion: 'check' }))).toEqual({
      severity: 'error', line: 4, column: 11, end: { line: 4, column: 15 }, message: 'Không có loại bước này.', suggestion: 'check',
    });
  });
});

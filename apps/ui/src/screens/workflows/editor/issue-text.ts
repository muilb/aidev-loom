// Lỗi của `workflow.validate` thành câu cho ô soạn (F05 R4, R11; T-05-29). Mỗi mã một câu ở `check.issue`; mã chưa có câu thì hiện câu của
// engine. Mã `schema` và `invalid_with` gộp nhiều lỗi khác nhau, nên chọn câu theo `fault` engine trả kèm.
import { AI_DRAFT_PROBLEMS, LOST_GUARDS, STRICT_SCHEMA_ISSUE_CODES, WORKFLOW_LIMITS, type WorkflowDraftIssue } from '@aidev/contracts';
import type { i18n as I18n } from 'i18next';
import type { EditorIssue } from '../../../components/editor/index.tsx';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';

/** Mã mà phần sau dấu `:` của câu engine nêu tên file, tên bước hay lý do cụ thể. */
const WITH_DETAIL = new Set<string>(['requires_unmet', 'constraints_invalid', 'checks_invalid', 'ignore_output_used', ...LOST_GUARDS]);
const tail = (message: string) => message.slice(message.indexOf(': ') + 2);

/** Câu cho một lỗi sai khuôn mẫu, theo kiểu sai do engine trả; không rõ kiểu, hay luật chưa có câu, thì kèm câu của engine. */
function shapeKey(fault: WorkflowDraftIssue['fault'], message: string): { key: string; detail: string } {
  if (fault?.kind === 'missing') return { key: 'rule.missing', detail: '' };
  if (fault?.kind === 'not_allowed') return { key: 'rule.oneOf', detail: fault.allowed.join(', ') };
  if (fault?.kind === 'rule') return { key: `rule.${fault.rule}`, detail: fault.rule };
  return { key: 'rule.wrong', detail: message };
}

function keyOf({ code, path, message, severity, fault }: WorkflowDraftIssue): { key: string; detail: string } {
  if (code === 'schema' || code === 'invalid_with') return shapeKey(fault, message);
  if (path.includes('output_schema') && (STRICT_SCHEMA_ISSUE_CODES as readonly string[]).includes(code)) return { key: 'issue.output_schema', detail: code };
  if (code === 'role_undeclared' && severity === 'warning') return { key: 'issue.role_needs_project', detail: '' };
  // Bản AI sửa giữ nguyên chỗ bản đang lưu đã có (F05 R12): nhắc, không cấm.
  if (severity === 'warning' && (AI_DRAFT_PROBLEMS as readonly string[]).includes(code)) return { key: `kept.${code}`, detail: '' };
  // Nhập kit (T-05-53): cả file bị từ chối vì tên Windows không nhận, khác với `chat` dành riêng.
  if (code === 'reserved_id' && path.length === 0) return { key: 'issue.reserved_file', detail: '' };
  return { key: `issue.${code}`, detail: code === 'yaml_syntax' ? message : WITH_DETAIL.has(code) ? tail(message) : '' };
}

export function issueText(i18n: I18n, issue: WorkflowDraftIssue): string {
  const { key, detail } = keyOf(issue);
  const known = i18n.exists(`f05:check.${key}`);
  if (!known && !key.startsWith('rule.')) return visibleCode(issue.message);
  const field = issue.path.findLast((k) => typeof k === 'string') ?? '';
  return i18n.t(`f05:check.${known ? key : 'rule.wrong'}`, {
    field: visibleName(field), detail: visibleCode(detail), kb: WORKFLOW_LIMITS.maxFileBytes / 1024, steps: WORKFLOW_LIMITS.maxSteps, params: WORKFLOW_LIMITS.maxParams,
  });
}

export const toEditorIssue = (i18n: I18n, issue: WorkflowDraftIssue): EditorIssue => ({
  severity: issue.severity, line: issue.line, column: issue.column, end: issue.end, message: issueText(i18n, issue),
  suggestion: issue.suggestion === undefined ? undefined : visibleName(issue.suggestion),
});

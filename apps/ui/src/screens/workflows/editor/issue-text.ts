// Lỗi của `workflow.validate` thành câu cho ô soạn (F05 R4, R11; T-05-29). Mỗi mã một câu ở `check.issue`; mã chưa có câu thì hiện câu của
// engine. Mã `schema` và `invalid_with` gộp nhiều lỗi khác nhau, nên đọc thêm câu của engine để chọn câu cụ thể hơn.
import { STRICT_SCHEMA_ISSUE_CODES, WORKFLOW_LIMITS, type WorkflowDraftIssue } from '@aidev/contracts';
import type { i18n as I18n } from 'i18next';
import type { EditorIssue } from '../../../components/editor/index.tsx';
import { visibleCode, visibleName } from '../../sessions/common/visibleText.ts';

/** Mã mà phần sau dấu `:` của câu engine nêu tên file hay lý do cụ thể. */
const WITH_DETAIL = new Set(['requires_unmet', 'constraints_invalid', 'checks_invalid']);
const tail = (message: string) => message.slice(message.indexOf(': ') + 2);

/** Câu cho một lỗi sai khuôn mẫu: trường thiếu, giá trị ngoài danh sách, luật có tên, còn lại thì kèm chi tiết. */
function shapeKey(message: string): { key: string; detail: string } {
  const text = message.replace(/^bước [\w-]+: /, '');
  if (/^[a-z]+(?:_[a-z]+)*$/.test(text)) return { key: `rule.${text}`, detail: text };
  if (/received undefined$/.test(text)) return { key: 'rule.missing', detail: '' };
  if (/expected one of /.test(text)) return { key: 'rule.oneOf', detail: [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(', ') };
  return { key: 'rule.wrong', detail: text };
}

function keyOf({ code, path, message, severity }: WorkflowDraftIssue): { key: string; detail: string } {
  if (code === 'schema' || code === 'invalid_with') return shapeKey(message);
  if (path.includes('output_schema') && (STRICT_SCHEMA_ISSUE_CODES as readonly string[]).includes(code)) return { key: 'issue.output_schema', detail: code };
  if (code === 'role_undeclared' && severity === 'warning') return { key: 'issue.role_needs_project', detail: '' };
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

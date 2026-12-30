// Các bước của bản đang thử, do engine đọc (`workflow.validate`); giao diện không tự đọc YAML (F05 R7; T-05-32).
import type { ApiOutput, PreviewStep } from '@aidev/contracts';
import type { EditorIssue } from '../../../components/editor/index.tsx';
import type { DraftCheck } from '../editor/useDraftCheck.ts';

type Output = ApiOutput<'workflow.validate'>;

export interface DraftSteps {
  /** Bản đọc được gần nhất: gõ dở làm YAML hỏng thì các ô đang chọn không biến mất. null = chưa đọc được lần nào. */
  steps: readonly PreviewStep[] | null;
  params: NonNullable<Output['params']>;
  /** Bước `decide` → nhãn; nhãn đầu là mặc định của engine. */
  labels: NonNullable<Output['labels']>;
  /** Lỗi làm chưa chạy thử được. */
  blocking: readonly EditorIssue[];
  error: unknown;
  retry(): void;
}

/**
 * Kết quả kiểm của màn soạn. Chỉ chặn khi không đọc được các bước: lỗi khác có thể do kiểm theo project, mà chạy thử không xét project. Lỗi
 * của chính workflow thì `workflow.dryRun` trả `workflow_invalid`.
 */
export const stepsOfCheck = ({ steps, params, labels, old, issues, error, retry }: DraftCheck): DraftSteps => ({
  steps, params, labels, error, retry, blocking: old ? issues.filter((i) => i.severity === 'error') : [],
});

// YAML của workflow người dùng và project → object cho danh mục kiểm (02 §3.8). Một chỗ parse cho cả hai nguồn.
import type { WorkflowSkipped } from '@aidev/contracts';
import type { WorkflowFile } from '@aidev/service-workflow-catalog';
import { parse, YAMLParseError } from 'yaml';

/** Lý do chỉ có số dòng: message của `yaml` trích nội dung file. `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình. */
export function parseWorkflowText(file: string, text: string): WorkflowFile | WorkflowSkipped {
  try {
    return { file, data: parse(text, { logLevel: 'error' }) as unknown };
  } catch (err) {
    const line = err instanceof YAMLParseError ? err.linePos?.[0].line : undefined;
    return { file, reason: 'invalid', message: line === undefined ? 'YAML không đọc được' : `YAML không đọc được (dòng ${line})` };
  }
}

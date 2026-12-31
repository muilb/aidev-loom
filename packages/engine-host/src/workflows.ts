// Nguồn workflow built-in (02 §3.9, F02 R3): engine-host đọc `*.yaml` rồi đưa object đã parse cho kernel qua cổng
// `WorkflowSourcePort` (kernel không parse YAML — 01 §3.1). Đóng gói: `<resourcesPath>/workflows/` (electron-builder
// `extraResources`); dev / headless từ mã nguồn: thư mục `workflows/` ở gốc repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKFLOW_LIMITS } from '@aidev/contracts';
import type { WorkflowFile, WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import { parse } from 'yaml';
import { builtInPromptFile, type PromptFileSource, readInside } from './prompt-files.ts';

export const WORKFLOWS_DIR = 'workflows';
/** Dấu hiệu gốc repo khi đi ngược thư mục lúc dev. */
const REPO_MARKER = 'pnpm-workspace.yaml';

function findRepoWorkflows(starts: readonly string[]): string | null {
  for (const start of starts) {
    for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, WORKFLOWS_DIR);
      if (fs.existsSync(path.join(dir, REPO_MARKER)) && fs.existsSync(candidate)) return candidate;
      if (path.dirname(dir) === dir) break;
    }
  }
  return null;
}

/** Theo tên bỏ đuôi, để `implement` đứng trước `implement-review` trong danh sách. */
const byStem = (a: string, b: string): number => {
  const [x, y] = [path.parse(a).name, path.parse(b).name];
  return x < y ? -1 : x > y ? 1 : 0;
};

/** Thư mục workflow built-in; dev không tìm thấy gốc repo → `null` (catalog trả `not_configured`). */
export function builtInWorkflowsDir(o: { isPackaged: boolean; resourcesPath: string }): string | null {
  if (o.isPackaged) return path.join(o.resourcesPath, WORKFLOWS_DIR);
  return findRepoWorkflows([path.dirname(fileURLToPath(import.meta.url)), process.cwd()]);
}

/**
 * Workflow built-in tạm ẩn khỏi catalog (không có trong `workflow.list`, không tạo session được). `review-pr.yaml` (T-10-61) ẩn tới khi
 * hộp Session mới chọn được PR (T-10-59): chưa có PR thì workflow này không có gì để xem.
 */
export const HIDDEN_BUILTIN_WORKFLOWS: readonly string[] = ['review-pr.yaml'];

/** `yamlText`: chữ gốc của một file trong thư mục (`workflow.source`). */
export interface BuiltInWorkflows extends WorkflowSourcePort, PromptFileSource {
  yamlText(file: string): string | null;
}

/**
 * Đọc `*.yaml` / `*.yml` theo thứ tự tên, trừ file trong `hidden`. File YAML lỗi → bỏ qua + `onError` (catalog báo
 * file sai schema). `promptFile`: nguồn `prompt_file` của workflow built-in trong cùng thư mục (T-06-36).
 */
export function yamlWorkflowSource(
  dir: string, onError: (err: unknown) => void, hidden: readonly string[] = HIDDEN_BUILTIN_WORKFLOWS,
): BuiltInWorkflows {
  return {
    promptFile: builtInPromptFile(dir),
    yamlText: (file) => readInside(dir, file, WORKFLOW_LIMITS.maxFileBytes)?.toString('utf8') ?? null,
    builtIns() {
      let names: string[];
      try {
        names = fs.readdirSync(dir).filter((n) => /\.ya?ml$/i.test(n) && !hidden.includes(n)).sort(byStem);
      } catch (err) {
        onError(err);
        return [];
      }
      const files: WorkflowFile[] = [];
      for (const name of names) {
        try {
          const text = fs.readFileSync(path.join(dir, name));
          files.push({ file: name, data: parse(text.toString('utf8')) as unknown, bytes: text.length });
        } catch (err) {
          onError(new Error(`engine-host: workflow ${name} không đọc được: ${err instanceof Error ? err.message : String(err)}`));
        }
      }
      return files;
    },
  };
}

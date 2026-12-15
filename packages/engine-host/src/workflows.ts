// Nguồn workflow built-in (02 §3.9, F02 R3): engine-host đọc `*.yaml` rồi đưa object đã parse cho kernel qua cổng
// `WorkflowSourcePort` (kernel không parse YAML — 01 §3.1). Đóng gói: `<resourcesPath>/workflows/` (electron-builder
// `extraResources`); dev / headless từ mã nguồn: thư mục `workflows/` ở gốc repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WorkflowFile, WorkflowSourcePort } from '@aidev/service-workflow-catalog';
import { parse } from 'yaml';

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

/** Thư mục workflow built-in; dev không tìm thấy gốc repo → `null` (catalog trả `not_configured`). */
export function builtInWorkflowsDir(o: { isPackaged: boolean; resourcesPath: string }): string | null {
  if (o.isPackaged) return path.join(o.resourcesPath, WORKFLOWS_DIR);
  return findRepoWorkflows([path.dirname(fileURLToPath(import.meta.url)), process.cwd()]);
}

/** Đọc `*.yaml` / `*.yml` theo thứ tự tên. File YAML lỗi → bỏ qua + `onError` (catalog báo file sai schema). */
export function yamlWorkflowSource(dir: string, onError: (err: unknown) => void): WorkflowSourcePort {
  return {
    builtIns() {
      let names: string[];
      try {
        names = fs.readdirSync(dir).filter((n) => /\.ya?ml$/i.test(n)).sort();
      } catch (err) {
        onError(err);
        return [];
      }
      const files: WorkflowFile[] = [];
      for (const name of names) {
        try {
          files.push({ file: name, data: parse(fs.readFileSync(path.join(dir, name), 'utf8')) as unknown });
        } catch (err) {
          onError(new Error(`engine-host: workflow ${name} không đọc được: ${err instanceof Error ? err.message : String(err)}`));
        }
      }
      return files;
    },
  };
}

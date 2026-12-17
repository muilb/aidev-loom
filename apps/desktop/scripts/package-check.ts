// Kiểm nội dung gói (dùng chung cho smoke bản phát hành và E2E): thư mục `workflows/` ở gốc repo được đóng vào
// `<resources>/workflows/` (electron-builder `extraResources`). Engine-host đọc `<resourcesPath>/workflows/*.yaml`
// ở bản đóng gói, đọc từ gốc repo khi dev; `prompt_file` của workflow built-in nằm trong `prompts/*.md` (F05 R6).
import fs from 'node:fs';
import path from 'node:path';

/** File workflow engine đọc. */
export const WORKFLOW_FILE = /\.ya?ml$/i;
/** File prompt (`prompt_file`) của workflow built-in: `prompts/` (đuôi `.md`), đường dẫn tương đối, dấu `/`. */
export const PROMPT_FILE = /^prompts\/.+\.md$/i;

export interface WorkflowCheck {
  ok: boolean;
  /** File `*.yaml` và `prompts/` (đuôi `.md`) của repo có trong gói (tên tương đối, `/`). */
  packaged: string[];
  /** Có ở repo nhưng thiếu / khác nội dung trong gói. */
  problems: string[];
}

function packagedFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => (WORKFLOW_FILE.test(f) || PROMPT_FILE.test(f)) && fs.statSync(path.join(dir, f)).isFile())
    .sort();
}

/**
 * So `<repo>/workflows` với `<resourcesDir>/workflows`: thư mục phải có, mọi `*.yaml` và `prompts/` (đuôi `.md`) của repo có
 * mặt và giống byte.
 */
export function checkPackagedWorkflows(repoWorkflows: string, resourcesDir: string): WorkflowCheck {
  const target = path.join(resourcesDir, 'workflows');
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    return { ok: false, packaged: [], problems: [`thiếu thư mục ${target}`] };
  }
  const problems: string[] = [];
  const packaged: string[] = [];
  for (const rel of packagedFiles(repoWorkflows)) {
    const inPkg = path.join(target, ...rel.split('/'));
    if (!fs.existsSync(inPkg)) problems.push(`thiếu ${rel}`);
    else if (!fs.readFileSync(inPkg).equals(fs.readFileSync(path.join(repoWorkflows, ...rel.split('/'))))) problems.push(`khác nội dung: ${rel}`);
    else packaged.push(rel);
  }
  return { ok: problems.length === 0, packaged, problems };
}

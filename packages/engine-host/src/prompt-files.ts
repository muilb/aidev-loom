// Nguồn `prompt_file` của snapshot (F05 R6, `SnapshotSources.promptFile`; T-06-36 nối để `implement` chạy được):
// workflow built-in đọc từ thư mục `workflows/` của app (chỉ đọc, ngoài worktree agent sửa được); workflow `project` lấy nội dung
// cổng tạo session đã kiểm (`workflow-trust.ts`); nguồn khác → `null` (kernel báo `not_found`).
// Theo yêu cầu của kernel: `realpath` phải nằm trong thư mục workflow (chặn symlink / junction), từ chối tên thiết bị
// Windows ở mọi đoạn và đường dẫn `\\?\` / `\\.\`, chỉ file thường, đọc tối đa `PROMPT_FILE_MAX_BYTES` + 1 byte.
import fs from 'node:fs';
import path from 'node:path';
import { PROMPT_FILE_MAX_BYTES, type SnapshotSources } from '@aidev/kernel';

const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Đoạn đường dẫn bị từ chối: rỗng / `.` / `..`, tên thiết bị Windows (kể cả có đuôi), ký tự `:` (luồng ADS). */
export function badSegment(seg: string): boolean {
  const s = seg.replace(/[. ]+$/, '');
  return seg === '' || seg === '.' || seg === '..' || DEVICE.test(s) || seg.includes(':');
}

function inside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Đọc tối đa `max` byte của file thường `file` (không nạp cả file lớn). */
function readBounded(file: string, max: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(max);
    let n = 0;
    for (;;) {
      const r = fs.readSync(fd, buf, n, max - n, null);
      if (r === 0) break;
      n += r;
      if (n >= max) break;
    }
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** Nguồn workflow có kèm đọc `prompt_file` (`yamlWorkflowSource`). */
export interface PromptFileSource {
  promptFile: NonNullable<SnapshotSources['promptFile']>;
}

/** `snapshotSources` của runtime kèm `promptFile` theo nguồn của workflow: `project`, còn lại là nguồn built-in `workflows`. */
export function withPrompts(sources: SnapshotSources | undefined, workflows: object | undefined, project: SnapshotSources['promptFile']): SnapshotSources {
  const builtIn = workflows && 'promptFile' in workflows ? (workflows as Partial<PromptFileSource>).promptFile : undefined;
  return { ...sources, promptFile: async (scope, file) => (await (scope.entry.source === 'project' ? project : builtIn)?.(scope, file)) ?? null };
}

/** Đọc `prompt_file` của workflow built-in trong `dir`; sai / không có → `null`. */
export function builtInPromptFile(dir: string): NonNullable<SnapshotSources['promptFile']> {
  return (scope, rel) => {
    if (scope.entry.source !== 'built-in') return Promise.resolve(null);
    if (/^[\\/]{2}[?.][\\/]/.test(rel) || path.isAbsolute(rel) || rel.split(/[\\/]/).some(badSegment)) return Promise.resolve(null);
    try {
      const root = fs.realpathSync(dir);
      const real = fs.realpathSync(path.join(root, rel));
      if (!inside(root, real) || !fs.statSync(real).isFile()) return Promise.resolve(null);
      return Promise.resolve(readBounded(real, PROMPT_FILE_MAX_BYTES + 1));
    } catch {
      return Promise.resolve(null);
    }
  };
}

// Nguồn `prompt_file` của snapshot (F05 R6, `SnapshotSources.promptFile`; T-06-36 nối để `implement` chạy được):
// workflow built-in đọc từ thư mục `workflows/` của app (chỉ đọc, ngoài worktree agent sửa được); workflow `project` lấy nội dung
// cổng tạo session đã kiểm (`workflow-trust.ts`); workflow `user` đọc trong thư mục của người dùng (T-05-19); nguồn khác → `null` (kernel báo `not_found`).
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
function readBounded(file: string, max: number): Buffer {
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
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

/** Đọc file thường `rel` nằm hẳn trong `dir`, nhiều nhất `max` + 1 byte (dài hơn `max` = quá trần); sai đường dẫn / không đọc được → `null`. */
export function readInside(dir: string, rel: string, max: number): Buffer | null {
  if (/^[\\/]{2}[?.][\\/]/.test(rel) || path.isAbsolute(rel) || rel.split(/[\\/]/).some(badSegment)) return null;
  try {
    const root = fs.realpathSync(dir);
    const real = fs.realpathSync(path.join(root, rel));
    return inside(root, real) && fs.statSync(real).isFile() ? readBounded(real, max + 1) : null;
  } catch {
    return null;
  }
}

/** Nguồn workflow có kèm đọc `prompt_file` (`yamlWorkflowSource`). */
export interface PromptFileSource {
  promptFile: NonNullable<SnapshotSources['promptFile']>;
}

/** `promptFile` của session theo nguồn của workflow: `project`, `user`, còn lại là nguồn built-in `workflows`. */
export function promptSource(workflows: object | undefined, project: SnapshotSources['promptFile'], user?: PromptFileSource): NonNullable<SnapshotSources['promptFile']> {
  const builtIn = workflows && 'promptFile' in workflows ? (workflows as Partial<PromptFileSource>).promptFile : undefined;
  const by = { 'built-in': builtIn, user: user?.promptFile, project };
  return async (scope, file) => (await by[scope.entry.source]?.(scope, file)) ?? null;
}

/** Chữ của file prompt `rel` trong `dir`; dài hơn trần thì đủ dài để bên gọi thấy quá trần. */
export const promptText = (dir: string, rel: string): string | null => readInside(dir, rel, PROMPT_FILE_MAX_BYTES)?.toString('utf8') ?? null;

/** Đọc `prompt_file` của workflow nguồn `source` trong `dir`; sai / không có → `null`. */
export function dirPromptFile(dir: string, source: 'built-in' | 'user'): NonNullable<SnapshotSources['promptFile']> {
  return (scope, rel) => Promise.resolve(scope.entry.source === source ? promptText(dir, rel) : null);
}

export const builtInPromptFile = (dir: string) => dirPromptFile(dir, 'built-in');

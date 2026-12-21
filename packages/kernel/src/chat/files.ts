// `project.files` (F04 R4, phần engine của T-04-24): gợi ý đường dẫn cho `@` trong khung chat. Liệt kê MỘT cấp thư mục
// theo `prefix` (`src/ap` → mục trong `src/` bắt đầu bằng `ap`), đường dẫn tương đối dấu `/`, thư mục trước, ≤ 50 mục.
// Mỗi mục phải qua đúng guard đọc mà agent của chat gặp (readScope + file nhạy cảm 02 §7.3, fail-closed); file bị
// `.gitignore` do `rt.gitIgnored` lọc (adapter git, engine-host gắn); `.git` luôn bị bỏ.
import fs from 'node:fs';
import path from 'node:path';
import { ApiFailure, apiError, type ApiParsedInput } from '@aidev/contracts';
import { createToolGuard } from '../guard/index.ts';
import { currentReadScope } from '../session/read-scope.ts';
 import type { KernelRuntime } from '../session/runtime.ts';

type Item = { path: string; kind: 'file' | 'dir' };

/** Số mục thư mục đọc tối đa mỗi lần gợi ý (INV-11). */
const SCAN_MAX = 500;

function notFound(projectId: string): never {
  throw new ApiFailure(apiError('not_found', `không có project ${projectId}`));
}

/** Tách `prefix` thành thư mục (tương đối, đã kiểm không thoát khỏi project) + đầu tên. `null` = không hợp lệ. */
export function splitPrefix(prefix: string): { dir: string; name: string } | null {
  const p = prefix.replace(/\\/g, '/');
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\0')) return null;
  const cut = p.lastIndexOf('/');
  const dir = cut < 0 ? '' : p.slice(0, cut);
  const parts = dir.split('/').filter((s) => s !== '' && s !== '.');
  if (parts.some((s) => s === '..')) return null;
  return { dir: parts.join('/'), name: p.slice(cut + 1) };
}

async function readDir(abs: string): Promise<fs.Dirent[]> {
  try {
    const out: fs.Dirent[] = [];
    const dir = await fs.promises.opendir(abs);
    for await (const e of dir) {
      out.push(e);
      if (out.length >= SCAN_MAX) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function projectFiles(rt: KernelRuntime, input: ApiParsedInput<'project.files'>): Promise<{ items: Item[] }> {
  const project = rt.projects.get(input.projectId);
  if (!project) notFound(input.projectId);
  const split = splitPrefix(input.prefix);
  if (!split) return { items: [] };
  const root = project.path;
  const guard = createToolGuard({
    profile: 'read-only', worktree: root, ...(await currentReadScope(rt, project.id)), aidevHome: rt.home,
    ...(rt.guardHost ? { host: rt.guardHost } : {}),
  });
  const needle = split.name.toLowerCase();
  const entries = (await readDir(path.join(root, split.dir)))
    .filter((e) => e.name !== '.git' && e.name.toLowerCase().startsWith(needle) && (e.isFile() || e.isDirectory()))
    .map((e): Item => ({ path: split.dir ? `${split.dir}/${e.name}` : e.name, kind: e.isDirectory() ? 'dir' : 'file' }))
    .sort((a, b) => (a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1));
  const ignored = rt.gitIgnored ? await rt.gitIgnored(root, entries.map((e) => e.path)) : new Set<string>();
  const items: Item[] = [];
  for (const e of entries) {
    if (items.length >= input.limit) break;
    if (ignored.has(e.path)) continue;
    const v = await guard({ tool: 'Read', input: { file_path: path.join(root, ...e.path.split('/')) } });
    if (v.decision === 'pass') items.push(e);
  }
  return { items };
}

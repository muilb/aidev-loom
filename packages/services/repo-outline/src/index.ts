// Mục lục của repo cho "Soạn workflow" (F05 R13, AC-05-24; T-05-49, ADR-040): lệnh, skill, file `.md` ở commit cấu hình, tiêu đề và những
// thứ chúng dựa vào. Chỉ đọc, không gọi AI, không chạy gì. Đọc git qua `RepoPort` (engine-host).
import { posix } from 'node:path';
import { type ApiOutput, REPO_OUTLINE_LIMITS, REPO_SOURCE_KINDS, type RepoOutlineFile, type RepoSource } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { registerKitStateHandlers } from './kit-state.ts';
import type { RepoAtCommit, RepoFile, RepoPort } from './port.ts';
import { hooksOf, scanMarkdown } from './scan.ts';
import { isSource } from './source.ts';

export { createKitStore } from './kit-store.ts';
export type { RepoAtCommit, RepoFile, RepoPort } from './port.ts';

const DIR = '.claude/';
const SETTINGS = `${DIR}settings.json`;

function sourcesOf(port: RepoPort, files: readonly RepoFile[]): RepoSource[] {
  const commands = new Map(port.commands(files.filter((f) => f.path.startsWith(DIR)).map((f) => f.path.slice(DIR.length))).map(([name, file]) => [DIR + file, name]));
  const rows = files.map(({ path, bytes }): RepoSource => {
    const command = commands.get(path);
    const skill = /^\.claude\/skills\/([^/]+)\/skill\.md$/i.exec(path)?.[1];
    if (command !== undefined) return { path, bytes, kind: 'command', name: command };
    return skill === undefined ? { path, bytes, kind: 'doc' } : { path, bytes, kind: 'skill', name: skill };
  });
  const order = (k: RepoSource['kind']) => REPO_SOURCE_KINDS.indexOf(k);
  return rows.sort((a, b) => order(a.kind) - order(b.kind) || (a.path < b.path ? -1 : 1));
}

async function outline(port: RepoPort, repo: RepoAtCommit, picked: readonly string[]): Promise<ApiOutput<'workflow.repoOutline'>> {
  // Tên lệnh phụ thuộc file bên cạnh, nên xét cả danh sách rồi mới chọn. Đường dẫn gửi lên chỉ dùng để tìm trong danh sách này.
  const found = await repo.files((p) => isSource(p) || p === SETTINGS);
  const byPath = new Map(sourcesOf(port, found.filter((f) => f.path !== SETTINGS)).map((s) => [s.path, s]));
  const chosen = picked.flatMap((p) => byPath.get(p) ?? []);
  const readable = found.filter((f) => f.bytes <= REPO_OUTLINE_LIMITS.fileBytes && (f.path === SETTINGS || picked.includes(f.path)));
  const texts = new Map((await repo.read(readable)).map((text, i) => [readable[i]?.path, text]));
  const all = await repo.paths();
  const paths = new Set(all);
  const agents = new Map(all.filter((p) => /^\.claude\/agents\/.+\.md$/i.test(p)).map((p) => [posix.basename(p).slice(0, -'.md'.length), p]));
  const names = { has: (p: string) => paths.has(p), agents };
  const none = { headings: [], uses: [], moreHeadings: 0, moreUses: 0 };
  const files: RepoOutlineFile[] = [];
  for (const s of chosen) {
    const text = texts.get(s.path);
    if (typeof text === 'string') {
      files.push({ ...s, ...scanMarkdown(text, s.path, names) });
      await new Promise((next) => setImmediate(next)); // tối đa 60 file 256 KB: để engine làm việc khác giữa hai file
    } else files.push({ ...s, unread: text === null ? 'not_text' : 'too_large', ...none });
  }
  return { configSha: repo.sha, files, missing: picked.filter((p) => !byPath.has(p)), hooks: hooksOf(texts.get(SETTINGS) ?? null) };
}

export function registerRepoOutlineHandlers(router: KernelRouter, port: RepoPort): void {
  registerKitStateHandlers(router, port);
  router.handle('workflow.repoSources', async ({ projectId }) => {
    const repo = await port.open(projectId);
    if (!repo) return { configSha: null, files: [], left: 0 };
    const all = sourcesOf(port, await repo.files(isSource));
    const files = all.slice(0, REPO_OUTLINE_LIMITS.listed);
    return { configSha: repo.sha, files, left: all.length - files.length };
  });
  router.handle('workflow.repoOutline', async ({ projectId, paths }) => {
    const repo = await port.open(projectId);
    return repo ? outline(port, repo, paths) : { configSha: null, files: [], missing: paths, hooks: [] };
  });
}

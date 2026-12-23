// Điểm tách nhánh của hai commit (`aidev-cli verify`, 01 §6.5; T-15-21). Clone nông có thể làm `git merge-base` trả commit sai
// (cũ hơn điểm tách nhánh thật) hay không trả gì: chỉ nhận kết quả khi chắc là đúng, không thì báo thiếu lịch sử.
import fs from 'node:fs/promises';
import path from 'node:path';
import { WorkspaceError, assertFullSha, isFullSha, listAll, type GitClient } from './git.ts';

/**
 * `bases`: mọi điểm tách nhánh tốt nhất (`git merge-base --all`; nhiều hơn một khi lịch sử merge chéo). `shallow`: clone nông thiếu
 * lịch sử để biết chắc. `unrelated`: lịch sử đầy đủ mà hai commit không có tổ tiên chung.
 */
export type MergeBases = { bases: string[] } | { problem: 'shallow' | 'unrelated' };

/**
 * Bỏ replace object (`refs/replace/*`): commit cha lấy từ chính commit. `safetyConfig` đã đặt `core.useReplaceRefs=false`; biến env
 * giữ đúng cả khi client khác bật lại. Giới hạn: git vẫn theo `info/grafts` (đã lỗi thời) và tin commit-graph của kho; commit cha
 * không được băm lại như `proven-objects.ts`.
 */
const NO_REPLACE = { GIT_NO_REPLACE_OBJECTS: '1' } as const;

/** Các commit bị cắt lịch sử của clone nông (file `shallow` của kho); kho đủ lịch sử → rỗng. */
async function shallowCommits(git: GitClient, root: string): Promise<Set<string>> {
  const file = path.resolve(root, await git.out(root, ['rev-parse', '--git-path', 'shallow']));
  const text = await fs.readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return '';
    throw err;
  });
  return new Set(text.split('\n').map((l) => l.trim()).filter((l) => l !== ''));
}

/**
 * Điểm tách nhánh của hai commit `a`, `b` (sha đầy đủ). Ở clone nông, kết quả chỉ được nhận khi không commit bị cắt nào nằm giữa
 * `a` / `b` và các điểm tách nhánh tìm được: khi đó phần bị cắt đều cũ hơn, không giấu được điểm tách nhánh nào mới hơn.
 */
export async function mergeBasesOf(git: GitClient, root: string, a: string, b: string): Promise<MergeBases> {
  assertFullSha(a);
  assertFullSha(b);
  const shallow = await shallowCommits(git, root);
  const r = await git.run(root, ['merge-base', '--all', a, b], { env: NO_REPLACE, okCodes: [0, 1] });
  const bases = r.stdout.split('\n').filter((l) => l !== '');
  if (r.exitCode === 1 || bases.length === 0) return { problem: shallow.size > 0 ? 'shallow' : 'unrelated' };
  if (!bases.every(isFullSha)) throw new WorkspaceError('git_failed', `git merge-base: output lạ ${r.stdout.slice(0, 200)}`);
  if (shallow.size > 0) {
    const { stdout } = await listAll(git, root, ['rev-list', a, b, ...bases.map((m) => `^${m}`), '--'], { env: NO_REPLACE });
    if (stdout.split('\n').some((sha) => shallow.has(sha))) return { problem: 'shallow' };
  }
  return { bases };
}

// So địa chỉ `origin` trước và sau một bước chạy lệnh của project (F10 R2b): địa chỉ git thật sự dùng (`readOrigin`) còn như cũ thì thôi, nên
// công cụ ghi khoá khác (`core.hooksPath`, `git lfs install`, thêm remote khác) không bị coi là thay đổi. Đã khác → tìm khoá làm nó đổi, gỡ
// hoặc đặt lại như với lượt agent, và trả từng thay đổi.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { GitConfigEnforceResult, GitConfigSnapshot } from '@aidev/contracts';
import { diffGitConfig, globalConfigFiles, readConfigFiles, restoreGitConfig } from './config-guard.ts';
import { type ConfigDiff, diffId, LIMITS, toChange } from './config-result.ts';
import { type GitClient, pinGit } from './git.ts';
import { readOrigin, sameOrigin } from './origin-address.ts';
import { rootCommonDir } from './submodule-links.ts';

const ADDRESS_KEYS: readonly RegExp[] = [/^remote\.origin\.(url|pushurl)$/, /^url\..+\.(insteadof|pushinsteadof)$/, /^include(if\..+)?\.path$/];
const isAddressKey = (key: string): boolean => ADDRESS_KEYS.some((re) => re.test(key.toLowerCase()));

/** Các khoá quyết định địa chỉ, trong config của repo, của worktree, toàn cục và file chúng include. Không có submodule: `origin` của chúng là chuyện khác. */
async function addressKeys(git: GitClient, worktree: string, gitDir: string): Promise<GitConfigSnapshot> {
  const common = rootCommonDir(gitDir) ?? gitDir;
  const own = [...new Set([path.join(common, 'config'), path.join(common, 'config.worktree'), path.join(gitDir, 'config.worktree')])];
  const queue = [...own.map((file) => ({ file, scope: 'repo' as const })), ...(await globalConfigFiles(git)).map((file) => ({ file, scope: 'global' as const }))];
  const salt = randomBytes(16).toString('hex');
  const { files } = await readConfigFiles(git, queue, { salt, worktree, infoOwners: new Set(), max: LIMITS.files });
  return { worktree, salt, modulesDirs: [], files: files.map((f) => ({ ...f, entries: Object.fromEntries(Object.entries(f.entries).filter(([k]) => isAddressKey(k))) })) };
}

/** Gọi trước bước; gọi hàm trả về sau bước: null = địa chỉ không đổi. Đổi mà không thấy khoá nào → `changes` rỗng. */
export async function watchOrigin(git: GitClient, { worktree, gitDir }: { worktree: string; gitDir: string }): Promise<() => Promise<GitConfigEnforceResult | null>> {
  const read = () => readOrigin(pinGit(git, worktree, gitDir, rootCommonDir(gitDir)), worktree);
  const before = await read();
  const keys = await addressKeys(git, worktree, gitDir);
  const diff = async (): Promise<ConfigDiff[]> => (await diffGitConfig(git, keys)).filter((c) => c.kind === 'file' || isAddressKey(c.key));
  return async () => {
    if (sameOrigin(before, await read())) return null;
    const found = await diff();
    await restoreGitConfig(git, keys, found);
    const left = new Set((await diff()).map(diffId));
    return { changes: found.slice(0, LIMITS.changes).map((c) => toChange(c, left)), ...(found.length > LIMITS.changes ? { truncated: true as const } : {}) };
  };
}

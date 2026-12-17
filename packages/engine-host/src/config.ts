// Cổng `ConfigGitPort` của service-config (F12 R2, R2b; INV-21; T-12-15): adapter-git `readConfigTree` đọc `.aidev/` ở
// commit cấu hình (không đọc working tree), engine-host parse YAML; `lastCommitOf` (`git log -1`) cho diff tin cậy lại.
// Parse lỗi → `data: undefined` (bỏ qua tài liệu).
import { commitOf, compareTeamConfig, lastCommitOf, readConfigTree, readFileAt, treeHasPath, uncommittedFiles } from '@aidev/adapter-git';
import type { ConfigGitPort } from '@aidev/service-project';
import { parse } from 'yaml';
import type { EngineGit } from './runtime.ts';

function parseYaml(text: string): unknown {
  try {
    return parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * `tooLarge` (file > 64 KB) chưa có chỗ trong `ConfigSnapshot` → chỉ báo `onError`; lệnh trong file đó không vào
 * tập cần tin cậy. Đã báo điều phối (spec thiếu), không tự quyết cách hiện cho người dùng.
 */
export function gitConfigReader(git: EngineGit, onError: (err: unknown) => void): ConfigGitPort {
  return {
    async read(root, ref) {
      const tree = await readConfigTree(git.git, root, ref);
      if (!tree) return null;
      if (tree.tooLarge.length > 0) onError(new Error(`engine-host: .aidev quá lớn, bỏ qua: ${tree.tooLarge.join(', ')}`));
      return {
        configSha: tree.sha,
        files: tree.files,
        documents: tree.texts.map((t) => ({ path: t.path, data: parseYaml(t.text) })),
      };
    },
    lastCommit: (root, sha, file) => lastCommitOf(git.git, root, sha, file),
    // Một file YAML ở một ref (`.aidev/project.yaml`, T-12-16). Quá 64 KB, hay có trong tree mà blob không đọc được
    // (mất khỏi `.git/objects`) → `data: undefined` (service-config coi là lỗi, không coi như không có file).
    async readDoc(root, ref, file) {
      const sha = await commitOf(git.git, root, ref);
      if (!sha) return null;
      const f = await readFileAt(git.git, root, sha, file);
      if (f === null) return { sha, present: await treeHasPath(git.git, root, sha, file) };
      return 'tooLarge' in f ? { sha, present: true } : { sha, present: true, data: parseYaml(f.text) };
    },
    // `.aidev/` của commit cấu hình khác bản nhóm (badge ⓘ, T-12-44): cùng hàm workspace của session dùng (F10).
    teamConfigDiffers: async (root, baseBranch, configSha) => (await compareTeamConfig(git.git, { repo: root, baseBranch, configSha })).differs,
    // Cờ "chưa commit" theo file của `project.config` (AC-12-13, T-12-17).
    uncommitted: (root, sha, dir) => uncommittedFiles(git.git, root, sha, dir),
  };
}
